"""Authorized Indian transit operator status and credential-gated provider adapters."""
from __future__ import annotations

import json
import os
from datetime import UTC, datetime
from typing import Any, Literal
from urllib.request import Request, urlopen

from pydantic import BaseModel, Field

BMTC_IUDX_LIVE_RESOURCE_ID = "8a9c53c2-7291-454e-b173-2d9bfe893eb1"
BMTC_IUDX_STATIC_RESOURCES: dict[str, str] = {
    "agency": "79d5198b-f534-4b46-baad-318fb54fa44d",
    "calendar": "ca935a3d-1c90-4e00-9788-c80148fae185",
    "routes": "4dd18ca8-40ef-4560-a1f4-0a9483e7ece4",
    "trips": "bdcee88b-241e-4a4a-a03e-8bba08688028",
    "stops": "391fc82e-6bf3-409a-9ed7-36656a96e9c0",
}
IUDX_DEFAULT_RESOURCE_SERVER = "https://rs.cos.iudx.org.in"


class IndiaOperatorStatus(BaseModel):
    id: str
    operator: str
    scope: str
    mode: Literal["train", "bus"]
    access_status: Literal["configured", "authorization_required", "credentials_required", "agreement_required"]
    available: bool = False
    vehicle_count: int = 0
    position_type: Literal["gps", "station_events", "mixed"]
    provider_to_contact: str
    agreement_required: str
    expected_formats: list[str]
    expected_fields: list[str]
    required_env_vars: list[str]
    documentation_url: str
    resource_identifiers: dict[str, str] = Field(default_factory=dict)
    limitation_note: str


def _env_present(name: str) -> bool:
    return bool(os.getenv(name, "").strip())


def india_transit_status() -> dict[str, Any]:
    """Report strictly separated status for Indian Railways, BMTC, and Karnataka KSRTC."""
    ir_configured = _env_present("WORLDOS_INDIAN_RAILWAYS_API_URL") and _env_present("WORLDOS_INDIAN_RAILWAYS_API_KEY")
    bmtc_configured = _env_present("WORLDOS_IUDX_BMTC_TOKEN") or (
        _env_present("WORLDOS_IUDX_CLIENT_ID") and _env_present("WORLDOS_IUDX_CLIENT_SECRET")
    )
    ksrtc_configured = _env_present("WORLDOS_KSRTC_API_URL") and _env_present("WORLDOS_KSRTC_API_KEY")

    operators = [
        IndiaOperatorStatus(
            id="in-railways-cris-ntes",
            operator="Indian Railways (CRIS / NTES)",
            scope="National passenger & express rail network across India",
            mode="train",
            access_status="configured" if ir_configured else "authorization_required",
            available=False,
            vehicle_count=0,
            position_type="station_events",
            provider_to_contact="Centre for Railway Information Systems (CRIS) / IRCTC Rail Data Services (RDS)",
            agreement_required=(
                "Formal institutional/commercial data partnership and security compliance agreement with CRIS/IRCTC. "
                "data.gov.in hosts static historical CSVs only; real-time NTES running status requires authorized partner access."
            ),
            expected_formats=["Authorized REST JSON / Webhook (partner-provisioned)"],
            expected_fields=[
                "train_number", "train_name", "operator", "running_status", "current_station_code",
                "current_station_name", "origin_station", "destination_station", "intermediate_stations",
                "scheduled_arrival", "actual_arrival", "scheduled_departure", "actual_departure",
                "delay_minutes", "cancelled", "station_event_based_flag",
            ],
            required_env_vars=[
                "WORLDOS_INDIAN_RAILWAYS_API_URL",
                "WORLDOS_INDIAN_RAILWAYS_API_KEY",
                "WORLDOS_INDIAN_RAILWAYS_PARTNER_ID",
            ],
            documentation_url="https://cris.org.in/",
            resource_identifiers={"system": "NTES / Rail Data Services"},
            limitation_note=(
                "Unavailable without authorized CRIS/NTES credentials. Live running data reflects station timing events "
                "unless continuous locomotive telemetry is explicitly licensed; coordinates are never interpolated."
            ),
        ),
        IndiaOperatorStatus(
            id="in-bmtc-bengaluru",
            operator="BMTC (Bengaluru Metropolitan Transport Corporation)",
            scope="Bengaluru intracity bus network (strictly separate from Karnataka KSRTC)",
            mode="bus",
            access_status="configured" if bmtc_configured else "credentials_required",
            available=False,
            vehicle_count=0,
            position_type="gps",
            provider_to_contact="BMTC / Directorate of Urban Land Transport (DULT) via India Urban Data Exchange (IUDX)",
            agreement_required=(
                "Registered IUDX consumer client credentials + data provider ACL consent for resource policy SECURE "
                "via acl-apd.iudx.org.in."
            ),
            expected_formats=["IUDX NGSI-LD / GeoJSON Stream (HTTPS & AMQPS)", "GTFS Static tables via IUDX datasets"],
            expected_fields=[
                "vehicle.id", "vehicle.label", "trip.trip_id", "trip.route_id", "trip.start_time",
                "trip.schedule_relationship", "stop_id", "current_status",
                "position.latitude", "position.longitude", "position.bearing", "observationDateTime",
            ],
            required_env_vars=[
                "WORLDOS_IUDX_CLIENT_ID",
                "WORLDOS_IUDX_CLIENT_SECRET",
                "WORLDOS_IUDX_BMTC_TOKEN",
                "WORLDOS_IUDX_RESOURCE_SERVER_URL",
            ],
            documentation_url="https://catalogue.iudx.org.in/",
            resource_identifiers={
                "live_vehicle_positions": BMTC_IUDX_LIVE_RESOURCE_ID,
                **BMTC_IUDX_STATIC_RESOURCES,
                "resource_server": os.getenv("WORLDOS_IUDX_RESOURCE_SERVER_URL", IUDX_DEFAULT_RESOURCE_SERVER),
            },
            limitation_note=(
                "Official IUDX BMTC catalogue entries carry accessPolicy=SECURE. Unavailable until valid IUDX consumer "
                "credentials and provider ACL token are configured."
            ),
        ),
        IndiaOperatorStatus(
            id="in-ksrtc-karnataka",
            operator="Karnataka KSRTC (Karnataka State Road Transport Corporation)",
            scope="Intercity state buses, Bengaluru departures/arrivals & terminals (strictly separate from BMTC)",
            mode="bus",
            access_status="configured" if ksrtc_configured else "agreement_required",
            available=False,
            vehicle_count=0,
            position_type="mixed",
            provider_to_contact="Karnataka State Road Transport Corporation (KSRTC) — AWATAR / ITS Partner Desk",
            agreement_required=(
                "Direct API data-sharing agreement / MoU with Karnataka SRTC. Catalogue search on IUDX confirms 0 open "
                "public KSRTC feeds; protected consumer booking portals must not be scraped."
            ),
            expected_formats=["Authorized Partner REST JSON / GTFS / GTFS-RT"],
            expected_fields=[
                "service_id", "route_code", "origin_terminal", "destination_terminal", "via_stops",
                "scheduled_departure", "actual_departure", "scheduled_arrival", "estimated_arrival",
                "bus_type", "vehicle_registration", "latitude", "longitude", "observed_at",
            ],
            required_env_vars=["WORLDOS_KSRTC_API_URL", "WORLDOS_KSRTC_API_KEY"],
            documentation_url="https://ksrtc.karnataka.gov.in/",
            resource_identifiers={"operator_identity": "KSRTC (distinct from BMTC)"},
            limitation_note=(
                "Unavailable without an authorized Karnataka SRTC agreement. Identity is kept strictly isolated from BMTC."
            ),
        ),
    ]

    return {
        "country": "IN",
        "as_of": datetime.now(UTC).isoformat(),
        "live_authorized_feeds": sum(1 for op in operators if op.available),
        "operators": [op.model_dump(mode="json") for op in operators],
    }


def parse_iudx_bmtc_positions(payload: dict[str, Any], retrieved_at: datetime) -> list[dict[str, Any]]:
    """Normalize authorized IUDX BMTC vehicle-position items without fabricating missing fields."""
    results = payload.get("results") or []
    if not isinstance(results, list):
        return []
    normalized: list[dict[str, Any]] = []
    for item in results:
        if not isinstance(item, dict):
            continue
        pos = item.get("position") if isinstance(item.get("position"), dict) else {}
        trip = item.get("trip") if isinstance(item.get("trip"), dict) else {}
        veh = item.get("vehicle") if isinstance(item.get("vehicle"), dict) else {}
        lat = pos.get("latitude")
        lon = pos.get("longitude")
        if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
            coords = (item.get("location") or {}).get("coordinates") if isinstance(item.get("location"), dict) else None
            if isinstance(coords, list) and len(coords) >= 2:
                lon, lat = coords[0], coords[1]
        if not isinstance(lat, (int, float)) or not isinstance(lon, (int, float)):
            continue
        if not (-90 <= lat <= 90 and -180 <= lon <= 180):
            continue
        vehicle_id = str(veh.get("id") or veh.get("label") or "").strip()
        if not vehicle_id:
            continue
        observed_raw = item.get("observationDateTime")
        normalized.append({
            "id": f"in-bmtc-bengaluru:{vehicle_id}",
            "feed_id": "in-bmtc-bengaluru",
            "operator": "BMTC",
            "mode": "bus",
            "vehicle_id": vehicle_id,
            "vehicle_label": veh.get("label"),
            "route_id": trip.get("route_id"),
            "trip_id": trip.get("trip_id"),
            "stop_id": item.get("stop_id"),
            "current_status": item.get("current_status"),
            "latitude": float(lat),
            "longitude": float(lon),
            "bearing": pos.get("bearing"),
            "observed_at": observed_raw or retrieved_at.isoformat(),
            "timestamp_basis": "vehicle" if observed_raw else "unknown",
            "retrieved_at": retrieved_at.isoformat(),
            "source_name": "BMTC via IUDX",
            "truth_class": "OBSERVED",
        })
    return normalized


def parse_indian_railways_partner_payload(payload: dict[str, Any], retrieved_at: datetime) -> dict[str, Any] | None:
    """Normalize an authorized Indian Railways partner payload, keeping station events distinct from GPS."""
    train_no = str(payload.get("train_number") or "").strip()
    if not train_no:
        return None
    position_basis = "gps" if payload.get("has_continuous_gps") else "station_event_reported"
    stops = []
    for idx, st in enumerate(payload.get("intermediate_stations") or [], start=1):
        if not isinstance(st, dict) or not st.get("station_name"):
            continue
        stops.append({
            "sequence": idx,
            "stop_id": st.get("station_code"),
            "stop_name": st.get("station_name"),
            "state_or_region": st.get("state"),
            "country": "IN",
            "scheduled_arrival": st.get("scheduled_arrival"),
            "actual_arrival": st.get("actual_arrival"),
            "scheduled_departure": st.get("scheduled_departure"),
            "actual_departure": st.get("actual_departure"),
            "delay_minutes": st.get("delay_minutes"),
            "cancelled": bool(st.get("cancelled", False)),
        })
    return {
        "id": f"in-railways-cris-ntes:{train_no}",
        "operator": "Indian Railways (CRIS / NTES)",
        "mode": "train",
        "service_number": train_no,
        "train_name": payload.get("train_name"),
        "running_status": payload.get("running_status") or "unknown",
        "position_basis": position_basis,
        "current_station": payload.get("current_station_name") or payload.get("current_station_code"),
        "origin": payload.get("origin_station"),
        "destination": payload.get("destination_station"),
        "stops": stops,
        "retrieved_at": retrieved_at.isoformat(),
        "truth_class": "OBSERVED",
        "limitations": [
            "Station-based running update (no synthetic coordinate interpolation between stations)."
            if position_basis != "gps"
            else "Partner-supplied GPS telemetry."
        ],
    }


def fetch_iudx_bmtc_live(timeout: float = 12.0) -> list[dict[str, Any]]:
    """Query BMTC live positions via authorized IUDX Resource Server only when credentials are configured."""
    token = os.getenv("WORLDOS_IUDX_BMTC_TOKEN", "").strip()
    if not token:
        return []
    server = os.getenv("WORLDOS_IUDX_RESOURCE_SERVER_URL", IUDX_DEFAULT_RESOURCE_SERVER).rstrip("/")
    url = f"{server}/ngsi-ld/v1/entities?type=TransitManagement&id={BMTC_IUDX_LIVE_RESOURCE_ID}"
    req = Request(url, headers={"token": token, "Accept": "application/json", "User-Agent": "WORLDOS/0.1"})
    with urlopen(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    return parse_iudx_bmtc_positions(data, datetime.now(UTC))
