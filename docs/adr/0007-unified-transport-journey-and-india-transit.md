# ADR 0007: Unified Transport Journey Contracts & Authorized India Transit Governance

## Status
Accepted

## Context
WORLDOS initially exposed live train and bus position points (`GET /transit/vehicles`) and stored AIS maritime vessels (`GET /maritime/vessels`) without a unified cross-modal journey contract supporting origin/destination, ordered stops, and explicit distinctions between observed actuals, provider estimates, schedules, and unknown data. In parallel, Indian rail and bus telemetry spans distinct agencies (CRIS/NTES, BMTC on IUDX, and Karnataka KSRTC) governed by partner agreements and `SECURE` access policies.

## Decision
1. Introduce canonical Pydantic models `TransportJourney` and `JourneyStop` (`backend/app/transport_journey.py`) served via `GET /transport/journey` and `GET /transit/vehicles/{vehicle_id}/journey`.
2. Join authoritative schedules strictly via stable identifiers (`trainNumber` on Fintraffic Digitraffic REST v1; exact `trip_id` lookup in `api.data.gov.my` CC BY 4.0 GTFS-Static bundles; stored AIS positions + declared ETA for ships), never interpolating missing station sequences or port calls from current GPS coordinates.
3. Isolate Indian operators into separate contracts inside `backend/app/ingestion/india_transit.py` (`GET /transit/india/status`), never merging BMTC and Karnataka KSRTC, never scraping protected portals, and explicitly reporting missing authorization/credentials (`authorization_required`, `credentials_required`, `agreement_required`).

## Consequences
### Positive
- Vehicle dossiers in `EntityDetailsPanel` render source-verified timelines and explicit unknown fields consistently across trains, buses, and ships.
- India providers remain ready to ingest authorized data as soon as environment credentials are provisioned without risking Terms of Service violations.

### Negative
- On-demand static GTFS ZIP indexing incurs a bounded cold-start download and in-memory parse (~6h cache TTL) on first Malaysia trip inspection.
- Port-of-origin and intermediate port calls for maritime vessels remain unavailable until a licensed port-call feed is added.
