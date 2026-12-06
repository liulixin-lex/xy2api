package service

import (
	"context"
	"errors"
	"net"
)

// Resolve once and reject the entire result if any address is non-public.
func resolvePublicOutbound(ctx context.Context, host string, lookup func(context.Context, string) ([]net.IPAddr, error)) ([]net.IPAddr, error) {
	ips, err := lookup(ctx, host)
	if err != nil {
		return nil, err
	}
	if len(ips) == 0 {
		return nil, errors.New("outbound destination has no addresses")
	}
	for _, addr := range ips {
		if !addr.IP.IsGlobalUnicast() || isPrivateIP(addr.IP) || addr.Zone != "" {
			return nil, errors.New("outbound destination is not public")
		}
	}
	return ips, nil
}

// Pass only vetted numeric addresses to the dialer. The request retains its
// original authority for HTTP Host, SNI and certificate verification.
func dialPublicOutbound(ctx context.Context, network, port string, ips []net.IPAddr, dial func(context.Context, string, string) (net.Conn, error)) (net.Conn, error) {
	var err error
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
