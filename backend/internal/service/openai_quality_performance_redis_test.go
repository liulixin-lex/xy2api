package service_test

import (
	"os"
	"testing"

	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/liulixin-lex/xy2api/internal/testutil"
)

func TestOpenAIQualityHealthyPerformance(t *testing.T) {
	addr := os.Getenv("QUALITY_TEST_REDIS_ADDR")
	if addr == "" {
		t.Skip("set QUALITY_TEST_REDIS_ADDR for five-round Redis/mock-upstream comparison")
	}
	service.RunOpenAIQualityHealthyPerformance(t, testutil.NewRedisGatewayCacheAt(t, addr))
}
