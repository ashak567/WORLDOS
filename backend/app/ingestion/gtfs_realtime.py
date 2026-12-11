"""Registered, keyless GTFS-RT VehiclePosition sources. No schedule interpolation."""
from __future__ import annotations

import base64
import gzip
import hashlib
import math
from dataclasses import asdict, dataclass
from datetime import UTC, datetime
from io import BytesIO
from typing import Literal
from urllib.request import HTTPRedirectHandler, Request, build_opener
from uuid import UUID, uuid5

from google.transit import gtfs_realtime_pb2 as gtfs
from pydantic import BaseModel, Field

from ..domain import Confidence, Entity, EntityIdentifier, Evidence, Geometry, Observation, Provenance, Source, TimeInterval, WorldBundle

MAX_BYTES = 5_000_000
MAX_ENTITIES = 10_000
POLL_SECONDS = 120
FRESH_SECONDS = 180
EXPIRE_SECONDS = 900
LICENSE_URL = "https://creativecommons.org/licenses/by/4.0/"
NAMESPACE = UUID("baf0032a-55a1-4d99-ade6-24cc89c22f89")


def stable_id(*parts: str) -> UUID:
    return uuid5(NAMESPACE, ":".join(parts))


@dataclass(frozen=True)
class TransitFeed:
    id: str
    name: str
    mode: Literal["train", "bus"]
    region: str
    url: str
    documentation_url: str
    attribution: str
    center: tuple[float, float]

    def source(self) -> Source:
        return Source(id=stable_id("source", self.id), slug=self.id, name=self.name,
                      publisher=self.attribution, license="CC BY 4.0", homepage=self.documentation_url,
                      refresh_policy=f"GTFS-RT full snapshot; poll no faster than {POLL_SECONDS}s")


MY_DOCS = "https://developer.data.gov.my/realtime-api/gtfs-realtime.en"
MY_URL = "https://api.data.gov.my/gtfs-realtime/vehicle-position/"
FEEDS = (
    TransitFeed("fi-digitraffic", "Fintraffic trains", "train", "Finland", "https://rata.digitraffic.fi/api/v1/trains/gtfs-rt-locations", "https://www.digitraffic.fi/en/railway-traffic/", "Fintraffic / digitraffic.fi", (25.0, 61.0)),
    TransitFeed("my-ktmb", "KTMB trains", "train", "Malaysia", MY_URL + "ktmb/", MY_DOCS, "Government of Malaysia / KTMB", (101.7, 3.14)),
    TransitFeed("my-rapid-kl", "Rapid KL buses", "bus", "Klang Valley, Malaysia", MY_URL + "prasarana/?category=rapid-bus-kl", MY_DOCS, "Government of Malaysia / Prasarana", (101.69, 3.14)),
    TransitFeed("my-rapid-penang", "Rapid Penang buses", "bus", "Penang, Malaysia", MY_URL + "prasarana/?category=rapid-bus-penang", MY_DOCS, "Government of Malaysia / Prasarana", (100.33, 5.41)),
)
FEED_BY_ID = {feed.id: feed for feed in FEEDS}


class TransitVehicle(BaseModel):
    id: str
    entity_id: UUID
    evidence_id: UUID
    feed_id: str
    mode: Literal["train", "bus"]
    canonical_name: str
    vehicle_id: str
    route_id: str | None = None
    trip_id: str | None = None
    latitude: float = Field(ge=-90, le=90)
    longitude: float = Field(ge=-180, le=180)
    bearing: float | None = None
    speed_mps: float | None = None
    observed_at: datetime
    timestamp_basis: Literal["vehicle", "feed_header"]
    retrieved_at: datetime
    source_name: str
    evidence_locator: str
    evidence_content_hash: str
    raw_entity_base64: str
    truth_class: Literal["OBSERVED"] = "OBSERVED"


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        raise ValueError("Redirects are not permitted for registered transit feeds")


def fetch_vehicle_feed(feed: TransitFeed) -> bytes:
    # URLs come only from FEEDS, never from an API caller or browser.
    request = Request(feed.url, headers={"User-Agent": "WORLDOS/0.1", "Digitraffic-User": "WORLDOS/0.1", "Accept-Encoding": "gzip"})
    with build_opener(NoRedirect()).open(request, timeout=20) as response:
        payload = response.read(MAX_BYTES + 1)
        if len(payload) > MAX_BYTES:
            raise ValueError("GTFS-RT response exceeds size limit")
        if response.headers.get("Content-Encoding", "").lower() == "gzip":
            with gzip.GzipFile(fileobj=BytesIO(payload)) as compressed:
                payload = compressed.read(MAX_BYTES + 1)
        if len(payload) > MAX_BYTES:
            raise ValueError("GTFS-RT decompressed response exceeds size limit")
        return payload


def parse_vehicle_feed(raw: bytes, feed: TransitFeed, retrieved_at: datetime) -> tuple[list[TransitVehicle], dict]:
    if len(raw) > MAX_BYTES:
        raise ValueError("GTFS-RT response exceeds size limit")
    message = gtfs.FeedMessage.FromString(raw)
    if not message.IsInitialized() or message.header.gtfs_realtime_version not in {"1.0", "2.0"}:
        raise ValueError("Invalid GTFS-RT header or required fields")
    if message.header.incrementality != gtfs.FeedHeader.FULL_DATASET:
        raise ValueError("Differential GTFS-RT feeds are not supported")
    if len(message.entity) > MAX_ENTITIES:
        raise ValueError("GTFS-RT entity limit exceeded")
    vehicles: dict[str, TransitVehicle] = {}
    rejected = 0
    header_time = message.header.timestamp if message.header.HasField("timestamp") else None
    for entity in message.entity:
        if entity.is_deleted or not entity.HasField("vehicle"):
            continue
        vehicle = entity.vehicle
        if not vehicle.HasField("position"):
            rejected += 1
            continue
        position = vehicle.position
        timestamp = vehicle.timestamp if vehicle.HasField("timestamp") else header_time
        vehicle_key = vehicle.vehicle.id or entity.id
        if not timestamp or not vehicle_key:
            rejected += 1
            continue
        try:
            observed_at = datetime.fromtimestamp(timestamp, UTC)
        except (ValueError, OverflowError, OSError):
            rejected += 1
            continue
        if (observed_at - retrieved_at).total_seconds() > 120 or not (math.isfinite(position.latitude) and math.isfinite(position.longitude)) or not (-90 <= position.latitude <= 90 and -180 <= position.longitude <= 180) or (position.latitude == 0 and position.longitude == 0):
            rejected += 1
            continue
        # Preserve the header alongside the entity so a fallback timestamp is auditable.
        fragment = gtfs.FeedMessage()
        fragment.header.CopyFrom(message.header)
        fragment.entity.add().CopyFrom(entity)
        entity_bytes = fragment.SerializeToString(deterministic=True)
        digest = hashlib.sha256(entity_bytes).hexdigest()
        identity = f"{feed.id}:{vehicle_key}"
        record = TransitVehicle(
            id=identity, entity_id=stable_id("vehicle", identity), evidence_id=stable_id("evidence", feed.id, digest, str(timestamp)),
            feed_id=feed.id, mode=feed.mode, canonical_name=f"{feed.name} · {vehicle.vehicle.label or vehicle_key}", vehicle_id=vehicle_key,
            route_id=vehicle.trip.route_id or None, trip_id=vehicle.trip.trip_id or None,
            latitude=position.latitude, longitude=position.longitude,
            bearing=position.bearing if position.HasField("bearing") and math.isfinite(position.bearing) and 0 <= position.bearing < 360 else None,
            speed_mps=position.speed if position.HasField("speed") and math.isfinite(position.speed) and position.speed >= 0 else None,
            observed_at=observed_at, timestamp_basis="vehicle" if vehicle.HasField("timestamp") else "feed_header",
            retrieved_at=retrieved_at, source_name=feed.attribution, evidence_locator=feed.url,
            evidence_content_hash=digest, raw_entity_base64=base64.b64encode(entity_bytes).decode(),
        )
        previous = vehicles.get(identity)
        if previous is None or record.observed_at >= previous.observed_at:
            vehicles[identity] = record
    return list(vehicles.values()), {"entities": len(message.entity), "rejected": rejected, "header_timestamp": header_time}


def vehicle_bundle(record: TransitVehicle) -> WorldBundle:
    feed = FEED_BY_ID[record.feed_id]
    source = feed.source()
    evidence_id = record.evidence_id
    observation_id = stable_id("observation", str(evidence_id))
    interval = TimeInterval(id=stable_id("interval", str(evidence_id)), starts_at=record.observed_at, ends_at=record.observed_at, precision="instant")
    confidence = Confidence(value=0.9 if record.timestamp_basis == "vehicle" else 0.6, method="operator_reported_position")
    attributes = record.model_dump(mode="json", exclude={"raw_entity_base64"})
    return WorldBundle(
        source=source,
        entity=Entity(id=record.entity_id, kind="asset", canonical_name=record.canonical_name, source_id=source.id, source_key=record.vehicle_id, confidence=confidence, attributes={"mode": record.mode, "feed_id": feed.id}),
        identifiers=[EntityIdentifier(source_id=source.id, source_key=record.vehicle_id, scheme="gtfs_vehicle", value=record.id, confidence=confidence)],
        evidence=Evidence(id=evidence_id, source_id=source.id, locator=f"{feed.url}#entity-sha256={record.evidence_content_hash}&timestamp={int(record.observed_at.timestamp())}", retrieved_at=record.retrieved_at, content_hash=record.evidence_content_hash, excerpt=record.raw_entity_base64),
        provenance=Provenance(id=stable_id("provenance", str(evidence_id)), evidence_id=evidence_id, pipeline_version="gtfs-rt-vehicle-v1", transformation={"raw_encoding": "base64 GTFS-RT FeedMessage fragment: header + entity", "timestamp_basis": record.timestamp_basis, "position": "publisher coordinates; no interpolation"}),
        time_interval=interval,
        geometry=Geometry(id=stable_id("geometry", str(evidence_id)), entity_id=record.entity_id, geojson={"type": "Point", "coordinates": [record.longitude, record.latitude]}, geometry_kind="position", source_id=source.id, evidence_id=evidence_id, confidence=confidence, valid_during=interval),
        observation=Observation(id=observation_id, subject_entity_id=record.entity_id, measure="transit.vehicle_position", value=1, unit="position_report", time_interval_id=interval.id, evidence_id=evidence_id, provenance_id=stable_id("provenance", str(evidence_id)), confidence=confidence, attributes=attributes),
    )


def feed_metadata(feed: TransitFeed) -> dict:
    return {**asdict(feed), "license": "CC BY 4.0", "license_url": LICENSE_URL, "poll_seconds": POLL_SECONDS, "changes": "Decoded and filtered; coordinates are not interpolated", "limitations": "Operator telemetry may be missing, delayed or inaccurate. A feed timestamp does not establish the age of a GPS fix."}
