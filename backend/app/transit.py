"""Bounded OpenStreetMap transit infrastructure and operator feed catalog."""
from __future__ import annotations

import json
import logging
import os
from datetime import UTC, datetime, timedelta
from email.utils import parsedate_to_datetime
from urllib.error import HTTPError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

from .ingestion.gtfs_realtime import EXPIRE_SECONDS, FEEDS, FRESH_SECONDS, POLL_SECONDS, fetch_vehicle_feed, feed_metadata, parse_vehicle_feed, vehicle_bundle

logger = logging.getLogger(__name__)

OVERPASS_URL = "https://overpass-api.de/api/interpreter"
OSM_ATTRIBUTION = "© OpenStreetMap contributors"


def parse_overpass(payload: object, retrieved_at: datetime) -> dict:
    if not isinstance(payload, dict) or not isinstance(payload.get("elements"), list):
        raise ValueError("unexpected Overpass response")
    features = []
    for item in payload["elements"]:
        if not isinstance(item, dict):
            continue
        tags = item.get("tags") or {}
        if not isinstance(tags, dict):
            continue
        kind = "railway_track" if tags.get("railway") in {"rail", "light_rail", "subway", "tram", "narrow_gauge"} and item.get("type") == "way" else "railway" if tags.get("railway") in {"station", "halt", "tram_stop", "platform"} else "bus_stop" if tags.get("highway") == "bus_stop" or tags.get("amenity") == "bus_station" else None
        if not kind:
            continue
        lat, lon = item.get("lat"), item.get("lon")
        if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
            center = item.get("center") or {}
            lat, lon = center.get("lat"), center.get("lon")
        if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
            continue
        if not -90 <= lat <= 90 or not -180 <= lon <= 180:
            continue
        osm_type = item.get("type")
        osm_id = item.get("id")
        if osm_type not in {"node", "way", "relation"} or not isinstance(osm_id, int):
            continue
        geometry = {"type": "Point", "coordinates": [lon, lat]}
        if kind == "railway_track":
            points = item.get("geometry") or []
            coordinates = [[point.get("lon"), point.get("lat")] for point in points if isinstance(point, dict) and isinstance(point.get("lon"), (int, float)) and isinstance(point.get("lat"), (int, float))]
            if len(coordinates) < 2:
                continue
            geometry = {"type": "LineString", "coordinates": coordinates}
        features.append({
            "type": "Feature",
            "id": f"{osm_type}/{osm_id}",
            "geometry": geometry,
            "properties": {
                "name": tags.get("name") or ("Rail stop" if kind == "railway" else "Bus stop"),
                "kind": kind,
                "osm_type": osm_type,
                "osm_id": osm_id,
                "tags": tags,
                "source": "OpenStreetMap",
                "source_url": f"https://www.openstreetmap.org/{osm_type}/{osm_id}",
                "truth_class": "OBSERVED",
                "retrieved_at": retrieved_at.isoformat(),
            },
        })
    return {"type": "FeatureCollection", "features": features, "source": OSM_ATTRIBUTION, "source_url": "https://www.openstreetmap.org/copyright", "retrieved_at": retrieved_at.isoformat(), "status": "fresh" if features else "partial"}


def fetch_transit_infrastructure(min_lon: float, min_lat: float, max_lon: float, max_lat: float) -> dict:
    if not (-180 <= min_lon < max_lon <= 180 and -90 <= min_lat < max_lat <= 90):
        raise ValueError("invalid bounding box")
    if max_lon - min_lon > 2 or max_lat - min_lat > 2:
        raise ValueError("zoom in to a bounding box no larger than 2° by 2°")
    bbox = f"{min_lat},{min_lon},{max_lat},{max_lon}"
    query = f"[out:json][timeout:20];(node[railway~\"^(station|halt|tram_stop|platform)$\"]({bbox});way[railway~\"^(station|halt|tram_stop|platform)$\"]({bbox});way[railway~\"^(rail|light_rail|subway|tram|narrow_gauge)$\"]({bbox});node[highway=bus_stop]({bbox});node[amenity=bus_station]({bbox});way[amenity=bus_station]({bbox}););out center geom;"
    request = Request(OVERPASS_URL, data=urlencode({"data": query}).encode(), headers={"User-Agent": "WORLDOS/0.1 (transit infrastructure viewer)"})
    with urlopen(request, timeout=25) as response:  # fixed HTTPS Overpass endpoint
        raw = json.loads(response.read())
    return parse_overpass(raw, datetime.now(UTC))


def transit_enabled() -> bool:
    return os.getenv("WORLDOS_ENABLE_TRANSIT", "true").lower() in {"1", "true", "yes"}


def retry_delay(exc: Exception, now: datetime) -> float:
    """Respect Retry-After; otherwise retry on a later polling cycle, never in a tight loop."""
    delay = POLL_SECONDS * 2
    if isinstance(exc, HTTPError):
        value = exc.headers.get("Retry-After") if exc.headers else None
        if value:
            try:
                delay = max(delay, int(value))
            except ValueError:
                try:
                    delay = max(delay, (parsedate_to_datetime(value) - now).total_seconds())
                except (ValueError, TypeError, OverflowError):
                    pass
    return delay


def refresh_transit_feeds(repo=None) -> dict:
    from .storage import WorldRepository
    repo = repo or WorldRepository()
    fetched = persisted = 0
    with repo.transit_poll_guard() as acquired:
        if not acquired:
            return {"status": "already_running", "records_fetched": 0, "records_persisted": 0}
        for feed in FEEDS:
            now = datetime.now(UTC)
            cache = repo.transit_feed_cache()
            previous = cache.get(feed.id) or {}
            if previous.get("next_attempt_at") and previous["next_attempt_at"] > now:
                continue
            # Persist the throttle before networking, including failed attempts and restarts.
            repo.record_transit_attempt(feed.id, now, now + timedelta(seconds=POLL_SECONDS))
            source_id = repo.ensure_source(feed.source())
            run_id = repo.record_ingestion_run(source_id, "gtfs-rt-vehicle-v1", started_at=now)
            count = 0
            try:
                payload = fetch_vehicle_feed(feed)
                retrieved_at = datetime.now(UTC)
                records, stats = parse_vehicle_feed(payload, feed, retrieved_at)
                fetched += len(records)
                count = repo.ingest_many([vehicle_bundle(record) for record in records if (retrieved_at - record.observed_at).total_seconds() <= EXPIRE_SECONDS])
                # Full snapshots replace the visible membership, including an empty feed.
                repo.save_transit_feed(feed.id, payload, retrieved_at)
                repo.finish_ingestion_run(run_id, status="partial" if stats["rejected"] else "completed", records_fetched=stats["entities"], records_persisted=count, records_failed=stats["rejected"], freshness_observed_at=max((r.observed_at for r in records), default=None))
                persisted += count
            except Exception as exc:
                error = f"Upstream HTTP {exc.code}" if isinstance(exc, HTTPError) else f"Feed refresh failed ({type(exc).__name__})"
                next_attempt = now + timedelta(seconds=retry_delay(exc, now))
                repo.fail_transit_feed(feed.id, error, next_attempt)
                # A provider-wide 429 pauses sibling feeds on the same host as well.
                if isinstance(exc, HTTPError) and exc.code == 429:
                    from urllib.parse import urlsplit
                    for sibling in FEEDS:
                        if sibling.id != feed.id and urlsplit(sibling.url).hostname == urlsplit(feed.url).hostname:
                            repo.record_transit_attempt(sibling.id, now, next_attempt)
                            repo.fail_transit_feed(sibling.id, error, next_attempt)
                repo.finish_ingestion_run(run_id, status="failed", records_persisted=count, error_message=error)
                logger.warning("Transit feed %s: %s", feed.id, error)
    return {"status": "completed", "records_fetched": fetched, "records_persisted": persisted}


def realtime_feed_catalog(cache: dict | None = None, *, now: datetime | None = None, mode: str | None = None, feed_id: str | None = None, bbox: tuple | None = None, limit: int = 5000) -> dict:
    """Project persisted full snapshots; this read never calls an external service."""
    now = now or datetime.now(UTC)
    cache = cache or {}
    feeds, vehicles = [], []
    for feed in FEEDS:
        if (mode and feed.mode != mode) or (feed_id and feed.id != feed_id):
            continue
        saved = cache.get(feed.id) or {}
        info = {
            **feed_metadata(feed),
            "status": "unavailable",
            "count": 0,
            "stale_count": 0,
            "unknown_fix_time_count": 0,
            "expired_count": 0,
            "rejected_count": 0,
            "latest_observed_at": None,
            "retrieved_at": saved.get("retrieved_at"),
            "next_attempt_at": saved.get("next_attempt_at"),
            "error": saved.get("error"),
        }
        latest_obs: datetime | None = None
        if saved.get("payload") is not None and saved.get("retrieved_at"):
            try:
                records, stats = parse_vehicle_feed(bytes(saved["payload"]), feed, saved["retrieved_at"])
                info["rejected_count"] = stats["rejected"]
                for record in records:
                    age = max(0, (now - record.observed_at).total_seconds())
                    if age > EXPIRE_SECONDS:
                        info["expired_count"] += 1
                        continue
                    if latest_obs is None or record.observed_at > latest_obs:
                        latest_obs = record.observed_at
                    status = "stale" if age > FRESH_SECONDS or saved.get("error") else "partial" if record.timestamp_basis == "feed_header" else "fresh"
                    info["count"] += 1
                    info["stale_count"] += status == "stale"
                    info["unknown_fix_time_count"] += record.timestamp_basis == "feed_header"
                    if bbox:
                        west, south, east, north = bbox
                        lon_ok = west <= record.longitude <= east if west <= east else record.longitude >= west or record.longitude <= east
                        if not lon_ok or not south <= record.latitude <= north:
                            continue
                    vehicles.append({**record.model_dump(mode="json", exclude={"raw_entity_base64"}), "age_seconds": round(age), "freshness": status})
                if latest_obs is not None:
                    info["latest_observed_at"] = latest_obs.isoformat()
                if info["count"]:
                    info["status"] = "stale" if info["stale_count"] == info["count"] else "partial" if info["stale_count"] or info["unknown_fix_time_count"] or info["rejected_count"] or info["expired_count"] else "fresh"
                else:
                    info["status"] = "unavailable" if saved.get("error") else "stale" if (now - saved["retrieved_at"]).total_seconds() > FRESH_SECONDS else "partial"
            except Exception:
                info["error"] = "Stored feed cannot be decoded"
        feeds.append(info)
    vehicles.sort(key=lambda v: (v["age_seconds"], v["id"]))
    statuses = {f["status"] for f in feeds}
    status = "unavailable" if statuses == {"unavailable"} else "fresh" if statuses == {"fresh"} else "partial"
    return {
        "status": status,
        "feeds": feeds,
        "vehicles": vehicles[:limit],
        "total_matched": len(vehicles),
        "truncated": len(vehicles) > limit,
        "as_of": now.isoformat(),
        "enabled": transit_enabled(),
        "stale_after_seconds": FRESH_SECONDS,
        "max_position_age_seconds": EXPIRE_SECONDS,
    }
