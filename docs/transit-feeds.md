# Live transit feeds

## Registered coverage

| Feed ID | Vehicles | Coverage | Official documentation |
| --- | --- | --- | --- |
| `fi-digitraffic` | Trains | Finland, vehicles reported by Fintraffic | [Railway traffic](https://www.digitraffic.fi/en/railway-traffic/) |
| `my-ktmb` | Trains | KTMB services, Malaysia | [Malaysia GTFS-Realtime](https://developer.data.gov.my/realtime-api/gtfs-realtime.en) |
| `my-rapid-kl` | Buses | Rapid KL, Klang Valley | [Malaysia GTFS-Realtime](https://developer.data.gov.my/realtime-api/gtfs-realtime.en) |
| `my-rapid-penang` | Buses | Rapid Penang | [Malaysia GTFS-Realtime](https://developer.data.gov.my/realtime-api/gtfs-realtime.en) |

All four are keyless public VehiclePositions feeds, licensed CC BY 4.0. The catalog and dock preserve publisher attribution, a link to original documentation, a license link, and notice that data is decoded/filtered. Fintraffic attribution follows its [terms](https://www.digitraffic.fi/en/terms-of-service/). Malaysia's [FAQ](https://developer.data.gov.my/faq) confirms free reuse. Licenses do not guarantee service availability or GPS accuracy.

Fintraffic requests include `Digitraffic-User` and gzip per its [API instructions](https://www.digitraffic.fi/en/support/instructions/). Malaysia's [rate limit](https://developer.data.gov.my/rate-limit) is four GTFS-RT requests per minute across the API. WORLDOS checks due feeds 30 seconds after each completed sweep. A persistent per-feed throttle keeps each Malaysian feed at least 120 seconds apart; a slow sweep can make the interval longer. Provider backoff is honored. There is no paid API dependency. Do not add every available Malaysian city to the default cycle without revisiting the shared provider budget.

Malaysia documents occasional erroneous GPS positions and Penang trip/route mismatches. This implementation does not fabricate route names, fix coordinates, or claim schedule adherence. Finland's sampled GTFS-RT payload has a header timestamp but no per-vehicle timestamp: the UI labels its GPS fix time unknown, with partial freshness. Other operators may publish similarly incomplete reports.

## API

- `GET /transit/vehicles`: positions and feed health. Optional `mode=train|bus`, `feed_id`, `min_lon`, `min_lat`, `max_lon`, `max_lat`, `limit` (1–10000; default 5000). All bbox fields are required together. Longitude ranges can cross the antimeridian.
- `GET /transit/feeds`: the same health/catalog metadata, excluding vehicle rows. `count` is the current total for that feed, before viewport filtering.
- Each vehicle contains source/evidence identifiers, a SHA-256 hash, publisher coordinates, source and retrieval timestamps, timestamp basis, age and freshness. Raw evidence is stored as base64 in canonical evidence, and the latest complete raw payload remains in the database cache.
- HTTP 503 means operational storage is unavailable or migration 016 is missing. Before any successful poll, feeds report unavailable; an empty successful snapshot reports partial with zero positions. Failures retain old reports only until expiry. Feed status reports mixed, stale or missing coverage explicitly.

## Local operation and storage

Use the README Compose rebuild/migration commands. Polling starts after the API's initial 30-second delay; it is independent of map panning or the number of browser tabs. `WORLDOS_ENABLE_TRANSIT=false` stops new background fetches and writes. The browser reads the API every 30 seconds while a live transit layer is enabled, and shows the latest retained reports with their age.

This stores canonical evidence and observations for changing reports. Capacity depends on operating fleet size and report frequency; plan retention before running indefinitely on a small development disk. The raw cache is bounded to one payload of at most 5 MB per feed. There is no external telemetry archive or paid storage dependency.

## Verification

Install backend test extras with `python -m pip install -e '.[test]'`. From `backend`, run:

```text
python -m pytest tests/test_transit.py tests/test_gtfs_realtime.py tests/test_multidomain_ingestion.py tests/test_regressions_nov28.py -q
```

Tests generate clearly synthetic protobuf fixtures; they never contact providers. They cover missing/invalid coordinates, timestamp fallback, future/stale/expired reports, empty/deleted/differential snapshots, duplicate vehicle IDs, raw evidence, bounded gzip, throttling, independent feed failures, Retry-After, filters and API errors. The database test requires `WORLDOS_TEST_DATABASE_URL` pointing at a disposable database with the base WORLDOS migrations. It rolls back all test writes.

Run `npm run build` in `frontend` for TypeScript and production bundle verification. Live smoke checks are separate manual requests, outside deterministic tests, and establish only availability at the recorded time; current fleet counts vary.

On 11 December 2026 at 14:51 IST (09:21 UTC), an isolated PostGIS smoke run fetched and persisted 361 vehicle reports: 119 Fintraffic trains with header-only timestamps (partial), 8 KTMB trains with vehicle timestamps, 72 Rapid KL buses and 162 Rapid Penang buses. No entities were rejected in that snapshot. A new repository instance restored the snapshot, and an immediate second poll fetched zero records due to the persistent throttle. These are observed test-run counts, not fleet-size or continuous-coverage promises.
