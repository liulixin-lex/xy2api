//go:build unit

package service_test

import (
	"testing"

	"github.com/alicebob/miniredis/v2"
	"github.com/liulixin-lex/xy2api/internal/service"
	"github.com/liulixin-lex/xy2api/internal/testutil"
)

func TestStickyV2RenewalAtReservationExpiry(t *testing.T) {
	srv := miniredis.RunT(t)
	service.RunStickyV2RenewalAtReservationExpiry(t, testutil.NewRedisGatewayCacheAt(t, srv.Addr()), srv.FastForward)
}

func TestOpenAIWSStickyRenewalRedisOperations(t *testing.T) {
	srv := miniredis.RunT(t)
	operations := &collabRedisOperations{}
	cache := testutil.NewRedisGatewayCacheAt(t, srv.Addr(), operations)
	service.RunWSStickyRenewalRedisOperations(t, cache, operations.count.Load, srv.FastForward, srv.SetError)
}

func TestStickyV2AdmissionAfterRenewalError(t *testing.T) {
	srv := miniredis.RunT(t)
	service.RunStickyV2AdmissionAfterRenewalError(t, testutil.NewRedisGatewayCacheAt(t, srv.Addr()), srv.FastForward, srv.SetError)
}
