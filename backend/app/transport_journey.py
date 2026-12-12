"""Unified cross-modal transport journey resolution for trains, buses, and ships."""
from __future__ import annotations

import csv
import gzip
import io
import json
import logging
import threading
import time
import zipfile
from collections.abc import Callable
from datetime import UTC, datetime, timedelta
from typing import Any, Literal
from urllib.request import Request, urlopen
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

from .ingestion.gtfs_realtime import FEED_BY_ID
from .ingestion.maritime import load_sample_vessels
from .transit import realtime_feed_catalog

logger = logging.getLogger(__name__)

StopStatus = Literal["completed", "upcoming", "delayed", "cancelled", "skipped", "unknown"]

DIGITRAFFIC_STATIONS_URL = "https://rata.digitraffic.fi/api/v1/metadata/stations"
DIGITRAFFIC_TRAIN_URL_TEMPLATE = "https://rata.digitraffic.fi/api/v1/trains/latest/{train_number}"
MY_STATIC_GTFS_URLS: dict[str, tuple[str, str, str]] = {
    "my-ktmb": (
        "https://api.data.gov.my/gtfs-static/ktmb/",
        "Government of Malaysia / KTMB GTFS Static (CC BY 4.0)",
        "https://developer.data.gov.my/static-api/gtfs-static",
    ),
    "my-rapid-kl": (
        "https://api.data.gov.my/gtfs-static/prasarana/?category=rapid-bus-kl",
        "Government of Malaysia / Prasarana GTFS Static (CC BY 4.0)",
        "https://developer.data.gov.my/static-api/gtfs-static",
    ),
    "my-rapid-penang": (
        "https://api.data.gov.my/gtfs-static/prasarana/?category=rapid-bus-penang",
        "Government of Malaysia / Prasarana GTFS Static (CC BY 4.0)",
        "https://developer.data.gov.my/static-api/gtfs-static",
    ),
}
MY_TZ = ZoneInfo("Asia/Kuala_Lumpur")
MAX_STATIC_ZIP_BYTES = 50_000_000
STATION_CACHE_TTL_SECONDS = 12 * 3600
GTFS_CACHE_TTL_SECONDS = 6 * 3600

_cache_lock = threading.Lock()
_fi_stations_cache: tuple[float, dict[str, dict[str, Any]]] | None = None
_my_gtfs_cache: dict[str, tuple[float, dict[str, Any]]] = {}


class JourneyStop(BaseModel):
    sequence: int
    stop_id: str | None = None
    stop_name: str
    city_or_municipality: str | None = None
    state_or_region: str | None = None
    country: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    scheduled_arrival: datetime | None = None
    actual_arrival: datetime | None = None
    estimated_arrival: datetime | None = None
    scheduled_departure: datetime | None = None
    actual_departure: datetime | None = None
    estimated_departure: datetime | None = None
    status: StopStatus = "unknown"
    delay_seconds: int | None = None
    track_or_platform: str | None = None


class TransportJourney(BaseModel):
    id: str
    mode: Literal["train", "bus", "ship"]
    vehicle_id: str
    operator: str
    service_number: str | None = None
    route_id: str | None = None
    route_name: str | None = None
    trip_id: str | None = None
    latitude: float | None = None
    longitude: float | None = None
    bearing: float | None = None
    speed_mps: float | None = None
    observed_at: datetime | None = None
    retrieved_at: datetime | None = None
    source_name: str
    freshness: str = "unknown"
    truth_class: str = "OBSERVED"
    origin: str | None = None
    destination: str | None = None
    scheduled_departure: datetime | None = None
    actual_departure: datetime | None = None
    estimated_departure: datetime | None = None
    scheduled_arrival: datetime | None = None
    actual_arrival: datetime | None = None
    estimated_arrival: datetime | None = None
    journey_status: str = "unknown"
    stops: list[JourneyStop] = Field(default_factory=list)
    observed_track: list[dict[str, Any]] = Field(default_factory=list)
    schedule_source_name: str | None = None
    schedule_source_url: str | None = None
    unknown_fields: list[str] = Field(default_factory=list)
    limitations: list[str] = Field(default_factory=list)


def _default_fetch_bytes(url: str, timeout: float = 15.0) -> bytes:
    req = Request(
        url,
        headers={
            "User-Agent": "WORLDOS/0.1",
            "Digitraffic-User": "WORLDOS/0.1",
            "Accept-Encoding": "gzip",
        },
    )
    with urlopen(req, timeout=timeout) as resp:
        data = resp.read(MAX_STATIC_ZIP_BYTES + 1)
        if len(data) > MAX_STATIC_ZIP_BYTES:
            raise ValueError("Upstream schedule payload exceeded 50 MB size limit")
        if resp.headers.get("Content-Encoding", "").lower() == "gzip":
            data = gzip.decompress(data)
            if len(data) > MAX_STATIC_ZIP_BYTES:
                raise ValueError("Decompressed schedule payload exceeded 50 MB size limit")
        return data


def _parse_iso(value: Any) -> datetime | None:
    if not value or not isinstance(value, str):
        return None
    try:
        dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=UTC)
    except ValueError:
        return None


def _parse_gtfs_service_time(service_date: str | None, hhmmss: str | None) -> datetime | None:
    if not hhmmss or not hhmmss.strip():
        return None
    parts = hhmmss.strip().split(":")
    if len(parts) != 3:
        return None
    try:
        hours, mins, secs = int(parts[0]), int(parts[1]), int(parts[2])
        if hours < 0 or mins < 0 or mins >= 60 or secs < 0 or secs >= 60:
            return None
        base_date = datetime.strptime(service_date, "%Y-%m-%d").date() if service_date else datetime.now(MY_TZ).date()
        local_dt = datetime(base_date.year, base_date.month, base_date.day, tzinfo=MY_TZ) + timedelta(
            hours=hours, minutes=mins, seconds=secs
        )
        return local_dt.astimezone(UTC)
    except ValueError:
        return None


def _get_digitraffic_stations(fetcher: Callable[[str], bytes]) -> dict[str, dict[str, Any]]:
    global _fi_stations_cache
    now = time.monotonic()
    with _cache_lock:
        if _fi_stations_cache and now - _fi_stations_cache[0] < STATION_CACHE_TTL_SECONDS:
            return _fi_stations_cache[1]
    raw = fetcher(DIGITRAFFIC_STATIONS_URL)
    items = json.loads(raw.decode("utf-8"))
    if not isinstance(items, list):
        return {}
    mapping = {
        str(row["stationShortCode"]): row
        for row in items
        if isinstance(row, dict) and row.get("stationShortCode")
    }
    with _cache_lock:
        _fi_stations_cache = (time.monotonic(), mapping)
    return mapping


def _extract_train_number(vehicle: dict[str, Any]) -> str | None:
    vid = str(vehicle.get("vehicle_id") or "").strip()
    if vid.isdigit():
        return vid
    trip_id = str(vehicle.get("trip_id") or "").strip()
    prefix = trip_id.split("_", 1)[0]
    if prefix.isdigit():
        return prefix
    return None


def resolve_fintraffic_train_journey(
    vehicle: dict[str, Any],
    *,
    fetcher: Callable[[str], bytes] | None = None,
) -> TransportJourney:
    fetch = fetcher or _default_fetch_bytes
    feed = FEED_BY_ID["fi-digitraffic"]
    base = TransportJourney(
        id=str(vehicle["id"]),
        mode="train",
        vehicle_id=str(vehicle["vehicle_id"]),
        operator="VR / Fintraffic",
        service_number=_extract_train_number(vehicle) or str(vehicle.get("vehicle_id")),
        route_id=vehicle.get("route_id"),
        trip_id=vehicle.get("trip_id"),
        latitude=vehicle.get("latitude"),
        longitude=vehicle.get("longitude"),
        bearing=vehicle.get("bearing"),
        speed_mps=vehicle.get("speed_mps"),
        observed_at=_parse_iso(vehicle.get("observed_at")),
        retrieved_at=_parse_iso(vehicle.get("retrieved_at")),
        source_name=feed.attribution,
        freshness=str(vehicle.get("freshness") or "unknown"),
        truth_class=str(vehicle.get("truth_class") or "OBSERVED"),
    )

    train_number = _extract_train_number(vehicle)
    if not train_number:
        base.unknown_fields = ["origin", "destination", "scheduled_departure", "scheduled_arrival", "stops"]
        base.limitations = ["Train number could not be matched cleanly from GTFS-RT vehicle or trip identifiers."]
        return base

    try:
        raw_train = fetch(DIGITRAFFIC_TRAIN_URL_TEMPLATE.format(train_number=train_number))
        train_list = json.loads(raw_train.decode("utf-8"))
        stations = _get_digitraffic_stations(fetch)
    except Exception as exc:
        logger.warning("Digitraffic timetable fetch failed for %s: %s", train_number, exc)
        base.unknown_fields = ["origin", "destination", "scheduled_departure", "scheduled_arrival", "stops"]
        base.limitations = ["Fintraffic REST timetable feed temporarily unreachable; live position telemetry only."]
        return base

    if not isinstance(train_list, list) or not train_list or not isinstance(train_list[0], dict):
        base.unknown_fields = ["origin", "destination", "scheduled_departure", "scheduled_arrival", "stops"]
        base.limitations = ["Fintraffic REST timetable returned no active record for this train number."]
        return base

    train = train_list[0]
    commuter = str(train.get("commuterLineID") or "").strip()
    train_type = str(train.get("trainType") or "").strip()
    base.service_number = f"{train_type} {train_number}".strip() if train_type else train_number
    base.route_name = commuter or (f"{train.get('trainCategory', '')} {base.service_number}".strip() or None)
    if train.get("operatorShortCode"):
        base.operator = f"{str(train['operatorShortCode']).upper()} · Fintraffic"
    base.schedule_source_name = "Fintraffic Digitraffic Rail REST v1 (CC BY 4.0)"
    base.schedule_source_url = "https://www.digitraffic.fi/en/railway-traffic/"

    rows = [r for r in (train.get("timeTableRows") or []) if isinstance(r, dict) and r.get("stationShortCode")]
    commercial = [r for r in rows if r.get("commercialStop") or r.get("trainStopping")]
    chosen_rows = commercial or rows

    grouped: list[dict[str, Any]] = []
    for row in chosen_rows:
        code = str(row["stationShortCode"])
        if grouped and grouped[-1]["code"] == code:
            if row.get("type") == "ARRIVAL" and not grouped[-1].get("arrival"):
                grouped[-1]["arrival"] = row
            elif row.get("type") == "DEPARTURE" and not grouped[-1].get("departure"):
                grouped[-1]["departure"] = row
            else:
                entry = {"code": code, "arrival": row if row.get("type") == "ARRIVAL" else None, "departure": row if row.get("type") == "DEPARTURE" else None}
                grouped.append(entry)
        else:
            grouped.append({
                "code": code,
                "arrival": row if row.get("type") == "ARRIVAL" else None,
                "departure": row if row.get("type") == "DEPARTURE" else None,
            })

    stops: list[JourneyStop] = []
    for idx, grp in enumerate(grouped, start=1):
        code = grp["code"]
        arr = grp.get("arrival")
        dep = grp.get("departure")
        ref = dep or arr or {}
        st_meta = stations.get(code) or {}
        cancelled = bool((arr and arr.get("cancelled")) or (dep and dep.get("cancelled")))
        act_arr = _parse_iso(arr.get("actualTime")) if arr else None
        act_dep = _parse_iso(dep.get("actualTime")) if dep else None
        est_arr = _parse_iso(arr.get("liveEstimateTime")) if arr else None
        est_dep = _parse_iso(dep.get("liveEstimateTime")) if dep else None
        sch_arr = _parse_iso(arr.get("scheduledTime")) if arr else None
        sch_dep = _parse_iso(dep.get("scheduledTime")) if dep else None
        diff_min = ref.get("differenceInMinutes")
        if cancelled:
            status: StopStatus = "cancelled"
        elif act_arr or act_dep:
            status = "completed"
        elif isinstance(diff_min, (int, float)) and diff_min > 2:
            status = "delayed"
        elif sch_arr or sch_dep or est_arr or est_dep:
            status = "upcoming"
        else:
            status = "unknown"

        delay_sec = int(diff_min * 60) if isinstance(diff_min, (int, float)) else None
        stops.append(
            JourneyStop(
                sequence=idx,
                stop_id=code,
                stop_name=str(st_meta.get("stationName") or code),
                country=str(ref.get("countryCode") or st_meta.get("countryCode") or "FI"),
                latitude=st_meta.get("latitude"),
                longitude=st_meta.get("longitude"),
                scheduled_arrival=sch_arr,
                actual_arrival=act_arr,
                estimated_arrival=est_arr,
                scheduled_departure=sch_dep,
                actual_departure=act_dep,
                estimated_departure=est_dep,
                status=status,
                delay_seconds=delay_sec,
                track_or_platform=str(ref.get("commercialTrack")) if ref.get("commercialTrack") else None,
            )
        )

    base.stops = stops
    if stops:
        base.origin = stops[0].stop_name
        base.destination = stops[-1].stop_name
        base.scheduled_departure = stops[0].scheduled_departure or stops[0].scheduled_arrival
        base.actual_departure = stops[0].actual_departure or stops[0].actual_arrival
        base.estimated_departure = stops[0].estimated_departure or stops[0].estimated_arrival
        base.scheduled_arrival = stops[-1].scheduled_arrival or stops[-1].scheduled_departure
        base.actual_arrival = stops[-1].actual_arrival or stops[-1].actual_departure
        base.estimated_arrival = stops[-1].estimated_arrival or stops[-1].estimated_departure

    if train.get("cancelled"):
        base.journey_status = "cancelled"
    elif train.get("runningCurrently"):
        delayed = any(s.delay_seconds and s.delay_seconds > 120 for s in stops)
        base.journey_status = "delayed" if delayed else "running"
    elif stops and all(s.status == "completed" for s in stops):
        base.journey_status = "completed"
    else:
        base.journey_status = "scheduled"

    unknowns: list[str] = []
    if vehicle.get("timestamp_basis") == "feed_header":
        unknowns.append("per_vehicle_gps_fix_timestamp")
    if base.actual_arrival is None:
        unknowns.append("actual_arrival_pending")
    base.unknown_fields = unknowns
    base.limitations = [
        "Timetable stops match Fintraffic Digitraffic train number; GTFS-RT header timestamp leaves exact GPS fix age unknown."
    ]
    return base


def parse_gtfs_static_index(zip_bytes: bytes) -> dict[str, Any]:
    """Parse needed GTFS static CSV tables from a ZIP archive in bounded memory."""
    routes: dict[str, dict[str, str]] = {}
    trips: dict[str, dict[str, str]] = {}
    stops: dict[str, dict[str, str]] = {}
    stop_times_by_trip: dict[str, list[dict[str, Any]]] = {}

    with zipfile.ZipFile(io.BytesIO(zip_bytes)) as zf:
        names = set(zf.namelist())
        if "routes.txt" in names:
            with zf.open("routes.txt") as fp:
                for row in csv.DictReader(io.TextIOWrapper(fp, encoding="utf-8-sig", newline="")):
                    rid = (row.get("route_id") or "").strip()
                    if rid:
                        routes[rid] = row
        if "trips.txt" in names:
            with zf.open("trips.txt") as fp:
                for row in csv.DictReader(io.TextIOWrapper(fp, encoding="utf-8-sig", newline="")):
                    tid = (row.get("trip_id") or "").strip()
                    if tid:
                        trips[tid] = row
        if "stops.txt" in names:
            with zf.open("stops.txt") as fp:
                for row in csv.DictReader(io.TextIOWrapper(fp, encoding="utf-8-sig", newline="")):
                    sid = (row.get("stop_id") or "").strip()
                    if sid:
                        stops[sid] = row
        if "stop_times.txt" in names:
            with zf.open("stop_times.txt") as fp:
                for row in csv.DictReader(io.TextIOWrapper(fp, encoding="utf-8-sig", newline="")):
                    tid = (row.get("trip_id") or "").strip()
                    if not tid or tid not in trips:
                        continue
                    try:
                        seq = int(row.get("stop_sequence") or 0)
                    except ValueError:
                        seq = 0
                    stop_times_by_trip.setdefault(tid, []).append({
                        "sequence": seq,
                        "stop_id": (row.get("stop_id") or "").strip(),
                        "arrival_time": (row.get("arrival_time") or "").strip() or None,
                        "departure_time": (row.get("departure_time") or "").strip() or None,
                    })
    for tid in stop_times_by_trip:
        stop_times_by_trip[tid].sort(key=lambda item: item["sequence"])
    return {"routes": routes, "trips": trips, "stops": stops, "stop_times_by_trip": stop_times_by_trip}


def _get_malaysia_gtfs_index(feed_id: str, fetcher: Callable[[str], bytes]) -> dict[str, Any]:
    now = time.monotonic()
    with _cache_lock:
        cached = _my_gtfs_cache.get(feed_id)
        if cached and now - cached[0] < GTFS_CACHE_TTL_SECONDS:
            return cached[1]
    url, _, _ = MY_STATIC_GTFS_URLS[feed_id]
    index = parse_gtfs_static_index(fetcher(url))
    with _cache_lock:
        _my_gtfs_cache[feed_id] = (time.monotonic(), index)
    return index


def resolve_malaysia_gtfs_journey(
    vehicle: dict[str, Any],
    *,
    fetcher: Callable[[str], bytes] | None = None,
) -> TransportJourney:
    fetch = fetcher or _default_fetch_bytes
    feed_id = str(vehicle["feed_id"])
    feed = FEED_BY_ID[feed_id]
    mode: Literal["train", "bus"] = "train" if feed.mode == "train" else "bus"
    static_url, static_source_name, docs_url = MY_STATIC_GTFS_URLS[feed_id]
    base = TransportJourney(
        id=str(vehicle["id"]),
        mode=mode,
        vehicle_id=str(vehicle["vehicle_id"]),
        operator=feed.attribution,
        service_number=vehicle.get("route_id") or vehicle.get("vehicle_id"),
        route_id=vehicle.get("route_id"),
        trip_id=vehicle.get("trip_id"),
        latitude=vehicle.get("latitude"),
        longitude=vehicle.get("longitude"),
        bearing=vehicle.get("bearing"),
        speed_mps=vehicle.get("speed_mps"),
        observed_at=_parse_iso(vehicle.get("observed_at")),
        retrieved_at=_parse_iso(vehicle.get("retrieved_at")),
        source_name=feed.attribution,
        freshness=str(vehicle.get("freshness") or "unknown"),
        truth_class=str(vehicle.get("truth_class") or "OBSERVED"),
        schedule_source_name=static_source_name,
        schedule_source_url=docs_url or static_url,
    )

    trip_id = str(vehicle.get("trip_id") or "").strip()
    if not trip_id:
        base.unknown_fields = [
            "origin", "destination", "scheduled_departure", "scheduled_arrival",
            "actual_departure", "actual_arrival", "estimated_departure", "estimated_arrival", "stops",
        ]
        base.limitations = ["GTFS-RT report omitted trip_id; WORLDOS never infers stops or routes from coordinates."]
        return base

    try:
        index = _get_malaysia_gtfs_index(feed_id, fetch)
    except Exception as exc:
        logger.warning("Malaysia GTFS static load failed for %s: %s", feed_id, exc)
        base.unknown_fields = ["origin", "destination", "scheduled_departure", "scheduled_arrival", "stops"]
        base.limitations = ["GTFS Static schedule bundle unavailable; live GPS vehicle telemetry only."]
        return base

    trip = index["trips"].get(trip_id)
    if not trip:
        route = index["routes"].get(str(vehicle.get("route_id") or "").strip())
        if route:
            base.route_name = route.get("route_long_name") or route.get("route_short_name") or None
            base.service_number = route.get("route_short_name") or base.service_number
        base.unknown_fields = [
            "origin", "destination", "scheduled_departure", "scheduled_arrival",
            "actual_departure", "actual_arrival", "estimated_departure", "estimated_arrival", "stops",
        ]
        base.limitations = [
            "Publisher trip_id did not match the latest GTFS Static trips table (known provider caveat for some Malaysia trips); schedule remains unknown."
        ]
        return base

    route = index["routes"].get(trip.get("route_id") or str(vehicle.get("route_id") or ""))
    if route:
        base.route_id = trip.get("route_id") or base.route_id
        base.route_name = route.get("route_long_name") or route.get("route_short_name") or trip.get("trip_headsign") or None
        base.service_number = route.get("route_short_name") or base.service_number
    elif trip.get("trip_headsign"):
        base.route_name = trip.get("trip_headsign")

    obs_local_date = base.observed_at.astimezone(MY_TZ).strftime("%Y-%m-%d") if base.observed_at else None
    stops_map = index["stops"]
    raw_stops = index["stop_times_by_trip"].get(trip_id, [])
    stops: list[JourneyStop] = []
    for idx, st in enumerate(raw_stops, start=1):
        meta = stops_map.get(st["stop_id"]) or {}
        lat = float(meta["stop_lat"]) if meta.get("stop_lat") else None
        lon = float(meta["stop_lon"]) if meta.get("stop_lon") else None
        stops.append(
            JourneyStop(
                sequence=idx,
                stop_id=st["stop_id"] or None,
                stop_name=(meta.get("stop_name") or st["stop_id"] or f"Stop {idx}").strip(),
                country="MY",
                latitude=lat,
                longitude=lon,
                scheduled_arrival=_parse_gtfs_service_time(obs_local_date, st["arrival_time"]),
                scheduled_departure=_parse_gtfs_service_time(obs_local_date, st["departure_time"]),
                status="unknown",
            )
        )

    base.stops = stops
    if stops:
        base.origin = stops[0].stop_name
        base.destination = stops[-1].stop_name
        base.scheduled_departure = stops[0].scheduled_departure or stops[0].scheduled_arrival
        base.scheduled_arrival = stops[-1].scheduled_arrival or stops[-1].scheduled_departure
        base.journey_status = "scheduled"

    base.unknown_fields = [
        "actual_departure",
        "estimated_departure",
        "actual_arrival",
        "estimated_arrival",
        "stop_realtime_arrivals",
    ]
    base.limitations = [
        "data.gov.my publishes GTFS-Static schedules and GTFS-RT VehiclePositions without TripUpdate predictions; stop actual/estimated times remain explicitly unknown."
    ]
    return base


def resolve_ship_journey(
    vessel_row: dict[str, Any],
    track_rows: list[dict[str, Any]] | None = None,
) -> TransportJourney:
    attr = vessel_row.get("attributes") or {}
    mmsi = str(attr.get("mmsi") or vessel_row.get("canonical_name") or vessel_row.get("entity_id") or "")
    imo = attr.get("imo")
    dest = attr.get("destination")
    dest_clean = str(dest).strip() if dest and str(dest).strip() not in {"", "En Route"} else None
    eta_dt = _parse_iso(attr.get("eta"))

    observed_track = [
        {
            "observed_at": pt.get("observed_at"),
            "latitude": pt.get("latitude"),
            "longitude": pt.get("longitude"),
            "sog_knots": (pt.get("attributes") or {}).get("sog_knots"),
            "cog_degrees": (pt.get("attributes") or {}).get("cog_degrees"),
        }
        for pt in (track_rows or [])
        if pt.get("latitude") is not None and pt.get("longitude") is not None
    ]

    speed_kts = attr.get("sog_knots")
    speed_mps = round(float(speed_kts) * 0.514444, 2) if isinstance(speed_kts, (int, float)) else None
    heading = attr.get("heading_degrees") or attr.get("cog_degrees")

    unknowns = ["origin", "scheduled_departure", "actual_departure", "scheduled_arrival", "actual_arrival", "intermediate_port_calls"]
    if eta_dt is None:
        unknowns.append("estimated_arrival")

    return TransportJourney(
        id=str(vessel_row.get("entity_id") or mmsi),
        mode="ship",
        vehicle_id=mmsi,
        operator=f"{attr.get('flag') or 'Unknown flag'} · {attr.get('ship_type') or 'Vessel'}",
        service_number=f"IMO {imo}" if imo else attr.get("callsign"),
        route_id=attr.get("callsign"),
        route_name=dest_clean,
        latitude=vessel_row.get("latitude"),
        longitude=vessel_row.get("longitude"),
        bearing=float(heading) if isinstance(heading, (int, float)) else None,
        speed_mps=speed_mps,
        observed_at=_parse_iso(vessel_row.get("observed_at")),
        source_name=str(vessel_row.get("source_name") or "AISStream Live AIS"),
        freshness="observed" if vessel_row.get("truth_class") == "OBSERVED" else str(vessel_row.get("truth_class") or "unknown").lower(),
        truth_class=str(vessel_row.get("truth_class") or "OBSERVED"),
        destination=dest_clean,
        estimated_arrival=eta_dt,
        journey_status=str(attr.get("nav_status") or "unknown"),
        observed_track=observed_track,
        schedule_source_name="AIS Type 5 Static / Voyage Declaration",
        schedule_source_url=vessel_row.get("evidence_locator"),
        unknown_fields=unknowns,
        limitations=[
            "Maritime AIS broadcasts self-reported destination and ETA without verified port-of-origin or intermediate port call schedules; observed_track lists recorded AIS positions only."
        ],
    )


def resolve_transport_journey(
    mode: Literal["train", "bus", "ship"],
    identifier: str,
    *,
    repo=None,
    fetcher: Callable[[str], bytes] | None = None,
) -> TransportJourney | None:
    if mode in ("train", "bus"):
        from .storage import WorldRepository
        repo_inst = repo or WorldRepository()
        cache = repo_inst.transit_feed_cache()
        catalog = realtime_feed_catalog(cache)
        vehicle = next(
            (v for v in catalog["vehicles"] if v["mode"] == mode and (v["id"] == identifier or v["vehicle_id"] == identifier)),
            None,
        )
        if vehicle is None:
            return None
        if vehicle["feed_id"] == "fi-digitraffic":
            return resolve_fintraffic_train_journey(vehicle, fetcher=fetcher)
        if vehicle["feed_id"] in MY_STATIC_GTFS_URLS:
            return resolve_malaysia_gtfs_journey(vehicle, fetcher=fetcher)
        return None

    # Ship lookup
    from .storage import WorldRepository
    repo_inst = repo or WorldRepository()
    row = None
    track: list[dict[str, Any]] = []
    try:
        row = repo_inst.maritime_vessel(identifier)
        if row:
            track = repo_inst.maritime_vessel_track(str(row.get("entity_id") or identifier), limit=50)
    except Exception as exc:
        logger.warning("Could not query maritime vessel %s from DB: %s", identifier, exc)

    if row is None:
        # Check non-simulated fallback only if exact identifier matches when DB is unavailable
        for rec in load_sample_vessels():
            if rec.mmsi == identifier or (rec.imo and rec.imo == identifier):
                row = {
                    "entity_id": rec.mmsi,
                    "canonical_name": rec.name,
                    "truth_class": rec.truth_class,
                    "observed_at": rec.observed_at.isoformat(),
                    "latitude": rec.latitude,
                    "longitude": rec.longitude,
                    "evidence_locator": rec.source_locator,
                    "source_name": "WORLDOS Simulated Vessel Examples",
                    "attributes": {
                        "mmsi": rec.mmsi, "imo": rec.imo, "callsign": rec.callsign, "flag": rec.flag,
                        "ship_type": rec.ship_type, "sog_knots": rec.sog_knots, "cog_degrees": rec.cog_degrees,
                        "heading_degrees": rec.heading_degrees, "destination": rec.destination,
                        "eta": rec.eta, "nav_status": rec.nav_status,
                    },
                }
                break
    if row is None:
        return None
    return resolve_ship_journey(row, track)
