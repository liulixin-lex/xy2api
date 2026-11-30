package service

import (
	"context"
	"errors"
	"fmt"
	"net"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/liulixin-lex/xy2api/internal/pkg/proxyutil"
	"github.com/liulixin-lex/xy2api/internal/util/urlvalidator"
)

// Validate the original URL without rebuilding signed paths or query strings.
func validateImageAssetURL(u *url.URL) error {
	if u == nil || (u.Scheme != "https" && u.Scheme != "http") || u.User != nil {
		return errors.New("invalid image download URL")
	}
	host := strings.TrimSuffix(u.Hostname(), ".")
	if isBlockedHostname(host) || urlvalidator.IsBlockedHost(host) || strings.Contains(host, "%") {
		return errors.New("image destination is not public")
	}
	if ip := net.ParseIP(host); ip != nil && (!ip.IsGlobalUnicast() || isPrivateIP(ip)) {
		return errors.New("image destination is not public")
	}
	return nil
}

// Resolve once and pass only vetted numeric addresses to the direct dialer or
// trusted proxy. The original authority remains in HTTP Host, SNI and TLS checks.
func dialPublicImageAsset(ctx context.Context, network, address string, dial func(context.Context, string, string) (net.Conn, error)) (net.Conn, error) {
	host, port, err := net.SplitHostPort(address)
	if err != nil {
		return nil, err
	}
	ips, err := net.DefaultResolver.LookupIPAddr(ctx, host)
	if err != nil {
		return nil, err
	}
	if len(ips) == 0 {
		return nil, errors.New("image destination has no addresses")
	}
	for _, addr := range ips {
		if !addr.IP.IsGlobalUnicast() || isPrivateIP(addr.IP) || addr.Zone != "" {
			return nil, errors.New("image destination is not public")
		}
	}
	for _, addr := range ips {
		var conn net.Conn
		conn, err = dial(ctx, network, net.JoinHostPort(addr.IP.String(), port))
		if err == nil {
			return conn, nil
		}
		if ctx.Err() != nil {
			return nil, ctx.Err()
		}
	}
	return nil, err
}

type imageAssetProxySelector func(*http.Request) (*url.URL, error)

func (proxyFor imageAssetProxySelector) RoundTrip(r *http.Request) (*http.Response, error) {
	if err := validateImageAssetURL(r.URL); err != nil {
		return nil, err
	}
	tr := &http.Transport{DisableKeepAlives: true, TLSHandshakeTimeout: 10 * time.Second, MaxResponseHeaderBytes: 1 << 20}
	dial := (&net.Dialer{Timeout: 30 * time.Second}).DialContext
	proxyURL, err := proxyFor(r)
	if err != nil {
		return nil, errors.New("invalid image proxy")
	}
	if proxyURL != nil {
		switch proxyURL.Scheme {
		case "http", "https":
			dial = (&codexTicketHTTPConnectDialer{proxy: proxyURL, timeout: 30 * time.Second}).DialContext
		case "socks5", "socks5h":
			if err := proxyutil.ConfigureTransportProxy(tr, proxyURL); err != nil {
				return nil, errors.New("invalid image proxy")
			}
			dial = tr.DialContext
		default:
			return nil, errors.New("unsupported image proxy")
		}
	}
	tr.DialContext = func(ctx context.Context, network, address string) (net.Conn, error) {
		return dialPublicImageAsset(ctx, network, address, dial)
	}
	return tr.RoundTrip(r)
}

// Use the client's redirect callback for every hop, including a caller's
// stricter policy. Only explicitly public request headers survive origin changes.
func imageAssetGET(ctx context.Context, client *http.Client, raw string, headers http.Header, validate func(string) error) (*http.Response, error) {
	r, err := http.NewRequestWithContext(ctx, http.MethodGet, raw, nil)
	if err != nil {
		return nil, errors.New("invalid image download URL")
	}
	check := func(u *url.URL) error {
		if err := validateImageAssetURL(u); err != nil {
			return err
		}
		if validate != nil {
			return validate(u.String())
		}
		return nil
	}
	if err := check(r.URL); err != nil {
		return nil, err
	}
	for k, v := range headers {
		r.Header[k] = append([]string(nil), v...)
	}
	clone := *client
	clone.Jar = nil
	clone.CheckRedirect = func(next *http.Request, via []*http.Request) error {
		if len(via) >= 10 {
			return errors.New("too many image redirects")
		}
		if client.CheckRedirect != nil {
			if err := client.CheckRedirect(next, via); err != nil {
				return err
			}
		}
		if err := check(next.URL); err != nil {
			return err
		}
		prev := via[len(via)-1].URL
		if prev.Scheme == "https" && next.URL.Scheme == "http" {
			return errors.New("insecure image redirect")
		}
		// net/http may rebuild headers from the first request on later redirects.
		// Once the chain has crossed the credential origin, keep only public headers.
		origin := via[0].URL
		sameOrigin := func(u *url.URL) bool { return strings.EqualFold(u.Host, origin.Host) && u.Scheme == origin.Scheme }
		keep := sameOrigin(next.URL)
		for _, hop := range via {
			keep = keep && sameOrigin(hop.URL)
		}
		if !keep {
			// Rebuild an empty public header set after the custom callback.
			next.Header = make(http.Header) // #nosec G119 -- drops every credential/header across origins; never copies prior headers.
			next.Header.Set("Accept", "image/*")
			next.Host = ""
		}
		return nil
	}
	resp, err := doObservedHTTP(&clone, r, "image_asset")
	if err != nil {
		return nil, fmt.Errorf("image download failed: %w", errors.Unwrap(err))
	}
	return resp, nil
}
