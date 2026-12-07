SET LOCAL lock_timeout = '1s';
SET LOCAL statement_timeout = '5s';

-- Optional per-request observation of opaque upstream state (encrypted
-- reasoning, compaction checkpoints, thinking and thought signatures): counts,
-- enumerations and digests only. No default, backfill, index or validation
-- constraint. Acquire both locks immediately so a busy table cannot queue
-- billing writes; a failed lock is retried by the release process.
LOCK TABLE usage_logs, gateway_unbilled_requests IN ACCESS EXCLUSIVE MODE NOWAIT;

ALTER TABLE usage_logs ADD COLUMN IF NOT EXISTS opaque_state JSONB;
ALTER TABLE gateway_unbilled_requests ADD COLUMN IF NOT EXISTS opaque_state JSONB;
