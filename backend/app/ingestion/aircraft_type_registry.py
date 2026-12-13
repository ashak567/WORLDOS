"""Evidence-aware ICAO24 to ICAO Doc 8643 aircraft type metadata lookup.

Guarantees:
1. Community databases (Mictronics Mode-S, ODC-By) provide attributed INFERRED
   airframe context (`icao_type_verified=False`) and NEVER confer verified status alone.
2. Authoritative airworthiness/operator registries supplied via
   WORLDOS_AUTHORITATIVE_AIRCRAFT_TYPES_PATH can confer `icao_type_verified=True`
   only when unambiguous and conflict-free.
3. Simulated flights, invalid ground stations (TWR/GND/ZZZZ), and cross-source or
   emitter-category contradictions are never promoted as verified types.
"""

from __future__ import annotations

import csv
import functools
import json
import os
import re
import zipfile
from pathlib import Path
from typing import Any

_ICAO24_RE = re.compile(r"^[0-9a-f]{6}$")
_DOC8643_RE = re.compile(r"^[A-Z0-9]{2,4}$")

_NON_AIRCRAFT_CODES = frozenset(
    {
        "TWR",
        "GND",
        "VEH",
        "ZZZZ",
        "SHIP",
        "DRON",
        "BALL",
        "GLID",
        "GYRO",
        "ULAC",
        "UHEL",
        "PARA",
        "NONE",
        "XXXX",
        "TEST",
    }
)

# Rotorcraft / lighter-than-air / surface-vehicle / obstacle ADS-B emitter categories
_CONTRADICTORY_FIXED_WING_CATEGORIES = frozenset({8, 10, 11, 12, 16, 17, 18})

_DEFAULT_MICTRONICS_ZIP = Path(__file__).resolve().parents[1] / "data" / "mictronics_aircraft_db.zip"


def _normalize_icao24(value: Any) -> str | None:
    if not value:
        return None
    s = str(value).strip().lower()
    return s if _ICAO24_RE.match(s) else None


def _normalize_doc8643(value: Any) -> str | None:
    if not value:
        return None
    s = str(value).strip().upper()
    if s in _NON_AIRCRAFT_CODES:
        return None
    return s if _DOC8643_RE.match(s) else None


@functools.lru_cache(maxsize=4)
def _load_authoritative_table(path_str: str) -> dict[str, dict[str, Any]]:
    path = Path(path_str)
    if not path.is_file():
        return {}
    out: dict[str, dict[str, Any]] = {}
    if path.suffix.lower() == ".json":
        payload = json.loads(path.read_text(encoding="utf-8"))
        rows = payload.values() if isinstance(payload, dict) else payload
        for idx, rec in enumerate(rows):
            if not isinstance(rec, dict):
                continue
            icao24 = _normalize_icao24(rec.get("icao24"))
            code = _normalize_doc8643(rec.get("icao_type_designator") or rec.get("type_code"))
            src = str(rec.get("source") or "").strip()
            loc = str(rec.get("evidence_locator") or rec.get("locator") or "").strip()
            if icao24 and code and src and loc:
                out[icao24] = {
                    "code": code,
                    "model_name": str(rec.get("model_name") or "").strip() or None,
                    "registration": str(rec.get("registration") or "").strip() or None,
                    "source": src,
                    "locator": loc,
                }
    else:
        with path.open("r", encoding="utf-8", newline="") as fh:
            for row in csv.DictReader(fh):
                icao24 = _normalize_icao24(row.get("icao24"))
                code = _normalize_doc8643(row.get("icao_type_designator") or row.get("type_code"))
                src = str(row.get("source") or "").strip()
                loc = str(row.get("evidence_locator") or row.get("locator") or "").strip()
                if icao24 and code and src and loc:
                    out[icao24] = {
                        "code": code,
                        "model_name": str(row.get("model_name") or "").strip() or None,
                        "registration": str(row.get("registration") or "").strip() or None,
                        "source": src,
                        "locator": loc,
                    }
    return out


@functools.lru_cache(maxsize=2048)
def _load_mictronics_prefix(zip_path_str: str, prefix: str) -> dict[str, dict[str, Any]]:
    zpath = Path(zip_path_str)
    if not zpath.is_file():
        return {}
    entry_name = f"{prefix.upper()}.json"
    with zipfile.ZipFile(zpath, "r") as zf:
        try:
            raw = zf.read(entry_name)
        except KeyError:
            return {}
    data = json.loads(raw.decode("utf-8"))
    return {k.lower(): v for k, v in data.items() if isinstance(v, dict)}


def _lookup_mictronics(icao24: str, zip_path: Path | None = None) -> dict[str, Any] | None:
    resolved_zip = zip_path or (
        Path(os.environ["WORLDOS_MICTRONICS_DB_PATH"])
        if os.environ.get("WORLDOS_MICTRONICS_DB_PATH", "").strip()
        else _DEFAULT_MICTRONICS_ZIP
    )
    if not resolved_zip.is_file():
        return None
    # Mictronics splits shards by variable-length hex prefix (1..4 chars, look longest->shortest)
    for plen in (4, 3, 2, 1):
        shard = _load_mictronics_prefix(str(resolved_zip), icao24[:plen])
        if shard:
            rec = shard.get(icao24[plen:])
            if rec is not None:
                code = _normalize_doc8643(rec.get("t"))
                if not code:
                    return None
                reg = str(rec.get("r") or "").strip() or None
                desc = str(rec.get("desc") or "").strip() or None
                return {
                    "code": code,
                    "registration": None if reg in (None, "TWR", "GND") else reg,
                    "model_name": desc,
                    "source": "Mictronics Mode-S Community Database (ODC-By)",
                    "locator": "https://www.mictronics.de/aircraft-database/",
                }
    return None


def resolve_aircraft_type_metadata(
    *,
    icao24: str | None,
    truth_class: str = "OBSERVED",
    category: int | None = None,
    authoritative_path: Path | None = None,
    mictronics_zip: Path | None = None,
) -> dict[str, Any]:
    """Return attributed aircraft type metadata without conflating inference with verification."""
    if str(truth_class or "").upper() == "SIMULATED":
        return {
            "icao_type_designator": None,
            "icao_type_model_name": None,
            "icao_type_registration": None,
            "icao_type_verified": False,
            "icao_type_truth_class": "SIMULATED",
            "icao_type_status": "SIMULATED_FEED",
            "icao_type_conflict": False,
        }

    norm_hex = _normalize_icao24(icao24)
    if not norm_hex:
        return {
            "icao_type_designator": None,
            "icao_type_verified": False,
            "icao_type_status": "UNRESOLVED",
            "icao_type_conflict": False,
        }

    auth_env = str(authoritative_path) if authoritative_path else os.environ.get("WORLDOS_AUTHORITATIVE_AIRCRAFT_TYPES_PATH", "").strip()
    auth_rec = _load_authoritative_table(auth_env).get(norm_hex) if auth_env else None
    comm_rec = _lookup_mictronics(norm_hex, zip_path=mictronics_zip)

    if not auth_rec and not comm_rec:
        return {
            "icao_type_designator": None,
            "icao_type_verified": False,
            "icao_type_status": "UNKNOWN",
            "icao_type_conflict": False,
        }

    if auth_rec and comm_rec and auth_rec["code"] != comm_rec["code"]:
        return {
            "icao_type_designator": None,
            "icao_type_model_name": auth_rec.get("model_name") or comm_rec.get("model_name"),
            "icao_type_registration": auth_rec.get("registration") or comm_rec.get("registration"),
            "icao_type_verified": False,
            "icao_type_truth_class": "INFERRED",
            "icao_type_source": auth_rec["source"],
            "icao_type_evidence_locator": auth_rec["locator"],
            "icao_type_status": "CONFLICT",
            "icao_type_conflict": True,
            "icao_type_conflicting_sources": [
                f"{auth_rec['source']}: {auth_rec['code']}",
                f"{comm_rec['source']}: {comm_rec['code']}",
            ],
        }

    primary = auth_rec or comm_rec
    assert primary is not None
    code = primary["code"]

    # Cross-check obvious non-fixed-wing ADS-B category conflicts against jetliner/fixed-wing codes
    if category in _CONTRADICTORY_FIXED_WING_CATEGORIES and not code.startswith(("H", "S", "EC", "AS", "B06", "R")):
        return {
            "icao_type_designator": None,
            "icao_type_model_name": primary.get("model_name"),
            "icao_type_registration": primary.get("registration"),
            "icao_type_verified": False,
            "icao_type_truth_class": "INFERRED",
            "icao_type_source": primary["source"],
            "icao_type_evidence_locator": primary["locator"],
            "icao_type_status": "CATEGORY_CONFLICT",
            "icao_type_conflict": True,
            "icao_type_conflicting_sources": [
                f"{primary['source']}: {code}",
                f"ADS-B emitter category={category}",
            ],
        }

    if auth_rec is not None:
        return {
            "icao_type_designator": code,
            "icao_type_model_name": auth_rec.get("model_name") or (comm_rec or {}).get("model_name"),
            "icao_type_registration": auth_rec.get("registration") or (comm_rec or {}).get("registration"),
            "icao_type_verified": True,
            "icao_type_truth_class": "OBSERVED",
            "icao_type_source": auth_rec["source"],
            "icao_type_evidence_locator": auth_rec["locator"],
            "icao_type_status": "VERIFIED",
            "icao_type_conflict": False,
        }

    # Community-only inference: always unverified (`icao_type_verified=False`)
    return {
        "icao_type_designator": code,
        "icao_type_model_name": comm_rec.get("model_name"),
        "icao_type_registration": comm_rec.get("registration"),
        "icao_type_verified": False,
        "icao_type_truth_class": "INFERRED",
        "icao_type_source": comm_rec["source"],
        "icao_type_evidence_locator": comm_rec["locator"],
        "icao_type_status": "COMMUNITY_UNVERIFIED",
        "icao_type_conflict": False,
    }
