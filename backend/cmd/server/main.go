package main

//go:generate go run -mod=mod github.com/google/wire/cmd/wire

import (
	"context"
	_ "embed"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strings"
	"syscall"
	"time"

	_ "github.com/liulixin-lex/xy2api/ent/runtime"
	"github.com/liulixin-lex/xy2api/internal/config"
	"github.com/liulixin-lex/xy2api/internal/handler"
	"github.com/liulixin-lex/xy2api/internal/pkg/logger"
	"github.com/liulixin-lex/xy2api/internal/pkg/sysutil"
	"github.com/liulixin-lex/xy2api/internal/resilience"
	"github.com/liulixin-lex/xy2api/internal/server/middleware"
	"github.com/liulixin-lex/xy2api/internal/setup"
	"github.com/liulixin-lex/xy2api/internal/web"

	"github.com/gin-gonic/gin"
)

//go:embed VERSION
var embeddedVersion string

//go:embed SUB2API_COMPAT_VERSION
var embeddedSub2APICompatVersion string

// Build-time variables (can be set by ldflags)
var (
	Version              = ""
	Sub2APICompatVersion = ""
	Commit               = "unknown"
	Date                 = "unknown"
	BuildType            = "source" // "source" for manual builds, "release" for CI builds (set by ldflags)
)

func init() {
	// 如果版本已通过 ldflags 注入（例如 -X main.Version=...），则保留注入值。
	if strings.TrimSpace(Version) == "" {
		Version = strings.TrimSpace(embeddedVersion)
		if Version == "" {
			Version = "0.0.0-dev"
		}
	}

	if strings.TrimSpace(Sub2APICompatVersion) == "" {
		Sub2APICompatVersion = strings.TrimSpace(embeddedSub2APICompatVersion)
		if Sub2APICompatVersion == "" {
			Sub2APICompatVersion = "0.0.0-dev"
		}
	}
}

// printVersion writes the version as one plain line. It bypasses the logger,
// whose bridge adds a timestamp and level, so scripts can read the first line.
func printVersion(w io.Writer) {
	_, _ = fmt.Fprintf(w, "XY2API %s (Sub2API compatibility: %s, commit: %s, built: %s)\n", Version, Sub2APICompatVersion, Commit, Date)
}

// initLogger configures the default slog handler based on gin.Mode().
// In non-release mode, Debug level logs are enabled.
func main() {
	logger.InitBootstrap()
	defer logger.Sync()

	// Parse command line flags
	setupMode := flag.Bool("setup", false, "Run setup wizard in CLI mode")
	showVersion := flag.Bool("version", false, "Show version information")
	flag.Parse()

	if *showVersion {
		printVersion(os.Stdout)
		return
	}

	// CLI setup mode
	if *setupMode {
		if err := setup.RunCLI(); err != nil {
			log.Fatalf("Setup failed: %v", err)
		}
		return
	}

	// Check if setup is needed
	if setup.NeedsSetup() {
		// Check if auto-setup is enabled (for Docker deployment)
		if setup.AutoSetupEnabled() {
			log.Println("Auto setup mode enabled...")
			if err := setup.AutoSetupFromEnv(); err != nil {
				log.Fatalf("Auto setup failed: %v", err)
			}
			// Continue to main server after auto-setup
		} else {
			log.Println("First run detected, starting setup wizard...")
			runSetupServer()
			return
		}
	}

	// Normal server mode
	runMainServer()
}

func runSetupServer() {
	r := gin.New()
	r.Use(middleware.Recovery())
	r.Use(middleware.CORS(config.CORSConfig{}))
	r.Use(middleware.SecurityHeaders(config.CSPConfig{Enabled: true, Policy: config.DefaultCSPPolicy}, nil))

	// Register setup routes
	setup.RegisterRoutes(r)

	// Serve embedded frontend if available
	if web.HasEmbeddedFrontend() {
		r.Use(web.ServeEmbeddedFrontend())
	}

	// Get server address from config.yaml or environment variables (SERVER_HOST, SERVER_PORT)
	// This allows users to run setup on a different address if needed
	addr := config.GetServerAddress()
	log.Printf("Setup wizard available at http://%s", addr)
	log.Println("Complete the setup wizard to configure XY2API")

	protocols := new(http.Protocols)
	protocols.SetHTTP1(true)
	protocols.SetUnencryptedHTTP2(true)

	server := &http.Server{
		Addr:              addr,
		Handler:           r,
		ReadHeaderTimeout: 30 * time.Second,
		IdleTimeout:       120 * time.Second,
		Protocols:         protocols,
	}

	if err := server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatalf("Failed to start setup server: %v", err)
	}
}

func runMainServer() {
	cfg, err := config.LoadForBootstrap()
	if err != nil {
		log.Fatalf("Failed to load config: %v", err)
	}
	if err := logger.Init(logger.OptionsFromConfig(cfg.Log)); err != nil {
		log.Fatalf("Failed to initialize logger: %v", err)
	}
	defer resilience.StartDiagnosticReceiptLoggerFromEnv()()
	defer resilience.StartOpaqueStateCountWriter()()
	if cfg.RunMode == config.RunModeSimple {
		log.Println("⚠️  WARNING: Running in SIMPLE mode - billing and quota checks are DISABLED")
	}

	buildInfo := handler.BuildInfo{
		Version:              Version,
		Sub2APICompatVersion: Sub2APICompatVersion,
		BuildType:            BuildType,
	}

	app, err := initializeApplication(buildInfo)
	if err != nil {
		log.Fatalf("Failed to initialize application: %v", err)
	}
	defer app.Cleanup()
	if app.PluginManager != nil {
		if err := app.PluginManager.Start(context.Background()); err != nil {
			log.Printf("Plugin manager started in degraded state: %v", err)
		}
	}
	if app.PromptAudit != nil {
		if err := app.PromptAudit.Start(context.Background()); err != nil {
			// Startup continues so unrelated APIs stay up. Fail-closed (unavailable)
			// applies only when a persisted blocking policy was observed; without
			// blocking intent, Prompt Audit stays ModeOff so the gateway remains
			// usable and administrators can still disable the feature (#4560).
			log.Printf("Prompt Audit started in degraded state: %v", err)
		}
	}

	// 启动服务器
	go func() {
		if err := app.Server.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatalf("Failed to start server: %v", err)
		}
	}()

	log.Printf("Server started on %s", app.Server.Addr)

	// 等待中断信号；在线更新的重启也走这里，先排空在途请求再退出（xy2api）
	quit := make(chan os.Signal, 1)
	signal.Notify(quit, syscall.SIGINT, syscall.SIGTERM)
	restart := make(chan struct{}, 1)
	sysutil.SetRestartHook(func() {
		select {
		case restart <- struct{}{}:
		default:
		}
	})
	waitAndShutdown(app.Server, quit, restart, time.Duration(cfg.Server.RestartDrainSeconds)*time.Second)
}

// signalShutdownTimeout bounds the shutdown on SIGINT/SIGTERM; it stays below
// the 10-second stop grace period of Docker.
const signalShutdownTimeout = 5 * time.Second

// waitAndShutdown blocks until a stop signal or a restart request, then stops
// accepting requests and waits for those in flight: signalShutdownTimeout
// after a signal, restartDrain after a restart (xy2api: the online-update
// restart used to exit at once and cut streams in flight).
func waitAndShutdown(srv *http.Server, quit <-chan os.Signal, restart <-chan struct{}, restartDrain time.Duration) {
	timeout := signalShutdownTimeout
	select {
	case <-quit:
		log.Println("Shutting down server...")
	case <-restart:
		timeout = restartDrain
		log.Printf("Restarting: draining in-flight requests for up to %s...", restartDrain)
	}

	ctx, cancel := context.WithTimeout(context.Background(), timeout)
	defer cancel()

	if err := srv.Shutdown(ctx); err != nil {
		log.Printf("Server forced to shutdown: %v", err)
	}
	// Keep the last, partial window of the opaque-state coverage counts.
	resilience.WriteOpaqueStateCounts(time.Now())

	log.Println("Server exited")
}
