-- Configure the number of virtual samples between synthetic degraded states.
ALTER TABLE channel_monitors
    ADD COLUMN IF NOT EXISTS virtual_degraded_min_checks INTEGER NOT NULL DEFAULT 0,
    ADD COLUMN IF NOT EXISTS virtual_degraded_max_checks INTEGER NOT NULL DEFAULT 0;

ALTER TABLE channel_monitors
    ADD CONSTRAINT channel_monitors_virtual_degraded_min_checks_range
        CHECK (virtual_degraded_min_checks BETWEEN 0 AND 100000),
    ADD CONSTRAINT channel_monitors_virtual_degraded_max_checks_range
        CHECK (virtual_degraded_max_checks BETWEEN 0 AND 100000),
    ADD CONSTRAINT channel_monitors_virtual_degraded_pair_check
        CHECK (
            (virtual_degraded_min_checks = 0 AND virtual_degraded_max_checks = 0)
            OR (virtual_degraded_min_checks >= 1 AND virtual_degraded_max_checks >= virtual_degraded_min_checks)
        );

UPDATE channel_monitors
SET virtual_enabled = FALSE
WHERE virtual_enabled = TRUE
  AND check_mode = 'quota';
