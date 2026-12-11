package repository

import (
	"context"
	"database/sql"
	"errors"

	"github.com/lib/pq"
	dbent "github.com/liulixin-lex/xy2api/ent"
	infraerrors "github.com/liulixin-lex/xy2api/internal/pkg/errors"
	"github.com/liulixin-lex/xy2api/internal/service"
)

func (r *groupRepository) SetMemberPinned(ctx context.Context, groupID, accountID int64, pinned bool) error {
	tx, err := r.client.Tx(ctx)
	if err != nil && !errors.Is(err, dbent.ErrTxStarted) {
		return err
	}
	exec := sqlExecutor(r.client)
	if tx != nil {
		defer func() { _ = tx.Rollback() }()
		exec = tx.Client()
	}
	if err := bumpAccountMembershipRevision(ctx, exec, []int64{accountID}); err != nil {
		return err
	}
	if err := lockLiveGroups(ctx, exec, []int64{groupID}); err != nil {
		return err
	}
	result, err := exec.ExecContext(ctx, `UPDATE account_groups ag SET pinned=$3 FROM groups g WHERE ag.group_id=$1 AND ag.account_id=$2 AND g.id=ag.group_id AND g.platform='openai' AND g.deleted_at IS NULL`, groupID, accountID, pinned)
	if err != nil {
		return err
	}
	n, err := result.RowsAffected()
	if err != nil {
		return err
	}
	if n == 0 {
		return infraerrors.BadRequest("INVALID_GROUP_MEMBER", "account must be a member of an OpenAI group")
	}
	if err := enqueueSchedulerOutbox(ctx, exec, service.SchedulerOutboxEventAccountGroupsChanged, &accountID, nil, buildSchedulerGroupPayload([]int64{groupID})); err != nil {
		return err
	}
	if tx != nil {
		return tx.Commit()
	}
	return nil
}

// SetMemberPriorityOverride 写入账号在单个分组内的优先级覆盖值（nil 表示恢复继承），
// 返回写入后的覆盖值与账号默认优先级。流程与 SetMemberPinned 一致，但不限平台。
//
// 与 SetMemberPinned 不同：ctx 中已有事务时必须复用它且不提交。受限 Key 的写入在
// scopedAdminTransaction 内已对 accounts/account_groups 持有 FOR UPDATE 锁，
// 若再开新事务去改同一行，会形成 Postgres 检测不到的自死锁，直到请求超时。
func (r *groupRepository) SetMemberPriorityOverride(ctx context.Context, groupID, accountID int64, override *int) (*int, int, error) {
	exec := sqlExecutor(r.client)
	var tx *dbent.Tx
	if contextTx := dbent.TxFromContext(ctx); contextTx != nil {
		exec = contextTx.Client()
	} else {
		var err error
		tx, err = r.client.Tx(ctx)
		if err != nil && !errors.Is(err, dbent.ErrTxStarted) {
			return nil, 0, err
		}
		if tx != nil {
			defer func() { _ = tx.Rollback() }()
			exec = tx.Client()
		}
	}
	if err := bumpAccountMembershipRevision(ctx, exec, []int64{accountID}); err != nil {
		return nil, 0, err
	}
	if err := lockLiveGroups(ctx, exec, []int64{groupID}); err != nil {
		if errors.Is(err, service.ErrGroupNotFound) {
			return nil, 0, invalidPriorityOverrideMember()
		}
		return nil, 0, err
	}
	var stored sql.NullInt64
	var defaultPriority int
	err := scanSingleRow(ctx, exec, `/* account_group_priority_override */
UPDATE account_groups ag SET priority_override=$3
FROM groups g, accounts a
WHERE ag.group_id=$1 AND ag.account_id=$2
  AND g.id=ag.group_id AND g.deleted_at IS NULL
  AND a.id=ag.account_id AND a.deleted_at IS NULL
RETURNING ag.priority_override, a.priority`, []any{groupID, accountID, override}, &stored, &defaultPriority)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, 0, invalidPriorityOverrideMember()
	}
	if err != nil {
		return nil, 0, err
	}
	if err := enqueueSchedulerOutbox(ctx, exec, service.SchedulerOutboxEventAccountGroupsChanged, &accountID, nil, buildSchedulerGroupPayload([]int64{groupID})); err != nil {
		return nil, 0, err
	}
	if tx != nil {
		if err := tx.Commit(); err != nil {
			return nil, 0, err
		}
	}
	var result *int
	if stored.Valid {
		value := int(stored.Int64)
		result = &value
	}
	return result, defaultPriority, nil
}

func invalidPriorityOverrideMember() error {
	return infraerrors.BadRequest("INVALID_GROUP_MEMBER", "account must be a member of a live group")
}

// CopyAccountMembers serializes copies to one target, then locks candidate
// accounts before the target group and its memberships. The source and candidate
// accounts share one snapshot taken before waiting for any account lock.
func (r *groupRepository) CopyAccountMembers(ctx context.Context, groupID int64, sources []int64, oauthOnly, replace bool) (int64, error) {
	tx, err := r.client.Tx(ctx)
	if err != nil && !errors.Is(err, dbent.ErrTxStarted) {
		return 0, err
	}
	exec := sqlExecutor(r.client)
	if tx != nil {
		defer func() { _ = tx.Rollback() }()
		exec = tx.Client()
	}
	if err := lockMemberReplacement(ctx, exec, groupID); err != nil {
		return 0, err
	}
	snapshot, err := lockMemberCopyAccounts(ctx, exec, groupID, sources, oauthOnly)
	if err != nil {
		return 0, err
	}
	if err := lockLiveGroups(ctx, exec, []int64{groupID}); err != nil {
		return 0, err
	}
	if err := filterOAuthOnlyCopyMembers(ctx, exec, groupID, snapshot, oauthOnly); err != nil {
		return 0, err
	}
	var count int64
	// 新插入的行带上合并后的分组覆盖值；目标分组已有的行（ON CONFLICT）保持不变，pinned 仍不复制。
	err = scanSingleRow(ctx, exec, `/* ratefloor_copy_members */
 WITH desired AS MATERIALIZED (
  SELECT source.account_id, source.priority_override
  FROM unnest($2::bigint[], $5::integer[]) AS source(account_id,priority_override)
 ), removed AS (
  DELETE FROM account_groups ag WHERE ag.group_id=$1 AND $3 AND ag.account_id=ANY($4::bigint[])
  AND NOT EXISTS (SELECT 1 FROM desired d WHERE d.account_id=ag.account_id)
  RETURNING ag.account_id
 ), added AS (
  INSERT INTO account_groups(account_id,group_id,pinned,priority_override,created_at)
  SELECT account_id,$1::bigint,FALSE,priority_override,NOW() FROM desired
  ON CONFLICT(account_id,group_id) DO NOTHING RETURNING account_id
 ), revised AS (
  UPDATE accounts SET updated_at=GREATEST(clock_timestamp(),updated_at+INTERVAL '1 microsecond')
  WHERE id IN (SELECT account_id FROM removed UNION SELECT account_id FROM added) RETURNING id
 ) SELECT COUNT(*) FROM desired`, []any{groupID, pq.Array(snapshot.sourceIDs), replace, pq.Array(snapshot.accountIDs), pq.Array(snapshot.sourcePriorityOverrides())}, &count)
	if err != nil {
		return 0, err
	}
	if err := enqueueSchedulerOutbox(ctx, exec, service.SchedulerOutboxEventGroupChanged, nil, &groupID, nil); err != nil {
		return 0, err
	}
	if tx != nil {
		if err := tx.Commit(); err != nil {
			return 0, err
		}
	}
	return count, nil
}

// Copies alone acquire this transaction lock before their explicit row locks.
// The prefix distinguishes this protocol; the bigint key is still a 64-bit hash.
func lockMemberReplacement(ctx context.Context, exec sqlExecutor, groupID int64) error {
	_, err := exec.ExecContext(ctx, `/* ratefloor_member_replace_lock */ SELECT pg_advisory_xact_lock(hashtextextended('ratefloor:member_replace:' || $1::text, 0))`, groupID)
	return err
}

// memberCopySnapshot retains source membership (including pin) from before any
// account lock wait. Its source arrays contain only accounts actually locked.
//
// 分组覆盖值按 account_id 存在 map 里，而不是再加一个并行数组：
// filterOAuthOnlyCopyMembers 只压缩 sourceIDs/sourcePinned，并行数组会错位，
// 导致 unnest 补出 NULL account_id 或把覆盖值配给别的账号。
type memberCopySnapshot struct {
	accountIDs      []int64
	sourceIDs       []int64
	sourcePinned    []bool
	sourceOverrides map[int64]*int
}

// sourcePriorityOverrides 按 sourceIDs 的顺序组装 INSERT 用的覆盖值数组（NULL 表示跟随默认优先级）。
func (s *memberCopySnapshot) sourcePriorityOverrides() []sql.NullInt64 {
	out := make([]sql.NullInt64, len(s.sourceIDs))
	for i, id := range s.sourceIDs {
		if v := s.sourceOverrides[id]; v != nil {
			out[i] = sql.NullInt64{Int64: int64(*v), Valid: true}
		}
	}
	return out
}

func lockMemberCopyAccounts(ctx context.Context, exec sqlExecutor, groupID int64, sources []int64, oauthOnly bool) (*memberCopySnapshot, error) {
	// One read freezes both the source and the target candidate IDs. Never read
	// source membership again after a lock wait: it may have moved to new IDs.
	//
	// 多个源分组的覆盖值合并为「最优先」的值，思路同 pinned 的 BOOL_OR：
	// m = 各源分组非空覆盖值的最小值；若某个源分组是继承（NULL）且 accounts.priority <= m，
	// 存 NULL（不把默认值冻结成覆盖值）；否则存 m；全部继承时 m 为 NULL，结果也是 NULL。
	// 只有一个源分组时等价于原样复制。
	rows, err := exec.QueryContext(ctx, `/* ratefloor_copy_snapshot */
 WITH source AS MATERIALIZED (
  SELECT ag.account_id, BOOL_OR(ag.pinned) AS pinned,
  CASE WHEN BOOL_OR(ag.priority_override IS NULL) AND MIN(a.priority)<=MIN(ag.priority_override) THEN NULL
  ELSE MIN(ag.priority_override) END AS priority_override
  FROM account_groups ag JOIN accounts a ON a.id=ag.account_id
  WHERE ag.group_id=ANY($2::bigint[]) AND a.deleted_at IS NULL AND (NOT $3 OR a.type<>$4)
  GROUP BY ag.account_id
 ), candidates AS (
  SELECT account_id FROM account_groups WHERE group_id=$1
  UNION SELECT account_id FROM source
 ) SELECT c.account_id, s.account_id IS NOT NULL, COALESCE(s.pinned,FALSE), s.priority_override
 FROM candidates c LEFT JOIN source s ON s.account_id=c.account_id`, groupID, pq.Array(uniquePositiveInt64s(sources)), oauthOnly, service.AccountTypeAPIKey)
	if err != nil {
		return nil, err
	}
	candidates := make([]int64, 0)
	sourcePins := make(map[int64]bool)
	sourceOverrides := make(map[int64]*int)
	for rows.Next() {
		var id int64
		var source, pinned bool
		var override sql.NullInt64
		if err := rows.Scan(&id, &source, &pinned, &override); err != nil {
			_ = rows.Close()
			return nil, err
		}
		candidates = append(candidates, id)
		if source {
			sourcePins[id] = pinned
			if override.Valid {
				v := int(override.Int64)
				sourceOverrides[id] = &v
			}
		}
	}
	err = rows.Err()
	_ = rows.Close()
	if err != nil {
		return nil, err
	}

	// PostgreSQL rechecks existence/deleted_at after a wait. Accounts removed
	// meanwhile are omitted; source membership and its pin remain the old snapshot.
	rows, err = exec.QueryContext(ctx, `/* ratefloor_copy_account_locks */
 SELECT id FROM accounts WHERE id=ANY($1::bigint[]) AND deleted_at IS NULL
 ORDER BY id FOR NO KEY UPDATE`, pq.Array(candidates))
	if err != nil {
		return nil, err
	}
	defer func() { _ = rows.Close() }()
	snapshot := &memberCopySnapshot{accountIDs: make([]int64, 0), sourceIDs: make([]int64, 0), sourcePinned: make([]bool, 0), sourceOverrides: sourceOverrides}
	for rows.Next() {
		var id int64
		if err := rows.Scan(&id); err != nil {
			return nil, err
		}
		snapshot.accountIDs = append(snapshot.accountIDs, id)
		if pinned, source := sourcePins[id]; source {
			snapshot.sourceIDs = append(snapshot.sourceIDs, id)
			snapshot.sourcePinned = append(snapshot.sourcePinned, pinned)
		}
	}
	return snapshot, rows.Err()
}

// Membership projections share the accounts.updated_at revision used by the
// scheduler's monotonic cache writer. Advance it in the membership transaction.
func bumpAccountMembershipRevision(ctx context.Context, exec sqlExecutor, accountIDs []int64) error {
	if len(accountIDs) == 0 {
		return nil
	}
	_, err := exec.ExecContext(ctx, `/* ratefloor_membership_revision */ UPDATE accounts SET updated_at=GREATEST(clock_timestamp(),updated_at+INTERVAL '1 microsecond') WHERE id=ANY($1::bigint[])`, pq.Array(uniquePositiveInt64s(accountIDs)))
	return err
}
