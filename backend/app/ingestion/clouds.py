"""Cached EUMETSAT WMS cloud index and PNG proxy so clients avoid browser CORS/WMS stalls."""
from __future__ import annotations

import gzip
import logging
import re
import threading
import time
import xml.etree.ElementTree as ET
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen

logger = logging.getLogger(__name__)

CLOUD_WMS_URL = "https://view.eumetsat.int/geoserver/wms"
CLOUD_CAPABILITIES_URL = "https://view.eumetsat.int/geoserver/mumi/worldcloudmap_ir108/wms?service=WMS&request=GetCapabilities"
CLOUD_LAYER_NAME = "mumi:worldcloudmap_ir108"
CLOUD_FRAMES_CACHE_SECONDS = 900.0
CLOUD_IMAGE_CACHE_SECONDS = 1200.0
CLOUD_MAX_XML_BYTES = 2_000_000
CLOUD_MAX_IMAGE_BYTES = 8_000_000

_STEP_RE = re.compile(r"^PT(\d+)(H|M)$", re.IGNORECASE)

_frames_lock = threading.Lock()
_cached_frame_isos: list[str] | None = None
_cached_frames_at: float = 0.0

_image_lock = threading.Lock()
_cached_images: dict[str, tuple[bytes, float]] = {}
_inflight_images: dict[str, threading.Event] = {}


def clear_cloud_cache() -> None:
    """Reset in-memory cloud metadata and PNG caches (used in tests)."""
    global _cached_frame_isos, _cached_frames_at
    with _frames_lock:
        _cached_frame_isos = None
        _cached_frames_at = 0.0
    with _image_lock:
        _cached_images.clear()
        _inflight_images.clear()


def _parse_iso_dt(raw: str) -> datetime | None:
    text = raw.strip()
    if not text:
        return None
    try:
        dt = datetime.fromisoformat(text.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=UTC)
        return dt.astimezone(UTC)
    except ValueError:
        return None


def _parse_capabilities_times(xml_bytes: bytes) -> list[str]:
    root = ET.fromstring(xml_bytes)
    target_layer = None
    for elem in root.iter():
        if not elem.tag.endswith("Layer"):
            continue
        for child in elem:
            if child.tag.endswith("Name") and (child.text or "").strip() in (CLOUD_LAYER_NAME, "worldcloudmap_ir108"):
                target_layer = elem
                break
        if target_layer is not None:
            break
    if target_layer is None:
        return []

    dim_elem = None
    for child in target_layer:
        if child.tag.endswith("Dimension") and child.attrib.get("name") == "time":
            dim_elem = child
            break
    if dim_elem is None:
        return []

    latest_dt = _parse_iso_dt(dim_elem.attrib.get("default", ""))
    if latest_dt is None:
        return []

    raw_text = (dim_elem.text or "").strip()
    parts = raw_text.split("/")
    start_dt = _parse_iso_dt(parts[0]) if parts else None
    step_delta = timedelta(0)
    if len(parts) >= 3:
        m = _STEP_RE.match(parts[2].strip())
        if m:
            val = int(m.group(1))
            if val > 0:
                step_delta = timedelta(hours=val) if m.group(2).upper() == "H" else timedelta(minutes=val)

    if step_delta.total_seconds() > 0:
        out: list[str] = []
        for idx in (2, 1, 0):
            cand = latest_dt - (idx * step_delta)
            if start_dt is None or cand >= start_dt:
                out.append(cand.strftime("%Y-%m-%dT%H:%M:%S.000Z"))
        if out:
            return out
    return [latest_dt.strftime("%Y-%m-%dT%H:%M:%S.000Z")]


def _format_frame_dict(utc_iso: str, now_dt: datetime) -> dict[str, Any]:
    dt = _parse_iso_dt(utc_iso) or now_dt
    age_mins = max(0, round((now_dt - dt).total_seconds() / 60.0))
    hrs, mins = divmod(age_mins, 60)
    age_label = f"{hrs}h {mins}m old" if hrs > 0 else f"{mins}m ago"
    canonical_iso = dt.strftime("%Y-%m-%dT%H:%M:%S.000Z")
    return {
        "rawTime": canonical_iso,
        "utcIso": canonical_iso,
        "displayUtc": canonical_iso[:16].replace("T", " ") + " UTC",
        "shortLabel": canonical_iso[11:16] + "Z",
        "ageMinutes": age_mins,
        "ageLabel": age_label,
        "isStale": age_mins >= 360,
    }


def get_cached_cloud_frames(timeout_sec: float = 35.0) -> list[dict[str, Any]]:
    """Return latest EUMETSAT IR cloud observation timestamps with 15-minute server caching."""
    global _cached_frame_isos, _cached_frames_at
    now_dt = datetime.now(UTC)
    now_mono = time.monotonic()

    with _frames_lock:
        if _cached_frame_isos and (now_mono - _cached_frames_at) < CLOUD_FRAMES_CACHE_SECONDS:
            return [_format_frame_dict(ts, now_dt) for ts in _cached_frame_isos]

        req = Request(
            CLOUD_CAPABILITIES_URL,
            headers={"Accept-Encoding": "gzip", "User-Agent": "WORLDOS-Weather/1.0"},
            method="GET",
        )
        try:
            with urlopen(req, timeout=timeout_sec) as resp:  # nosec B310: fixed HTTPS EUMETSAT WMS URL
                xml_bytes = resp.read(CLOUD_MAX_XML_BYTES + 1)
                if str(resp.headers.get("Content-Encoding") or "").lower() == "gzip" or xml_bytes[:2] == b"\x1f\x8b":
                    xml_bytes = gzip.decompress(xml_bytes)
            if len(xml_bytes) > CLOUD_MAX_XML_BYTES:
                raise ValueError("EUMETSAT GetCapabilities exceeded limit")
            parsed = _parse_capabilities_times(xml_bytes)
            if parsed:
                _cached_frame_isos = parsed
                _cached_frames_at = time.monotonic()
                return [_format_frame_dict(ts, now_dt) for ts in parsed]
        except (HTTPError, URLError, TimeoutError, OSError, ET.ParseError, ValueError) as exc:
            logger.warning("EUMETSAT cloud capabilities fetch failed: %s", exc)
            if _cached_frame_isos:
                return [_format_frame_dict(ts, now_dt) for ts in _cached_frame_isos]
            raise
    return []


def get_cached_cloud_image_png(utc_time_raw: str, timeout_sec: float = 45.0) -> bytes:
    """Return PNG bytes for a validated EUMETSAT WMS cloud frame, cached for 20 minutes."""
    dt = _parse_iso_dt(utc_time_raw)
    if dt is None:
        raise ValueError("Invalid ISO cloud frame timestamp")
    canonical_iso = dt.strftime("%Y-%m-%dT%H:%M:%S.000Z")

    now_mono = time.monotonic()
    wait_event: threading.Event | None = None
    with _image_lock:
        hit = _cached_images.get(canonical_iso)
        if hit and (now_mono - hit[1]) < CLOUD_IMAGE_CACHE_SECONDS:
            return hit[0]
        wait_event = _inflight_images.get(canonical_iso)
        if wait_event is None:
            wait_event = threading.Event()
            _inflight_images[canonical_iso] = wait_event
            leader = True
        else:
            leader = False

    if not leader:
        wait_event.wait(timeout=max(5.0, float(timeout_sec) + 2.0))
        with _image_lock:
            hit = _cached_images.get(canonical_iso)
            if hit:
                return hit[0]

    params = urlencode(
        {
            "service": "WMS",
            "version": "1.1.1",
            "request": "GetMap",
            "layers": CLOUD_LAYER_NAME,
            "styles": "",
            "srs": "EPSG:4326",
            "bbox": "-180,-90,180,90",
            "width": "512",
            "height": "256",
            "format": "image/png",
            "transparent": "true",
            "time": canonical_iso,
        }
    )
    img_url = f"{CLOUD_WMS_URL}?{params}"
    req = Request(img_url, headers={"User-Agent": "WORLDOS-Weather/1.0"}, method="GET")
    try:
        with urlopen(req, timeout=timeout_sec) as resp:  # nosec B310: fixed HTTPS EUMETSAT WMS URL
            raw = resp.read(CLOUD_MAX_IMAGE_BYTES + 1)
        if len(raw) > CLOUD_MAX_IMAGE_BYTES or not raw.startswith(b"\x89PNG"):
            raise ValueError("Invalid or oversized PNG from EUMETSAT WMS")

        with _image_lock:
            _cached_images[canonical_iso] = (raw, time.monotonic())
            while len(_cached_images) > 6:
                oldest = min(_cached_images, key=lambda k: _cached_images[k][1])
                _cached_images.pop(oldest, None)
        return raw
    finally:
        with _image_lock:
            ev = _inflight_images.pop(canonical_iso, None)
            if ev is not None:
                ev.set()


def warm_cloud_cache() -> dict[str, int]:
    """Pre-warm EUMETSAT cloud frame index and latest PNG (then older frames) for instant responses."""
    frames = get_cached_cloud_frames(timeout_sec=25.0)
    warmed = 0
    for f in reversed(frames):
        try:
            get_cached_cloud_image_png(f["utcIso"], timeout_sec=45.0)
            warmed += 1
        except Exception as exc:
            logger.warning("Failed to pre-warm EUMETSAT cloud PNG %s: %s", f.get("utcIso"), exc)
    return {"records_fetched": len(frames), "records_persisted": warmed}
