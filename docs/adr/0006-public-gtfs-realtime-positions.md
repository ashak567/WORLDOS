# ADR 0006: Public GTFS-Realtime vehicle positions

## Status

Accepted

## Context

OSM infrastructure establishes where railways and stops are mapped. Operator telemetry is needed for moving vehicles. WORLDOS must preserve raw source evidence, canonical vehicle identity, observed time and honest coverage while keeping public API traffic bounded.

## Decision

- Register four keyless, CC BY 4.0 GTFS-RT full-snapshot sources: Fintraffic Finland, KTMB Malaysia, Rapid KL and Rapid Penang. Operator identity and mode come from the registered feed, without guessing vehicle modes from route names.
- Decode with the maintained `gtfs-realtime-bindings` package. Require valid protobuf/schema, position and timestamp; bound payloads, decompression and entity count. Reject differential snapshots, deleted entities, nonfinite/out-of-range coordinates, null-island positions and timestamps over two minutes in the future.
- Feed URLs are code-reviewed constants. Requests reject redirects; Malaysia uses its canonical trailing-slash URLs. Use HTTPS, finite timeouts, gzip and Fintraffic's application identification header. No credentials are needed for these feeds.
- Run one background polling cycle every 120 seconds after completion. A PostgreSQL advisory lock and persistent per-feed next-attempt times prevent API processes and restarts from multiplying requests. Malaysia has three registered feeds, below its four requests per minute limit. Respect Retry-After and pause sibling provider feeds on HTTP 429; failed requests retry on a later cycle.
- Ingest accepted reports through existing `WorldRepository.ingest()` as canonical assets, position geometries and `transit.vehicle_position` observations. Namespaced publisher vehicle identifiers avoid cross-operator collisions. Immutable evidence locators contain SHA-256 and source time. Evidence excerpts retain a base64 protobuf fragment containing the original header and vehicle entity; provenance describes the timestamp basis. Ingestion runs report source health.
- Migration 016 stores one bounded latest raw snapshot per feed in PostgreSQL. This is a rendering membership cache, following ADR 0002, and is published only after canonical writes succeed. Successful empty snapshots clear visible membership. Failures retain prior snapshots and mark them stale. No process-local cache is authoritative.
- GET endpoints only read PostgreSQL and normalize the latest snapshot. Filter by feed, train/bus mode, optional bbox (including antimeridian crossing) and bounded limit. A missing database/migration returns 503 with an actionable message.
- Positions are fresh through 180 seconds and removed after 900 seconds. If the vehicle omits its timestamp, retain the feed header time with explicit `timestamp_basis=feed_header` and partial freshness. GPS fix age remains unknown. Retrieval time never replaces publisher time. No interpolation, dead reckoning, schedule-derived positions or synthetic production vehicles.
- Render observed train/bus markers with Cesium billboard collections; expose operator health, attribution, license links, region navigation and a plain vehicle list in the dock. Dossiers show publisher IDs, hashes, timestamps and raw reported speed units. Coordinates are never animated forward.

## Consequences

- Coverage is useful but restricted to four feeds in two countries. Missing routes, out-of-service vehicles and operator outages remain visible as gaps. Finland's sampled feed lacks vehicle timestamps, so its reported positions have partial freshness.
- PostgreSQL is required. A restart preserves snapshots and throttles; readers do not make external requests. Multiple independent installations sharing a public IP must still coordinate their overall provider budget.
- Canonical observation/evidence history grows with changing reports. Polling can be disabled with `WORLDOS_ENABLE_TRANSIT=false`; production retention and provider expansion need measured capacity planning.
- Static GTFS route names, destinations, ETAs, route shapes and historical playback are not added. Route/trip IDs are publisher identifiers, and source speed units are presented as reported rather than silently corrected.
