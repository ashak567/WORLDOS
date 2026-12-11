-- Bounded latest raw feed cache; canonical facts remain in the world model.
CREATE TABLE IF NOT EXISTS transit_feed_cache (
    feed_id text PRIMARY KEY,
    payload bytea,
    retrieved_at timestamptz,
    last_attempt_at timestamptz NOT NULL,
    next_attempt_at timestamptz NOT NULL,
    error text,
    CHECK (octet_length(payload) <= 5000000)
);
