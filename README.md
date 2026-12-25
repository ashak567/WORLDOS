# WORLDOS

WORLDOS is an interactive 3D globe for exploring transport, satellites and natural events. You can follow an aircraft, trace a satellite’s path over Earth or compare reported train positions with nearby stations and tracks.

[Open WORLDOS](https://worldos-two.vercel.app/) · [Run locally](#run-locally) · [Explore the architecture](WORLDOS_ARCHITECTURE.md)

## Who is WORLDOS for?

| If you’re a… | Question you can explore | How to use WORLDOS |
| --- | --- | --- |
| Geography teacher or student | Where have earthquakes occurred near the coast of Japan? | Turn on the earthquake layer, zoom to Japan and compare the locations and times of reported events. |
| Transport researcher or transit enthusiast | Which trains in Finland have recently reported a position near a station? | Combine railway infrastructure with live train positions. Select a train to check the source and age of its report. |
| Aviation or maritime enthusiast | How does a planned route compare with traffic in the area? | Plot a route between airports or seaports, then turn on aircraft or vessel positions to see nearby traffic where coverage is available. |
| Astronomy educator or space enthusiast | Which parts of Earth does a satellite pass over? | Search for a satellite and select it to see its ground track, the path directly beneath it on Earth. |
| Developer or data journalist | How has India’s population changed over time? | Import the World Bank series using the example below and query the dated observations through the API for a chart or analysis. |

## Try it on the globe

**Find a train near Helsinki.** Open **Live Train Positions** in the intelligence dock, expand **Train & bus coverage** and choose Finland. Zoom in around Helsinki and enable railway infrastructure. Select a train on the globe or in the vehicle list to inspect its latest report.

The tracks and stations come from OpenStreetMap. The train positions come from Fintraffic. If you see tracks but no trains, check the feed status before drawing conclusions. A gap in reporting can leave the map empty even when trains are running.

Live coverage varies by provider and region. A planned route does not confirm a scheduled service, and a vehicle marker shows the last reported position. Check the operator directly for travel decisions.

## Run locally

You’ll need Git, Docker with Compose, and Node.js with npm. From a terminal, clone the repository and start PostgreSQL/PostGIS and the FastAPI server.

```sh
git clone https://github.com/ashak567/WORLDOS.git
cd WORLDOS
docker compose up -d --build
```

Once the [API health check](http://localhost:8000/health) responds, start the web client.

```sh
cd frontend
npm install
npm run dev
```

Open the URL printed by Vite (usually [localhost:5173](http://localhost:5173)). The development client connects to [the local API](http://localhost:8000/docs) by default. Some layers and the assistant require separate provider credentials.

### Example API workflow

With the local API running, use PowerShell to import India’s population series from the World Bank and retrieve up to five population observations.

```powershell
Invoke-RestMethod -Method Post http://localhost:8000/ingest/world-bank/population/IND
Invoke-RestMethod -Method Get "http://localhost:8000/observations?measure=population.total&limit=5"
```

On a fresh database, the observations come from the India import. If you’ve imported multiple countries, add `&entity_id=<country UUID>` to the second URL to filter by country.

## How WORLDOS handles data

WORLDOS stores imported observations with their sources, locations and time intervals in PostgreSQL/PostGIS. The FastAPI server exposes queries by place and time, and the React/Cesium client displays the results. Some layers, such as railway infrastructure, fetch data on demand. The [transit documentation](docs/transit-feeds.md) explains how WORLDOS handles missing timestamps and stale positions.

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

