# ADR 0005: Bounded OpenStreetMap transit infrastructure

## Status
Accepted

## Context

WORLDOS needs railway and bus infrastructure coverage without implying that infrastructure data represents live vehicle positions. Global Overpass queries can be expensive and are inappropriate for an interactive public endpoint. Operator GTFS-Realtime feeds have separate terms, credentials, and availability.

## Decision

- Retrieve railway tracks, rail stations, and bus stops from OpenStreetMap by a requested viewport bounding box, with a maximum extent of 2 degrees per axis and an upstream timeout.
- Return GeoJSON with OSM identifiers, source links, OpenStreetMap attribution, and retrieval time. This endpoint does not persist a world-state observation.
- Report GTFS-Realtime coverage as unavailable until an operator-authorized feed is explicitly configured. Never derive moving vehicles from static infrastructure.

## Consequences

### Positive

- Coverage is global in source scope while each request remains geographically bounded.
- Users can audit the OSM feature and distinguish infrastructure from realtime telemetry.

### Negative

- Data is limited by OSM completeness and Overpass availability and is not a continuous global extract.
- Vehicle positions remain unavailable until feed terms, credentials, and an ingestion adapter are established for specific operators.
