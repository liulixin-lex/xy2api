package repository

import (
	"context"
	"errors"
	"github.com/liulixin-lex/xy2api/internal/service"

	"github.com/liulixin-lex/xy2api/internal/resilience"
)

// Serialize administrative admission against the latest committed document,
// across both colors. A Redis publication token fences the post-commit step.
func (r *settingRepository) SaveResilienceSettings(ctx context.Context, value string, prepare func(string) error) error {
	tx, err := r.client.Tx(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback() }()
	client := tx.Client()
	if _, err = client.ExecContext(ctx, "SELECT pg_advisory_xact_lock(78421024)"); err != nil {
		return err
	}
	repo := settingRepository{client: client}
	current, err := repo.Get(ctx, resilience.SettingKey)
	raw := ""
	if err != nil && !errors.Is(err, service.ErrSettingNotFound) {
		return err
	}
	if current != nil {
		raw = current.Value
	}
	if err = prepare(raw); err != nil {
		return err
	}
	if err = repo.Set(ctx, resilience.SettingKey, value); err != nil {
		return err
	}
	return tx.Commit()
}
