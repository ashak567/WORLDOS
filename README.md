# WORLDOS

WORLDOS is an evidence-first world model: it stores source data as entities, observations, events, relationships, geometries, and time intervals before it exposes maps, models, or AI explanations.

## First vertical slice

The first slice ingests an actual public World Bank population series and country metadata, persists its evidence and provenance in PostgreSQL/PostGIS, and exposes deterministic temporal, spatial, context, and analytics queries through FastAPI. The React/Cesium client consumes those queries; it is not the system of record.

```powershell
docker compose up --build
```

Then run an ingestion (the database needs to be running):

```powershell
Invoke-RestMethod -Method Post http://localhost:8000/ingest/world-bank/population/IND
```

The API documentation is at `http://localhost:8000/docs`; the client is at `http://localhost:5173` when started from `frontend`.

## Assistant

The voice and chat assistant uses an authenticated ElevenLabs agent for speech recognition, reasoning, and spoken answers. Its API key stays in the Git-ignored root `.env.local`; Docker Compose passes it only to the API container. The agent can request a bounded, sourced summary of the current map and can toggle only allowlisted map layers. It has a 10-conversation daily limit, a 5-minute session limit, and WORLDOS issues at most six session tokens per client address per hour.

Starting a conversation sends voice and text to ElevenLabs. WORLDOS map context is sent only when the agent calls its map-context tool. This avoids running local Ollama and Whisper models on the laptop. Update the agent's name, prompt, model, and voice in ElevenLabs; keep `WORLDOS_ELEVENLABS_AGENT_ID` and `ELEVENLABS_API_KEY` in `.env.local` for local Compose runs and in the API host's private environment for deployment.

See [WORLDOS_ARCHITECTURE.md](WORLDOS_ARCHITECTURE.md) for the durable boundaries and [WORLDOS_PROGRESS.md](WORLDOS_PROGRESS.md) for the concrete checkpoint.

## Railway and bus intelligence

`GET /transit/infrastructure?min_lon=...&min_lat=...&max_lon=...&max_lat=...` returns viewport-bounded OpenStreetMap railway tracks, stations, and bus stops as GeoJSON. Requests are limited to 2° per axis to avoid global Overpass queries. Responses include an OSM feature link, retrieval timestamp, and [OpenStreetMap attribution](https://www.openstreetmap.org/copyright). This is live source retrieval, not a persisted global extract; coverage depends on OSM completeness and Overpass availability.

`GET /transit/vehicles` serves the latest persisted operator-reported train and bus positions. Keyless GTFS-Realtime sources are registered for Fintraffic (Finland trains), KTMB (Malaysia trains), Rapid KL buses and Rapid Penang buses. `GET /transit/feeds` reports coverage, freshness, rejected/expired counts and errors. These are specific operator feeds; other regions have no live coverage from this catalog.

The API background poller starts about 30 seconds after API startup, then refreshes no faster than every 120 seconds. Browser reads never trigger upstream requests. Coordinates remain at their published location, become stale after 180 seconds, and leave the visible dataset after 900 seconds. When a publisher omits the vehicle timestamp, the response explicitly uses `timestamp_basis=feed_header`, shows partial freshness, and cannot establish GPS fix age. Feed retrieval time never substitutes for GPS time.

For an existing database, rebuild the API and apply migration 016 before using live transit:

```powershell
docker compose up -d --build
docker compose exec api python -m app.migrate
```

Open **Live Train Positions** / **Live Bus Positions** in the intelligence dock. Expand **Train & bus coverage** to jump to an operator region, inspect source/license links, or select a vehicle from the list without relying on WebGL. Selecting a marker or list item opens its source dossier. Set `WORLDOS_ENABLE_TRANSIT=false` in the backend environment to disable polling. This also avoids new transit history writes on a small local installation; existing snapshots still expire normally.

See [transit feed coverage and operations](docs/transit-feeds.md) and [ADR 0006](docs/adr/0006-public-gtfs-realtime-positions.md) for source terms, timestamps, database storage and tests.

