-- idx_accounts_extra_gin (migration 045) indexes the whole accounts.extra JSONB column.
-- Every billed request rewrites quota counters inside extra, so the index bloats
-- (about 2.1 GB for a few hundred rows in production), blocks HOT updates and makes
-- each autovacuum of accounts read the whole index. The remaining extra lookups
-- (FindByExtraField) run against a tiny table where a sequential scan is cheaper.
DROP INDEX CONCURRENTLY IF EXISTS idx_accounts_extra_gin;
