package service

import (
	"context"
	"reflect"

	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/resilience"
)

type budgetGrantPublisher interface {
	BeginBudgetGrants(context.Context) (string, error)
	PublishBudgetGrants(context.Context, string, resilience.ErrorBudgetMode, int64, int64) (bool, error)
}

type budgetSettingsWriter interface {
	SaveResilienceSettings(context.Context, string, func(string) error) error
}

func (s *ResilienceService) saveBudgetSettings(ctx context.Context, next resilience.Settings, raw string, a BudgetApproval) error {
	prev := resilience.Current()
	var publisher budgetGrantPublisher
	var token string
	prepare := func() error {
		if err := resilience.CheckEncryptedStateTransition(*prev, next); err != nil {
			return infraerrors.BadRequest("GATEWAY_RESILIENCE_SETTINGS_INVALID", err.Error())
		}
		if err := s.checkErrorBudgetSave(ctx, *prev, next, a); err != nil {
			return err
		}
		old, e := prev.EncryptedState, next.EncryptedState
		if old.ErrorBudget.Mode == e.ErrorBudget.Mode && (e.ErrorBudget.Mode != resilience.ErrorBudgetEnforce || !a.BothColors) {
			return nil
		}
		var ok bool
		publisher, ok = s.store.(budgetGrantPublisher)
		if !ok {
			return budgetUnavailable()
		}
		var err error
		token, err = publisher.BeginBudgetGrants(ctx)
		if err != nil {
			return budgetUnavailable()
		}
		return nil
	}
	if writer, ok := s.settingRepo.(budgetSettingsWriter); ok {
		err := writer.SaveResilienceSettings(ctx, raw, func(current string) error {
			stored, err := resilience.Parse(current)
			if err != nil {
				// Preserve recovery of an invalid stored document using the last valid live snapshot.
				return prepare()
			}
			if (stored.EncryptedState.ErrorBudget.Mode == resilience.ErrorBudgetEnforce || prev.EncryptedState.ErrorBudget.Mode == resilience.ErrorBudgetEnforce || next.EncryptedState.ErrorBudget.Mode == resilience.ErrorBudgetEnforce) && !reflect.DeepEqual(stored.EncryptedState, prev.EncryptedState) {
				return infraerrors.Conflict("ERROR_BUDGET_STALE_SETTINGS", "Refresh gateway resilience settings before saving")
			}
			prev = &stored
			return prepare()
		})
		if err != nil {
			return err
		}
	} else {
		if err := prepare(); err != nil {
			return err
		}
		if s.settingRepo != nil {
			if err := s.settingRepo.Set(ctx, resilience.SettingKey, raw); err != nil {
				return err
			}
		}
	}
	if publisher != nil {
		ok, err := publisher.PublishBudgetGrants(ctx, token, next.EncryptedState.ErrorBudget.Mode, a.Actor, a.Record)
		if err != nil || !ok {
			return infraerrors.ServiceUnavailable("ERROR_BUDGET_PUBLICATION_PENDING", "Settings saved; grant publication pending. Refresh and confirm deployment again")
		}
	}
	return nil
}
