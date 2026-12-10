-- Persist synthetic-monitor mode and its inclusive response-latency range.
ALTER TABLE channel_monitors
    ADD COLUMN IF NOT EXISTS virtual_enabled BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS virtual_latency_min_ms INTEGER NOT NULL DEFAULT 1000,
    ADD COLUMN IF NOT EXISTS virtual_latency_max_ms INTEGER NOT NULL DEFAULT 3000;
