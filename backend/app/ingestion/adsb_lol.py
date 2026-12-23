"""ADSB.lol Open Data (ODbL 1.0) keyless live ADS-B aircraft fallback adapter."""
from __future__ import annotations

import gzip
import hashlib
import json
import logging
import math
import os
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen

from .aircraft_type_registry import _normalize_doc8643, _normalize_icao24
from .maritime import stable_id

logger = logging.getLogger(__name__)

ADSB_LOL_BASE_URL = "https://api.adsb.lol"
ADSB_LOL_LICENSE = "ODbL-1.0"
ADSB_LOL_CACHE_SECONDS = 900.0
ADSB_LOL_LOW_QUOTA_CACHE_SECONDS = 1800.0
ADSB_LOL_MAX_BYTES = 8_000_000

_REGIONAL_HUBS: tuple[tuple[str, float, float, int], ...] = (
    ("India", 20.5, 78.9, 250),
    ("Europe", 50.0, 8.5, 250),
    ("US-East", 39.0, -77.0, 250),
    ("SE-Asia", 1.35, 103.8, 250),
)

_lock = threading.Lock()
_refresh = threading.Lock()
_cached_rows: list[dict[str, Any]] | None = None
_cached_at_mono: float = 0.0
_cooldown_until_mono: float = 0.0
_remaining_quota: int | None = None
_hub_cursor: int = 0


def clear_adsb_lol_cache() -> None:
    """Reset in-memory ADSB.lol cache and quota/cooldown tracking (used in tests)."""
    global _cached_rows, _cached_at_mono, _cooldown_until_mono, _remaining_quota, _hub_cursor
    with _lock:
        _cached_rows = None
        _cached_at_mono = 0.0
        _cooldown_until_mono = 0.0
        _remaining_quota = None
        _hub_cursor = 0


def _alt_to_meters(value: Any) -> tuple[float | None, bool]:
    if value is None:
        return None, False
    if isinstance(value, str):
        if value.strip().lower() == "ground":
            return 0.0, True
        try:
            feet = float(value)
        except ValueError:
            return None, False
    else:
        try:
            feet = float(value)
        except (TypeError, ValueError):
            return None, False
    if not math.isfinite(feet):
        return None, False
    return round(feet * 0.3048, 1), feet <= 50.0


def _parse_adsb_lol_aircraft(
    item: dict[str, Any],
    endpoint_url: str,
    response_now: datetime,
    content_hash: str,
) -> dict[str, Any] | None:
    icao24 = _normalize_icao24(item.get("hex"))
    if not icao24:
        return None

    lat_raw = item.get("lat")
    lon_raw = item.get("lon")
    if lat_raw is None or lon_raw is None:
        return None
    try:
        lat = float(lat_raw)
        lon = float(lon_raw)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(lat) and math.isfinite(lon) and -90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
        return None

    baro_meters, alt_on_ground = _alt_to_meters(item.get("alt_baro"))
    geo_meters, _ = _alt_to_meters(item.get("alt_geom"))
    gs_knots = item.get("gs")
    velocity_ms: float | None = None
    if gs_knots is not None:
        try:
            gs_val = float(gs_knots)
            if math.isfinite(gs_val) and gs_val >= 0.0:
                velocity_ms = round(gs_val * 0.514444, 2)
        except (TypeError, ValueError):
            pass

    true_track: float | None = None
    if item.get("track") is not None:
        try:
            trk = float(item["track"])
            if math.isfinite(trk):
                true_track = trk % 360.0
        except (TypeError, ValueError):
            pass

    baro_rate_fpm = item.get("baro_rate")
    vertical_rate_ms: float | None = None
    if baro_rate_fpm is not None:
        try:
            fpm = float(baro_rate_fpm)
            if math.isfinite(fpm):
                vertical_rate_ms = round(fpm * 0.00508, 2)
        except (TypeError, ValueError):
            pass

    seen_pos = item.get("seen_pos")
    delay_sec = 0.0
    if seen_pos is not None:
        try:
            s_val = float(seen_pos)
            if math.isfinite(s_val) and 0.0 <= s_val <= 3600.0:
                delay_sec = s_val
        except (TypeError, ValueError):
            pass
    observed_dt = response_now - timedelta(seconds=delay_sec)
    observed_iso = observed_dt.isoformat()

    raw_flight = str(item.get("flight") or "").strip()
    callsign = raw_flight or None
    canonical_name = callsign or f"ICAO24:{icao24.upper()}"
    squawk = str(item.get("squawk") or "").strip() or None
    registration = str(item.get("r") or "").strip() or None
    doc8643 = _normalize_doc8643(item.get("t"))
    cat_hex = str(item.get("category") or "").strip().upper()
    category_int: int | None = None
    if len(cat_hex) == 2 and cat_hex[0] == "A" and cat_hex[1].isdigit():
        category_int = int(cat_hex[1]) + 1

    obs_id = str(stable_id("observation", "aircraft", icao24, observed_iso))
    entity_id = str(stable_id("entity", "aircraft", icao24))

    attributes: dict[str, Any] = {
        "icao24": icao24,
        "callsign": callsign,
        "squawk": squawk,
        "category": category_int,
        "velocity": velocity_ms,
        "on_ground": alt_on_ground,
        "true_track": true_track,
        "geo_altitude": geo_meters,
        "baro_altitude": baro_meters,
        "vertical_rate": vertical_rate_ms,
        "origin_country": "Unknown",
        "position_source": 0,
        "license": ADSB_LOL_LICENSE,
    }
    if doc8643:
        # Community ADS-B transponder/crowdsourced airframe type remains INFERRED until verified.
        attributes["icao_type_designator"] = doc8643
        attributes["icao_type_registration"] = registration
        attributes["icao_type_verified"] = False
        attributes["icao_type_truth_class"] = "INFERRED"
        attributes["icao_type_source"] = "ADSB.lol Open Data (ODbL-1.0)"
        attributes["icao_type_evidence_locator"] = endpoint_url
        attributes["icao_type_status"] = "COMMUNITY_UNVERIFIED"
        attributes["icao_type_conflict"] = False

    return {
        "id": obs_id,
        "observation_id": obs_id,
        "entity_id": entity_id,
        "canonical_name": canonical_name,
        "measure": "aircraft.state",
        "value": float(baro_meters or 0.0),
        "unit": "meters",
        "truth_class": "OBSERVED",
        "observed_at": observed_iso,
        "longitude": lon,
        "latitude": lat,
        "geometry": {"type": "Point", "coordinates": [lon, lat]},
        "evidence_locator": endpoint_url,
        "evidence_content_hash": content_hash,
        "source_slug": "adsb-lol",
        "source_name": "ADSB.lol Open Data (ODbL)",
        "confidence": 1.0,
        "attributes": attributes,
    }


def _fetch_endpoint(endpoint_path: str, timeout_sec: float) -> tuple[list[dict[str, Any]], int | None, int | None]:
    global _cooldown_until_mono
    url = f"{ADSB_LOL_BASE_URL}{endpoint_path}"
    req = Request(
        url,
        headers={
            "Accept": "application/json",
            "Accept-Encoding": "gzip",
            "User-Agent": "WORLDOS-Global-Intelligence-OS/0.1.0",
        },
        method="GET",
    )
    api_key = os.getenv("ADSB_LOL_API_KEY", "").strip()
    if api_key:
        req.add_unredirected_header("x-api-key", api_key)
    try:
        with urlopen(req, timeout=timeout_sec) as resp:  # nosec B310: fixed HTTPS provider URL
            raw = resp.read(ADSB_LOL_MAX_BYTES + 1)
            if str(resp.headers.get("Content-Encoding") or "").lower() == "gzip" or raw[:2] == b"\x1f\x8b":
                raw = gzip.decompress(raw)
            if len(raw) > ADSB_LOL_MAX_BYTES:
                return [], None, None
            rem_hdr = resp.headers.get("x-ratelimit-remaining")
            rst_hdr = resp.headers.get("x-ratelimit-reset")
            rem = int(rem_hdr) if rem_hdr and rem_hdr.isdigit() else None
            rst = int(rst_hdr) if rst_hdr and rst_hdr.isdigit() else None
            payload = json.loads(raw.decode("utf-8"))
    except HTTPError as exc:
        if exc.code == 429:
            retry_after = 900.0
            headers = exc.headers or {}
            delay = headers.get("Retry-After", "")
            reset = headers.get("x-ratelimit-reset", "")
            if str(delay).isdigit():
                retry_after = max(60.0, float(delay))
            elif str(reset).isdigit():
                seconds = float(reset)
                retry_after = max(60.0, seconds - time.time() if seconds > 1e9 else seconds)
            with _lock:
                _cooldown_until_mono = max(_cooldown_until_mono, time.monotonic() + retry_after)
            logger.warning("ADSB.lol rate-limited (HTTP 429); cooling down for %.0fs", retry_after)
        else:
            logger.warning("ADSB.lol %s returned HTTP %s", endpoint_path, exc.code)
        return [], None, None
    except (URLError, TimeoutError, OSError, json.JSONDecodeError) as exc:
        logger.warning("ADSB.lol %s failed: %s", endpoint_path, exc)
        return [], None, None

    ac_list = payload.get("ac") or []
    if not isinstance(ac_list, list):
        return [], rem, rst

    resp_ts = payload.get("now")
    try:
        response_now = datetime.fromtimestamp(float(resp_ts) / 1000.0, tz=UTC) if resp_ts else datetime.now(UTC)
    except (TypeError, ValueError, OSError):
        response_now = datetime.now(UTC)

    digest = hashlib.sha256(raw).hexdigest()
    rows: list[dict[str, Any]] = []
    for item in ac_list:
        if isinstance(item, dict):
            parsed = _parse_adsb_lol_aircraft(item, url, response_now, digest)
            if parsed is not None:
                rows.append(parsed)
    return rows, rem, rst


def fetch_adsb_lol_aircraft(timeout_sec: float = 6.0) -> list[dict[str, Any]]:
    with _refresh:
        return _refresh_aircraft(timeout_sec)


def _refresh_aircraft(timeout_sec: float) -> list[dict[str, Any]]:
    """Fetch rate-budgeted live aircraft from ADSB.lol (A320 + B738 + rotating regional hub)."""
    global _cached_rows, _cached_at_mono, _cooldown_until_mono, _remaining_quota, _hub_cursor

    now_mono = time.monotonic()
    with _lock:
        ttl = (
            ADSB_LOL_LOW_QUOTA_CACHE_SECONDS
            if (_remaining_quota is not None and _remaining_quota < 120)
            else ADSB_LOL_CACHE_SECONDS
        )
        if _cached_rows and (now_mono - _cached_at_mono) < ttl:
            return _cached_rows
        if now_mono < _cooldown_until_mono:
            return []
        # Throttle empty results and transport failures as well as successes.
        _cooldown_until_mono = now_mono + 180
        hub_name, hub_lat, hub_lon, hub_dist = _REGIONAL_HUBS[_hub_cursor % len(_REGIONAL_HUBS)]
        _hub_cursor += 1
        endpoints = [
            "/v2/type/A320",
            "/v2/type/B738",
            f"/v2/lat/{hub_lat:.1f}/lon/{hub_lon:.1f}/dist/{hub_dist}",
        ]
        # Under tight remaining daily quota, drop to 1 hub query only
        if _remaining_quota is not None and _remaining_quota < 60:
            endpoints = [f"/v2/lat/{hub_lat:.1f}/lon/{hub_lon:.1f}/dist/{hub_dist}"]

    per_req_timeout = max(6.0, min(10.0, float(timeout_sec)))
    deduped: dict[str, dict[str, Any]] = {}
    last_rem: int | None = None
    with ThreadPoolExecutor(max_workers=len(endpoints)) as pool:
        results = list(pool.map(lambda p: _fetch_endpoint(p, per_req_timeout), endpoints))
    for rows, rem, _rst in results:
        if rem is not None:
            last_rem = rem if last_rem is None else min(last_rem, rem)
        for row in rows:
            key = str(row.get("attributes", {}).get("icao24") or row.get("entity_id") or "")
            if key and key not in deduped:
                deduped[key] = row

    result = list(deduped.values())
    with _lock:
        if last_rem is not None:
            _remaining_quota = last_rem
        if result:
            _cached_rows = result
            _cached_at_mono = time.monotonic()
            logger.info(
                "Fetched %d live aircraft from ADSB.lol (%s + A320/B738; remaining quota=%s)",
                len(result),
                hub_name,
                last_rem,
            )
            return result
        return []
