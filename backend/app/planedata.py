"""Credited planedata.io fallback. Only for non-commercial WORLDOS deployments."""
from __future__ import annotations

import gzip
import hashlib
import io
import json
import logging
import re
import threading
import time
from datetime import UTC, datetime
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from .ingestion.aircraft_type_registry import _normalize_doc8643
from .ingestion.opensky import AircraftStateRecord, parse_state_vector

URL = "https://planedata.io/api/states/all"
MAX_BYTES = 12_000_000
_lock = threading.Lock()
_next_attempt = 0.0
logger = logging.getLogger(__name__)


def parse_snapshot(raw: bytes, now: datetime) -> tuple[list[tuple[AircraftStateRecord, str | None]], str]:
    data = json.loads(raw)
    credit = data.get("attribution")
    if not isinstance(credit, str) or not credit.strip():
        raise ValueError("Missing source credit")
    digest = hashlib.sha256(raw).hexdigest()
    unique: dict[str, tuple[AircraftStateRecord, str | None]] = {}
    for vector in data["states"]:
        if not isinstance(vector, list) or len(vector) < 17:
            continue
        if not re.fullmatch("[0-9a-fA-F]{6}", str(vector[0])):
            continue
        # Column 17 is registration here, not OpenSky's numeric emitter category.
        try:
            state = parse_state_vector(vector[:17], URL, digest)
        except (ValueError, OverflowError, TypeError, OSError):
            continue
        if not state or not state.time_position:
            continue
        if not -15 <= (now - state.time_position).total_seconds() <= 240:
            continue
        kind = str(vector[18] or "").upper() if len(vector) > 18 else ""
        if kind in {"TWR", "GND", "VEH", "SHIP"}:
            continue
        previous = unique.get(state.icao24)
        if not previous or previous[0].observation_time < state.observation_time:
            unique[state.icao24] = (state, _normalize_doc8643(kind))
    return sorted(unique.values(), key=lambda r: r[0].observation_time, reverse=True), credit


def fetch_planedata() -> tuple[list[tuple[AircraftStateRecord, str | None]], str]:
    global _next_attempt
    with _lock:
        if time.monotonic() < _next_attempt:
            return [], ""
        _next_attempt = time.monotonic() + 45
        try:
            req = Request(URL, headers={"Accept-Encoding": "gzip", "User-Agent": "WORLDOS/0.1 (aircraft map)"})
            with urlopen(req, timeout=10) as res:
                raw = res.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise ValueError("Oversized aircraft response")
            if raw.startswith(b"\x1f\x8b"):
                with gzip.GzipFile(fileobj=io.BytesIO(raw)) as stream:
                    raw = stream.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise ValueError("Oversized aircraft snapshot")
            return parse_snapshot(raw, datetime.now(UTC))
        except HTTPError as exc:
            if exc.code == 429:
                delay = (exc.headers or {}).get("Retry-After", "")
                _next_attempt = time.monotonic() + max(60, int(delay) if delay.isdecimal() else 300)
            logger.warning("planedata.io HTTP %s", exc.code)
        except (OSError, EOFError, ValueError, KeyError, TypeError, AttributeError) as exc:
            logger.warning("planedata.io snapshot unavailable: %s", exc)
        return [], ""
