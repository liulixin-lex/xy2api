-- Nullable column without default: metadata-only change, no table rewrite.
-- Bound lock waits and acquire the target lock before any ALTER.
SET LOCAL lock_timeout = '5s';
LOCK TABLE account_groups IN ACCESS EXCLUSIVE MODE;

ALTER TABLE account_groups
    ADD COLUMN IF NOT EXISTS priority_override INT NULL;

-- Existing rows are all NULL; add the check NOT VALID so the hot table is not scanned
-- while holding the exclusive lock. No VALIDATE is needed.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'account_groups'::regclass
          AND conname = 'account_groups_priority_override_check'
    ) THEN
        ALTER TABLE account_groups
            ADD CONSTRAINT account_groups_priority_override_check
            CHECK (priority_override IS NULL OR priority_override >= 0) NOT VALID;
    END IF;
END $$;

COMMENT ON COLUMN account_groups.priority_override IS
    'Per-group scheduling priority; NULL inherits accounts.priority.';
COMMENT ON COLUMN account_groups.priority IS
    'DEPRECATED: unused legacy column; per-group priority lives in priority_override.';
