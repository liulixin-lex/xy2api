package service

import (
	"context"
	"crypto/tls"
	"errors"
	"net"
	"net/http"
	"net/netip"

	"github.com/liulixin-lex/xy2api/internal/util/urlvalidator"
)

// Special-use ranges can have global-unicast syntax while still reaching
// local infrastructure or a translated IPv4 address.
var fingerprintSpecialUseNetworks = mustParseCIDRs([]string{
	"192.0.0.0/24", "192.0.2.0/24", "192.31.196.0/24", "192.52.193.0/24",
	"192.88.99.0/24", "192.175.48.0/24", "198.18.0.0/15",
	"198.51.100.0/24", "203.0.113.0/24", "240.0.0.0/4",
	"64:ff9b::/96", "64:ff9b:1::/48",
	"2001::/23", "2001:db8::/32", "2002::/16", "3fff::/20",
})

var fingerprintIPv6GlobalUnicast = netip.MustParsePrefix("2000::/3")

func fingerprintRoutableIP(ip net.IP) bool {
	addr, ok := netip.AddrFromSlice(ip)
	if !ok || (addr.Unmap().Is6() && !fingerprintIPv6GlobalUnicast.Contains(addr)) {
		return false
	}
	for _, network := range fingerprintSpecialUseNetworks {
		if network.Contains(ip) {
			return false
		}
	}
	return true
}

type upstreamFingerprintAddressKey struct{}

type upstreamFingerprintAddress struct {
	ctx  context.Context
	host string
	port string
	ips  []net.IPAddr
}

type upstreamFingerprintTransport struct {
	transport *http.Transport
	lookup    func(context.Context, string) ([]net.IPAddr, error)
}

func (t upstreamFingerprintTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	host := req.URL.Hostname()
	if req.URL.Scheme != "https" || isBlockedHostname(host) || urlvalidator.IsBlockedHost(host) {
		return nil, errors.New("invalid fingerprint destination")
	}
	// Resolve under the request deadline. net/http can detach its dial
	// context from the request while it manages pending connections.
	ips, err := resolvePublicOutbound(req.Context(), host, t.lookup)
	if err != nil {
		return nil, err
	}
	for _, result := range ips {
		if !fingerprintRoutableIP(result.IP) {
			return nil, errors.New("fingerprint destination is not publicly routable")
		}
	}
	port := req.URL.Port()
	if port == "" {
		port = "443"
	}
	ctx := context.WithValue(req.Context(), upstreamFingerprintAddressKey{}, upstreamFingerprintAddress{ctx: req.Context(), host: host, port: port, ips: ips})
	return t.transport.RoundTrip(req.WithContext(ctx))
}

func newUpstreamFingerprintClient(
	lookup func(context.Context, string) ([]net.IPAddr, error),
	dial func(context.Context, string, string) (net.Conn, error),
) *http.Client {
	transport := &http.Transport{
		DisableCompression:     true,
		DisableKeepAlives:      true,
		MaxConnsPerHost:        1,
		MaxResponseHeaderBytes: upstreamFingerprintSize,
	}
	transport.DialTLSContext = func(ctx context.Context, network, _ string) (net.Conn, error) {
		target, ok := ctx.Value(upstreamFingerprintAddressKey{}).(upstreamFingerprintAddress)
		if !ok {
			return nil, errors.New("missing validated fingerprint destination")
		}
		// Dial and handshake share the original probe deadline, including
		// any time already spent resolving the host. Transport's dial context
		// can outlive the request.
		if err := target.ctx.Err(); err != nil {
			return nil, err
		}
		conn, err := dialPublicOutbound(target.ctx, network, target.port, target.ips, dial)
		if err != nil {
			return nil, err
		}
		var cfg *tls.Config
		if transport.TLSClientConfig == nil {
			cfg = &tls.Config{MinVersion: tls.VersionTLS12}
		} else {
			cfg = transport.TLSClientConfig.Clone()
		}
		cfg.ServerName = target.host
		tlsConn := tls.Client(conn, cfg)
		if err := tlsConn.HandshakeContext(target.ctx); err != nil {
			_ = conn.Close()
			return nil, err
		}
		return tlsConn, nil
	}
	return &http.Client{
		Transport:     upstreamFingerprintTransport{transport: transport, lookup: lookup},
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse },
	}
}
