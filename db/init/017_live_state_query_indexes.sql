-- Migration 017: Bound live aircraft and maritime state queries to indexed recent time windows
-- Non-destructive, idempotent index additions to eliminate full-table statement timeouts

CREATE INDEX IF NOT EXISTS idx_time_intervals_starts_at_desc
    ON time_intervals (starts_at DESC);

CREATE INDEX IF NOT EXISTS idx_observations_measure_interval_subject
    ON observations (measure, time_interval_id, subject_entity_id);

CREATE INDEX IF NOT EXISTS idx_geometries_kind_entity_evidence
    ON geometries (geometry_kind, entity_id, evidence_id);
