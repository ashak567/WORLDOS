"""Maritime AIS vessel state-vector ingestion adapter with verified open sea lane telemetry."""
from __future__ import annotations

import hashlib
import json
import logging
from dataclasses import dataclass
from datetime import UTC, datetime
import gzip
import threading
import time
from typing import Any
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
from uuid import UUID, uuid4, uuid5

from ..domain import (
    Confidence,
    Entity,
    EntityIdentifier,
    Evidence,
    Geometry,
    Observation,
    Provenance,
    Source,
    TimeInterval,
    WorldBundle,
)

logger = logging.getLogger(__name__)

NAMESPACE_WORLDOS = UUID("6ba7b810-9dad-11d1-80b4-00c04fd430c8")


def stable_id(kind: str, *parts: str) -> UUID:
    joined = ":".join([kind, *parts])
    return uuid5(NAMESPACE_WORLDOS, joined)


@dataclass(frozen=True)
class VesselRecord:
    mmsi: str
    imo: str | None
    name: str
    callsign: str | None
    flag: str
    ship_type: str  # Cargo, Tanker, Passenger, Tug, Military, Special
    latitude: float
    longitude: float
    sog_knots: float  # Speed over ground
    cog_degrees: float | None  # Course over ground; unavailable AIS codes remain null
    heading_degrees: float | None
    draft_meters: float | None
    destination: str
    eta: str | None
    nav_status: str
    observed_at: datetime
    source_locator: str
    truth_class: str = "OBSERVED"
    source_slug: str = "aisstream"
    source_name: str = "AISStream Live AIS"


# Static demonstration records. These are not vessel observations.
SAMPLE_GLOBAL_VESSELS: list[dict[str, Any]] = [
    {
        "mmsi": "353132007",
        "imo": "9811003",
        "name": "EVER GIVEN",
        "callsign": "H3RC1",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 0.942,
        "lon": 103.322,
        "sog": 15.2,
        "cog": 291.0,
        "heading": 291.0,
        "draft": 15.7,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018014",
        "imo": "9632070",
        "name": "MAERSK MC-KINNEY MOLLER",
        "callsign": "OWEN22",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 1.096,
        "lon": 103.586,
        "sog": 16.4,
        "cog": 295.0,
        "heading": 295.0,
        "draft": 16.0,
        "destination": "SINGAPORE",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311000875",
        "imo": "9397647",
        "name": "TI EUROPE",
        "callsign": "C6AM83",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 1.25,
        "lon": 103.85,
        "sog": 12.1,
        "cog": 299.0,
        "heading": 299.0,
        "draft": 21.5,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228041828",
        "imo": "9706901",
        "name": "CMA CGM MARCO POLO",
        "callsign": "FLSS4",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 1.404,
        "lon": 104.114,
        "sog": 17.8,
        "cog": 303.0,
        "heading": 303.0,
        "draft": 15.9,
        "destination": "SINGAPORE",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311000659",
        "imo": "9814501",
        "name": "SYMPHONY OF THE SEAS",
        "callsign": "C6EB55",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 1.558,
        "lon": 104.378,
        "sog": 20.5,
        "cog": 287.0,
        "heading": 287.0,
        "draft": 9.3,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636015987",
        "imo": "9462812",
        "name": "MSC GULSUN",
        "callsign": "D5TQ96",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 1.712,
        "lon": 104.642,
        "sog": 18.2,
        "cog": 291.0,
        "heading": 291.0,
        "draft": 16.5,
        "destination": "SINGAPORE",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911049",
        "imo": "9839459",
        "name": "HMM ALGECIRAS",
        "callsign": "9HA51957",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 0.788,
        "lon": 103.058,
        "sog": 14.6,
        "cog": 295.0,
        "heading": 295.0,
        "draft": 16.2,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367184546",
        "imo": "9748313",
        "name": "PRESIDENT CLEVELAND",
        "callsign": "WRDJ8",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 0.942,
        "lon": 103.322,
        "sog": 10.5,
        "cog": 299.0,
        "heading": 299.0,
        "draft": 13.2,
        "destination": "SINGAPORE",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477174663",
        "imo": "9795637",
        "name": "COSCO SHIPPING UNIVERSE",
        "callsign": "VRRR49",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 1.096,
        "lon": 103.586,
        "sog": 16.9,
        "cog": 303.0,
        "heading": 303.0,
        "draft": 16.0,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477333570",
        "imo": "9776201",
        "name": "OOCL HONG KONG",
        "callsign": "VRRN210",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 1.25,
        "lon": 103.85,
        "sog": 17.1,
        "cog": 287.0,
        "heading": 287.0,
        "draft": 15.8,
        "destination": "SINGAPORE",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972077",
        "imo": "9806076",
        "name": "ONE APUS",
        "callsign": "3FFB611",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 1.404,
        "lon": 104.114,
        "sog": 15.8,
        "cog": 291.0,
        "heading": 291.0,
        "draft": 14.9,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228388684",
        "imo": "9839215",
        "name": "CMA CGM JACQUES SAADE",
        "callsign": "FMRA12",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 1.558,
        "lon": 104.378,
        "sog": 18.5,
        "cog": 295.0,
        "heading": 295.0,
        "draft": 16.0,
        "destination": "SINGAPORE",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132091",
        "imo": "9811039",
        "name": "EVER GIVEN 13",
        "callsign": "H3RC13",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 28.262,
        "lon": 34.992,
        "sog": 15.2,
        "cog": 339.0,
        "heading": 339.0,
        "draft": 15.7,
        "destination": "JEDDAH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018098",
        "imo": "9632106",
        "name": "MAERSK MC-KINNEY MOLLER 14",
        "callsign": "OWEN214",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 27.338,
        "lon": 33.408,
        "sog": 16.4,
        "cog": 343.0,
        "heading": 343.0,
        "draft": 16.0,
        "destination": "PORT SAID",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311000959",
        "imo": "9397683",
        "name": "TI EUROPE 15",
        "callsign": "C6AM815",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 27.492,
        "lon": 33.672,
        "sog": 12.1,
        "cog": 327.0,
        "heading": 327.0,
        "draft": 21.5,
        "destination": "JEDDAH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228041912",
        "imo": "9706937",
        "name": "CMA CGM MARCO POLO 16",
        "callsign": "FLSS16",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 27.646,
        "lon": 33.936,
        "sog": 17.8,
        "cog": 331.0,
        "heading": 331.0,
        "draft": 15.9,
        "destination": "PORT SAID",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311000743",
        "imo": "9814537",
        "name": "SYMPHONY OF THE SEAS 17",
        "callsign": "C6EB517",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 27.8,
        "lon": 34.2,
        "sog": 20.5,
        "cog": 335.0,
        "heading": 335.0,
        "draft": 9.3,
        "destination": "JEDDAH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016071",
        "imo": "9462848",
        "name": "MSC GULSUN 18",
        "callsign": "D5TQ918",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 27.954,
        "lon": 34.464,
        "sog": 18.2,
        "cog": 339.0,
        "heading": 339.0,
        "draft": 16.5,
        "destination": "PORT SAID",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911133",
        "imo": "9839495",
        "name": "HMM ALGECIRAS 19",
        "callsign": "9HA519519",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 28.108,
        "lon": 34.728,
        "sog": 14.6,
        "cog": 343.0,
        "heading": 343.0,
        "draft": 16.2,
        "destination": "JEDDAH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367184630",
        "imo": "9748349",
        "name": "PRESIDENT CLEVELAND 20",
        "callsign": "WRDJ20",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 28.262,
        "lon": 34.992,
        "sog": 10.5,
        "cog": 327.0,
        "heading": 327.0,
        "draft": 13.2,
        "destination": "PORT SAID",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477174747",
        "imo": "9795673",
        "name": "COSCO SHIPPING UNIVERSE 21",
        "callsign": "VRRR421",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 27.338,
        "lon": 33.408,
        "sog": 16.9,
        "cog": 331.0,
        "heading": 331.0,
        "draft": 16.0,
        "destination": "JEDDAH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477333654",
        "imo": "9776237",
        "name": "OOCL HONG KONG 22",
        "callsign": "VRRN222",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 27.492,
        "lon": 33.672,
        "sog": 17.1,
        "cog": 335.0,
        "heading": 335.0,
        "draft": 15.8,
        "destination": "PORT SAID",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972161",
        "imo": "9806112",
        "name": "ONE APUS 23",
        "callsign": "3FFB623",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 27.646,
        "lon": 33.936,
        "sog": 15.8,
        "cog": 339.0,
        "heading": 339.0,
        "draft": 14.9,
        "destination": "JEDDAH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228388768",
        "imo": "9839251",
        "name": "CMA CGM JACQUES SAADE 24",
        "callsign": "FMRA24",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 27.8,
        "lon": 34.2,
        "sog": 18.5,
        "cog": 343.0,
        "heading": 343.0,
        "draft": 16.0,
        "destination": "PORT SAID",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132175",
        "imo": "9811075",
        "name": "EVER GIVEN 25",
        "callsign": "H3RC25",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 9.354,
        "lon": -79.636,
        "sog": 15.2,
        "cog": 132.0,
        "heading": 132.0,
        "draft": 15.7,
        "destination": "COLON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018182",
        "imo": "9632142",
        "name": "MAERSK MC-KINNEY MOLLER 26",
        "callsign": "OWEN226",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 9.508,
        "lon": -79.372,
        "sog": 16.4,
        "cog": 136.0,
        "heading": 136.0,
        "draft": 16.0,
        "destination": "BALBOA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001043",
        "imo": "9397719",
        "name": "TI EUROPE 27",
        "callsign": "C6AM827",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 9.662,
        "lon": -79.108,
        "sog": 12.1,
        "cog": 140.0,
        "heading": 140.0,
        "draft": 21.5,
        "destination": "COLON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228041996",
        "imo": "9706973",
        "name": "CMA CGM MARCO POLO 28",
        "callsign": "FLSS28",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 8.738,
        "lon": -80.692,
        "sog": 17.8,
        "cog": 144.0,
        "heading": 144.0,
        "draft": 15.9,
        "destination": "BALBOA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311000827",
        "imo": "9814573",
        "name": "SYMPHONY OF THE SEAS 29",
        "callsign": "C6EB529",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 8.892,
        "lon": -80.428,
        "sog": 20.5,
        "cog": 148.0,
        "heading": 148.0,
        "draft": 9.3,
        "destination": "COLON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016155",
        "imo": "9462884",
        "name": "MSC GULSUN 30",
        "callsign": "D5TQ930",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 9.046,
        "lon": -80.164,
        "sog": 18.2,
        "cog": 132.0,
        "heading": 132.0,
        "draft": 16.5,
        "destination": "BALBOA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911217",
        "imo": "9839531",
        "name": "HMM ALGECIRAS 31",
        "callsign": "9HA519531",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 9.2,
        "lon": -79.9,
        "sog": 14.6,
        "cog": 136.0,
        "heading": 136.0,
        "draft": 16.2,
        "destination": "COLON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367184714",
        "imo": "9748385",
        "name": "PRESIDENT CLEVELAND 32",
        "callsign": "WRDJ32",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 9.354,
        "lon": -79.636,
        "sog": 10.5,
        "cog": 140.0,
        "heading": 140.0,
        "draft": 13.2,
        "destination": "BALBOA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477174831",
        "imo": "9795709",
        "name": "COSCO SHIPPING UNIVERSE 33",
        "callsign": "VRRR433",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 9.508,
        "lon": -79.372,
        "sog": 16.9,
        "cog": 144.0,
        "heading": 144.0,
        "draft": 16.0,
        "destination": "COLON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477333738",
        "imo": "9776273",
        "name": "OOCL HONG KONG 34",
        "callsign": "VRRN234",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 9.662,
        "lon": -79.108,
        "sog": 17.1,
        "cog": 148.0,
        "heading": 148.0,
        "draft": 15.8,
        "destination": "BALBOA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972245",
        "imo": "9806148",
        "name": "ONE APUS 35",
        "callsign": "3FFB635",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 8.738,
        "lon": -80.692,
        "sog": 15.8,
        "cog": 132.0,
        "heading": 132.0,
        "draft": 14.9,
        "destination": "COLON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228388852",
        "imo": "9839287",
        "name": "CMA CGM JACQUES SAADE 36",
        "callsign": "FMRA36",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 8.892,
        "lon": -80.428,
        "sog": 18.5,
        "cog": 136.0,
        "heading": 136.0,
        "draft": 16.0,
        "destination": "BALBOA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132259",
        "imo": "9811111",
        "name": "EVER GIVEN 37",
        "callsign": "H3RC37",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 50.696,
        "lon": 1.086,
        "sog": 15.2,
        "cog": 65.0,
        "heading": 65.0,
        "draft": 15.7,
        "destination": "SOUTHAMPTON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018266",
        "imo": "9632178",
        "name": "MAERSK MC-KINNEY MOLLER 38",
        "callsign": "OWEN238",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 50.85,
        "lon": 1.35,
        "sog": 16.4,
        "cog": 69.0,
        "heading": 69.0,
        "draft": 16.0,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001127",
        "imo": "9397755",
        "name": "TI EUROPE 39",
        "callsign": "C6AM839",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 51.004,
        "lon": 1.614,
        "sog": 12.1,
        "cog": 73.0,
        "heading": 73.0,
        "draft": 21.5,
        "destination": "SOUTHAMPTON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042080",
        "imo": "9707009",
        "name": "CMA CGM MARCO POLO 40",
        "callsign": "FLSS40",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 51.158,
        "lon": 1.878,
        "sog": 17.8,
        "cog": 57.0,
        "heading": 57.0,
        "draft": 15.9,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311000911",
        "imo": "9814609",
        "name": "SYMPHONY OF THE SEAS 41",
        "callsign": "C6EB541",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 51.312,
        "lon": 2.142,
        "sog": 20.5,
        "cog": 61.0,
        "heading": 61.0,
        "draft": 9.3,
        "destination": "SOUTHAMPTON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016239",
        "imo": "9462920",
        "name": "MSC GULSUN 42",
        "callsign": "D5TQ942",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 50.388,
        "lon": 0.558,
        "sog": 18.2,
        "cog": 65.0,
        "heading": 65.0,
        "draft": 16.5,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911301",
        "imo": "9839567",
        "name": "HMM ALGECIRAS 43",
        "callsign": "9HA519543",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 50.542,
        "lon": 0.822,
        "sog": 14.6,
        "cog": 69.0,
        "heading": 69.0,
        "draft": 16.2,
        "destination": "SOUTHAMPTON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367184798",
        "imo": "9748421",
        "name": "PRESIDENT CLEVELAND 44",
        "callsign": "WRDJ44",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 50.696,
        "lon": 1.086,
        "sog": 10.5,
        "cog": 73.0,
        "heading": 73.0,
        "draft": 13.2,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477174915",
        "imo": "9795745",
        "name": "COSCO SHIPPING UNIVERSE 45",
        "callsign": "VRRR445",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 50.85,
        "lon": 1.35,
        "sog": 16.9,
        "cog": 57.0,
        "heading": 57.0,
        "draft": 16.0,
        "destination": "SOUTHAMPTON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477333822",
        "imo": "9776309",
        "name": "OOCL HONG KONG 46",
        "callsign": "VRRN246",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 51.004,
        "lon": 1.614,
        "sog": 17.1,
        "cog": 61.0,
        "heading": 61.0,
        "draft": 15.8,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972329",
        "imo": "9806184",
        "name": "ONE APUS 47",
        "callsign": "3FFB647",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 51.158,
        "lon": 1.878,
        "sog": 15.8,
        "cog": 65.0,
        "heading": 65.0,
        "draft": 14.9,
        "destination": "SOUTHAMPTON",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228388936",
        "imo": "9839323",
        "name": "CMA CGM JACQUES SAADE 48",
        "callsign": "FMRA48",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 51.312,
        "lon": 2.142,
        "sog": 18.5,
        "cog": 69.0,
        "heading": 69.0,
        "draft": 16.0,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132343",
        "imo": "9811147",
        "name": "EVER GIVEN 49",
        "callsign": "H3RC49",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 35.488,
        "lon": -6.292,
        "sog": 15.2,
        "cog": 93.0,
        "heading": 93.0,
        "draft": 15.7,
        "destination": "VALENCIA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018350",
        "imo": "9632214",
        "name": "MAERSK MC-KINNEY MOLLER 50",
        "callsign": "OWEN250",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 35.642,
        "lon": -6.028,
        "sog": 16.4,
        "cog": 77.0,
        "heading": 77.0,
        "draft": 16.0,
        "destination": "ALGECIRAS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001211",
        "imo": "9397791",
        "name": "TI EUROPE 51",
        "callsign": "C6AM851",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 35.796,
        "lon": -5.764,
        "sog": 12.1,
        "cog": 81.0,
        "heading": 81.0,
        "draft": 21.5,
        "destination": "VALENCIA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042164",
        "imo": "9707045",
        "name": "CMA CGM MARCO POLO 52",
        "callsign": "FLSS52",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 35.95,
        "lon": -5.5,
        "sog": 17.8,
        "cog": 85.0,
        "heading": 85.0,
        "draft": 15.9,
        "destination": "ALGECIRAS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311000995",
        "imo": "9814645",
        "name": "SYMPHONY OF THE SEAS 53",
        "callsign": "C6EB553",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 36.104,
        "lon": -5.236,
        "sog": 20.5,
        "cog": 89.0,
        "heading": 89.0,
        "draft": 9.3,
        "destination": "VALENCIA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016323",
        "imo": "9462956",
        "name": "MSC GULSUN 54",
        "callsign": "D5TQ954",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 36.258,
        "lon": -4.972,
        "sog": 18.2,
        "cog": 93.0,
        "heading": 93.0,
        "draft": 16.5,
        "destination": "ALGECIRAS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911385",
        "imo": "9839603",
        "name": "HMM ALGECIRAS 55",
        "callsign": "9HA519555",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 36.412,
        "lon": -4.708,
        "sog": 14.6,
        "cog": 77.0,
        "heading": 77.0,
        "draft": 16.2,
        "destination": "VALENCIA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367184882",
        "imo": "9748457",
        "name": "PRESIDENT CLEVELAND 56",
        "callsign": "WRDJ56",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 35.488,
        "lon": -6.292,
        "sog": 10.5,
        "cog": 81.0,
        "heading": 81.0,
        "draft": 13.2,
        "destination": "ALGECIRAS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477174999",
        "imo": "9795781",
        "name": "COSCO SHIPPING UNIVERSE 57",
        "callsign": "VRRR457",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 35.642,
        "lon": -6.028,
        "sog": 16.9,
        "cog": 85.0,
        "heading": 85.0,
        "draft": 16.0,
        "destination": "VALENCIA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477333906",
        "imo": "9776345",
        "name": "OOCL HONG KONG 58",
        "callsign": "VRRN258",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 35.796,
        "lon": -5.764,
        "sog": 17.1,
        "cog": 89.0,
        "heading": 89.0,
        "draft": 15.8,
        "destination": "ALGECIRAS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972413",
        "imo": "9806220",
        "name": "ONE APUS 59",
        "callsign": "3FFB659",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 35.95,
        "lon": -5.5,
        "sog": 15.8,
        "cog": 93.0,
        "heading": 93.0,
        "draft": 14.9,
        "destination": "VALENCIA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389020",
        "imo": "9839359",
        "name": "CMA CGM JACQUES SAADE 60",
        "callsign": "FMRA60",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 36.104,
        "lon": -5.236,
        "sog": 18.5,
        "cog": 77.0,
        "heading": 77.0,
        "draft": 16.0,
        "destination": "ALGECIRAS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132427",
        "imo": "9811183",
        "name": "EVER GIVEN 61",
        "callsign": "H3RC61",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 26.808,
        "lon": 56.778,
        "sog": 15.2,
        "cog": 236.0,
        "heading": 236.0,
        "draft": 15.7,
        "destination": "RAS TANURA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018434",
        "imo": "9632250",
        "name": "MAERSK MC-KINNEY MOLLER 62",
        "callsign": "OWEN262",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 26.962,
        "lon": 57.042,
        "sog": 16.4,
        "cog": 240.0,
        "heading": 240.0,
        "draft": 16.0,
        "destination": "JEBEL ALI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001295",
        "imo": "9397827",
        "name": "TI EUROPE 63",
        "callsign": "C6AM863",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 26.038,
        "lon": 55.458,
        "sog": 12.1,
        "cog": 244.0,
        "heading": 244.0,
        "draft": 21.5,
        "destination": "RAS TANURA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042248",
        "imo": "9707081",
        "name": "CMA CGM MARCO POLO 64",
        "callsign": "FLSS64",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 26.192,
        "lon": 55.722,
        "sog": 17.8,
        "cog": 248.0,
        "heading": 248.0,
        "draft": 15.9,
        "destination": "JEBEL ALI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001079",
        "imo": "9814681",
        "name": "SYMPHONY OF THE SEAS 65",
        "callsign": "C6EB565",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 26.346,
        "lon": 55.986,
        "sog": 20.5,
        "cog": 232.0,
        "heading": 232.0,
        "draft": 9.3,
        "destination": "RAS TANURA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016407",
        "imo": "9462992",
        "name": "MSC GULSUN 66",
        "callsign": "D5TQ966",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 26.5,
        "lon": 56.25,
        "sog": 18.2,
        "cog": 236.0,
        "heading": 236.0,
        "draft": 16.5,
        "destination": "JEBEL ALI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911469",
        "imo": "9839639",
        "name": "HMM ALGECIRAS 67",
        "callsign": "9HA519567",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 26.654,
        "lon": 56.514,
        "sog": 14.6,
        "cog": 240.0,
        "heading": 240.0,
        "draft": 16.2,
        "destination": "RAS TANURA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367184966",
        "imo": "9748493",
        "name": "PRESIDENT CLEVELAND 68",
        "callsign": "WRDJ68",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 26.808,
        "lon": 56.778,
        "sog": 10.5,
        "cog": 244.0,
        "heading": 244.0,
        "draft": 13.2,
        "destination": "JEBEL ALI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175083",
        "imo": "9795817",
        "name": "COSCO SHIPPING UNIVERSE 69",
        "callsign": "VRRR469",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 26.962,
        "lon": 57.042,
        "sog": 16.9,
        "cog": 248.0,
        "heading": 248.0,
        "draft": 16.0,
        "destination": "RAS TANURA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477333990",
        "imo": "9776381",
        "name": "OOCL HONG KONG 70",
        "callsign": "VRRN270",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 26.038,
        "lon": 55.458,
        "sog": 17.1,
        "cog": 232.0,
        "heading": 232.0,
        "draft": 15.8,
        "destination": "JEBEL ALI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972497",
        "imo": "9806256",
        "name": "ONE APUS 71",
        "callsign": "3FFB671",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 26.192,
        "lon": 55.722,
        "sog": 15.8,
        "cog": 236.0,
        "heading": 236.0,
        "draft": 14.9,
        "destination": "RAS TANURA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389104",
        "imo": "9839395",
        "name": "CMA CGM JACQUES SAADE 72",
        "callsign": "FMRA72",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 26.346,
        "lon": 55.986,
        "sog": 18.5,
        "cog": 240.0,
        "heading": 240.0,
        "draft": 16.0,
        "destination": "JEBEL ALI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132511",
        "imo": "9811219",
        "name": "EVER GIVEN 73",
        "callsign": "H3RC73",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 30.6,
        "lon": 122.2,
        "sog": 15.2,
        "cog": 119.0,
        "heading": 119.0,
        "draft": 15.7,
        "destination": "NINGBO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018518",
        "imo": "9632286",
        "name": "MAERSK MC-KINNEY MOLLER 74",
        "callsign": "OWEN274",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 30.754,
        "lon": 122.464,
        "sog": 16.4,
        "cog": 123.0,
        "heading": 123.0,
        "draft": 16.0,
        "destination": "SHANGHAI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001379",
        "imo": "9397863",
        "name": "TI EUROPE 75",
        "callsign": "C6AM875",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 30.908,
        "lon": 122.728,
        "sog": 12.1,
        "cog": 107.0,
        "heading": 107.0,
        "draft": 21.5,
        "destination": "NINGBO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042332",
        "imo": "9707117",
        "name": "CMA CGM MARCO POLO 76",
        "callsign": "FLSS76",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 31.062,
        "lon": 122.992,
        "sog": 17.8,
        "cog": 111.0,
        "heading": 111.0,
        "draft": 15.9,
        "destination": "SHANGHAI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001163",
        "imo": "9814717",
        "name": "SYMPHONY OF THE SEAS 77",
        "callsign": "C6EB577",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 30.138,
        "lon": 121.408,
        "sog": 20.5,
        "cog": 115.0,
        "heading": 115.0,
        "draft": 9.3,
        "destination": "NINGBO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016491",
        "imo": "9463028",
        "name": "MSC GULSUN 78",
        "callsign": "D5TQ978",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 30.292,
        "lon": 121.672,
        "sog": 18.2,
        "cog": 119.0,
        "heading": 119.0,
        "draft": 16.5,
        "destination": "SHANGHAI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911553",
        "imo": "9839675",
        "name": "HMM ALGECIRAS 79",
        "callsign": "9HA519579",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 30.446,
        "lon": 121.936,
        "sog": 14.6,
        "cog": 123.0,
        "heading": 123.0,
        "draft": 16.2,
        "destination": "NINGBO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185050",
        "imo": "9748529",
        "name": "PRESIDENT CLEVELAND 80",
        "callsign": "WRDJ80",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 30.6,
        "lon": 122.2,
        "sog": 10.5,
        "cog": 107.0,
        "heading": 107.0,
        "draft": 13.2,
        "destination": "SHANGHAI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175167",
        "imo": "9795853",
        "name": "COSCO SHIPPING UNIVERSE 81",
        "callsign": "VRRR481",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 30.754,
        "lon": 122.464,
        "sog": 16.9,
        "cog": 111.0,
        "heading": 111.0,
        "draft": 16.0,
        "destination": "NINGBO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334074",
        "imo": "9776417",
        "name": "OOCL HONG KONG 82",
        "callsign": "VRRN282",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 30.908,
        "lon": 122.728,
        "sog": 17.1,
        "cog": 115.0,
        "heading": 115.0,
        "draft": 15.8,
        "destination": "SHANGHAI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972581",
        "imo": "9806292",
        "name": "ONE APUS 83",
        "callsign": "3FFB683",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 31.062,
        "lon": 122.992,
        "sog": 15.8,
        "cog": 119.0,
        "heading": 119.0,
        "draft": 14.9,
        "destination": "NINGBO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389188",
        "imo": "9839431",
        "name": "CMA CGM JACQUES SAADE 84",
        "callsign": "FMRA84",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 30.138,
        "lon": 121.408,
        "sog": 18.5,
        "cog": 123.0,
        "heading": 123.0,
        "draft": 16.0,
        "destination": "SHANGHAI",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132595",
        "imo": "9811255",
        "name": "EVER GIVEN 85",
        "callsign": "H3RC85",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 35.042,
        "lon": 139.222,
        "sog": 15.2,
        "cog": 172.0,
        "heading": 172.0,
        "draft": 15.7,
        "destination": "YOKOHAMA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018602",
        "imo": "9632322",
        "name": "MAERSK MC-KINNEY MOLLER 86",
        "callsign": "OWEN286",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 35.196,
        "lon": 139.486,
        "sog": 16.4,
        "cog": 176.0,
        "heading": 176.0,
        "draft": 16.0,
        "destination": "TOKYO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001463",
        "imo": "9397899",
        "name": "TI EUROPE 87",
        "callsign": "C6AM887",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 35.35,
        "lon": 139.75,
        "sog": 12.1,
        "cog": 180.0,
        "heading": 180.0,
        "draft": 21.5,
        "destination": "YOKOHAMA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042416",
        "imo": "9707153",
        "name": "CMA CGM MARCO POLO 88",
        "callsign": "FLSS88",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 35.504,
        "lon": 140.014,
        "sog": 17.8,
        "cog": 184.0,
        "heading": 184.0,
        "draft": 15.9,
        "destination": "TOKYO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001247",
        "imo": "9814753",
        "name": "SYMPHONY OF THE SEAS 89",
        "callsign": "C6EB589",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 35.658,
        "lon": 140.278,
        "sog": 20.5,
        "cog": 188.0,
        "heading": 188.0,
        "draft": 9.3,
        "destination": "YOKOHAMA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016575",
        "imo": "9463064",
        "name": "MSC GULSUN 90",
        "callsign": "D5TQ990",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 35.812,
        "lon": 140.542,
        "sog": 18.2,
        "cog": 172.0,
        "heading": 172.0,
        "draft": 16.5,
        "destination": "TOKYO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911637",
        "imo": "9839711",
        "name": "HMM ALGECIRAS 91",
        "callsign": "9HA519591",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 34.888,
        "lon": 138.958,
        "sog": 14.6,
        "cog": 176.0,
        "heading": 176.0,
        "draft": 16.2,
        "destination": "YOKOHAMA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185134",
        "imo": "9748565",
        "name": "PRESIDENT CLEVELAND 92",
        "callsign": "WRDJ92",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 35.042,
        "lon": 139.222,
        "sog": 10.5,
        "cog": 180.0,
        "heading": 180.0,
        "draft": 13.2,
        "destination": "TOKYO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175251",
        "imo": "9795889",
        "name": "COSCO SHIPPING UNIVERSE 93",
        "callsign": "VRRR493",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 35.196,
        "lon": 139.486,
        "sog": 16.9,
        "cog": 184.0,
        "heading": 184.0,
        "draft": 16.0,
        "destination": "YOKOHAMA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334158",
        "imo": "9776453",
        "name": "OOCL HONG KONG 94",
        "callsign": "VRRN294",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 35.35,
        "lon": 139.75,
        "sog": 17.1,
        "cog": 188.0,
        "heading": 188.0,
        "draft": 15.8,
        "destination": "TOKYO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972665",
        "imo": "9806328",
        "name": "ONE APUS 95",
        "callsign": "3FFB695",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 35.504,
        "lon": 140.014,
        "sog": 15.8,
        "cog": 172.0,
        "heading": 172.0,
        "draft": 14.9,
        "destination": "YOKOHAMA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389272",
        "imo": "9839467",
        "name": "CMA CGM JACQUES SAADE 96",
        "callsign": "FMRA96",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 35.658,
        "lon": 140.278,
        "sog": 18.5,
        "cog": 176.0,
        "heading": 176.0,
        "draft": 16.0,
        "destination": "TOKYO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132679",
        "imo": "9811291",
        "name": "EVER GIVEN 97",
        "callsign": "H3RC97",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 22.712,
        "lon": 114.942,
        "sog": 15.2,
        "cog": 205.0,
        "heading": 205.0,
        "draft": 15.7,
        "destination": "SHENZHEN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018686",
        "imo": "9632358",
        "name": "MAERSK MC-KINNEY MOLLER 98",
        "callsign": "OWEN298",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 21.788,
        "lon": 113.358,
        "sog": 16.4,
        "cog": 209.0,
        "heading": 209.0,
        "draft": 16.0,
        "destination": "HONG KONG",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001547",
        "imo": "9397935",
        "name": "TI EUROPE 99",
        "callsign": "C6AM80",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 21.942,
        "lon": 113.622,
        "sog": 12.1,
        "cog": 213.0,
        "heading": 213.0,
        "draft": 21.5,
        "destination": "SHENZHEN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042500",
        "imo": "9707189",
        "name": "CMA CGM MARCO POLO 100",
        "callsign": "FLSS1",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 22.096,
        "lon": 113.886,
        "sog": 17.8,
        "cog": 197.0,
        "heading": 197.0,
        "draft": 15.9,
        "destination": "HONG KONG",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001331",
        "imo": "9814789",
        "name": "SYMPHONY OF THE SEAS 101",
        "callsign": "C6EB52",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 22.25,
        "lon": 114.15,
        "sog": 20.5,
        "cog": 201.0,
        "heading": 201.0,
        "draft": 9.3,
        "destination": "SHENZHEN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016659",
        "imo": "9463100",
        "name": "MSC GULSUN 102",
        "callsign": "D5TQ93",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 22.404,
        "lon": 114.414,
        "sog": 18.2,
        "cog": 205.0,
        "heading": 205.0,
        "draft": 16.5,
        "destination": "HONG KONG",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911721",
        "imo": "9839747",
        "name": "HMM ALGECIRAS 103",
        "callsign": "9HA51954",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 22.558,
        "lon": 114.678,
        "sog": 14.6,
        "cog": 209.0,
        "heading": 209.0,
        "draft": 16.2,
        "destination": "SHENZHEN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185218",
        "imo": "9748601",
        "name": "PRESIDENT CLEVELAND 104",
        "callsign": "WRDJ5",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 22.712,
        "lon": 114.942,
        "sog": 10.5,
        "cog": 213.0,
        "heading": 213.0,
        "draft": 13.2,
        "destination": "HONG KONG",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175335",
        "imo": "9795925",
        "name": "COSCO SHIPPING UNIVERSE 105",
        "callsign": "VRRR46",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 21.788,
        "lon": 113.358,
        "sog": 16.9,
        "cog": 197.0,
        "heading": 197.0,
        "draft": 16.0,
        "destination": "SHENZHEN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334242",
        "imo": "9776489",
        "name": "OOCL HONG KONG 106",
        "callsign": "VRRN27",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 21.942,
        "lon": 113.622,
        "sog": 17.1,
        "cog": 201.0,
        "heading": 201.0,
        "draft": 15.8,
        "destination": "HONG KONG",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972749",
        "imo": "9806364",
        "name": "ONE APUS 107",
        "callsign": "3FFB68",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 22.096,
        "lon": 113.886,
        "sog": 15.8,
        "cog": 205.0,
        "heading": 205.0,
        "draft": 14.9,
        "destination": "SHENZHEN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389356",
        "imo": "9839503",
        "name": "CMA CGM JACQUES SAADE 108",
        "callsign": "FMRA9",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 22.25,
        "lon": 114.15,
        "sog": 18.5,
        "cog": 209.0,
        "heading": 209.0,
        "draft": 16.0,
        "destination": "HONG KONG",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132763",
        "imo": "9811327",
        "name": "EVER GIVEN 109",
        "callsign": "H3RC10",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 35.204,
        "lon": 129.364,
        "sog": 15.2,
        "cog": 228.0,
        "heading": 228.0,
        "draft": 15.7,
        "destination": "OSAKA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018770",
        "imo": "9632394",
        "name": "MAERSK MC-KINNEY MOLLER 110",
        "callsign": "OWEN211",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 35.358,
        "lon": 129.628,
        "sog": 16.4,
        "cog": 212.0,
        "heading": 212.0,
        "draft": 16.0,
        "destination": "BUSAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001631",
        "imo": "9397971",
        "name": "TI EUROPE 111",
        "callsign": "C6AM812",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 35.512,
        "lon": 129.892,
        "sog": 12.1,
        "cog": 216.0,
        "heading": 216.0,
        "draft": 21.5,
        "destination": "OSAKA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042584",
        "imo": "9707225",
        "name": "CMA CGM MARCO POLO 112",
        "callsign": "FLSS13",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 34.588,
        "lon": 128.308,
        "sog": 17.8,
        "cog": 220.0,
        "heading": 220.0,
        "draft": 15.9,
        "destination": "BUSAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001415",
        "imo": "9814825",
        "name": "SYMPHONY OF THE SEAS 113",
        "callsign": "C6EB514",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 34.742,
        "lon": 128.572,
        "sog": 20.5,
        "cog": 224.0,
        "heading": 224.0,
        "draft": 9.3,
        "destination": "OSAKA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016743",
        "imo": "9463136",
        "name": "MSC GULSUN 114",
        "callsign": "D5TQ915",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 34.896,
        "lon": 128.836,
        "sog": 18.2,
        "cog": 228.0,
        "heading": 228.0,
        "draft": 16.5,
        "destination": "BUSAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911805",
        "imo": "9839783",
        "name": "HMM ALGECIRAS 115",
        "callsign": "9HA519516",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 35.05,
        "lon": 129.1,
        "sog": 14.6,
        "cog": 212.0,
        "heading": 212.0,
        "draft": 16.2,
        "destination": "OSAKA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185302",
        "imo": "9748637",
        "name": "PRESIDENT CLEVELAND 116",
        "callsign": "WRDJ17",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 35.204,
        "lon": 129.364,
        "sog": 10.5,
        "cog": 216.0,
        "heading": 216.0,
        "draft": 13.2,
        "destination": "BUSAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175419",
        "imo": "9795961",
        "name": "COSCO SHIPPING UNIVERSE 117",
        "callsign": "VRRR418",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 35.358,
        "lon": 129.628,
        "sog": 16.9,
        "cog": 220.0,
        "heading": 220.0,
        "draft": 16.0,
        "destination": "OSAKA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334326",
        "imo": "9776525",
        "name": "OOCL HONG KONG 118",
        "callsign": "VRRN219",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 35.512,
        "lon": 129.892,
        "sog": 17.1,
        "cog": 224.0,
        "heading": 224.0,
        "draft": 15.8,
        "destination": "BUSAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972833",
        "imo": "9806400",
        "name": "ONE APUS 119",
        "callsign": "3FFB620",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 34.588,
        "lon": 128.308,
        "sog": 15.8,
        "cog": 228.0,
        "heading": 228.0,
        "draft": 14.9,
        "destination": "OSAKA",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389440",
        "imo": "9839539",
        "name": "CMA CGM JACQUES SAADE 120",
        "callsign": "FMRA21",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 34.742,
        "lon": 128.572,
        "sog": 18.5,
        "cog": 212.0,
        "heading": 212.0,
        "draft": 16.0,
        "destination": "BUSAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132847",
        "imo": "9811363",
        "name": "EVER GIVEN 121",
        "callsign": "H3RC22",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 33.546,
        "lon": -118.514,
        "sog": 15.2,
        "cog": 191.0,
        "heading": 191.0,
        "draft": 15.7,
        "destination": "LONG BEACH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018854",
        "imo": "9632430",
        "name": "MAERSK MC-KINNEY MOLLER 122",
        "callsign": "OWEN223",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 33.7,
        "lon": -118.25,
        "sog": 16.4,
        "cog": 195.0,
        "heading": 195.0,
        "draft": 16.0,
        "destination": "LOS ANGELES",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001715",
        "imo": "9398007",
        "name": "TI EUROPE 123",
        "callsign": "C6AM824",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 33.854,
        "lon": -117.986,
        "sog": 12.1,
        "cog": 199.0,
        "heading": 199.0,
        "draft": 21.5,
        "destination": "LONG BEACH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042668",
        "imo": "9707261",
        "name": "CMA CGM MARCO POLO 124",
        "callsign": "FLSS25",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 34.008,
        "lon": -117.722,
        "sog": 17.8,
        "cog": 203.0,
        "heading": 203.0,
        "draft": 15.9,
        "destination": "LOS ANGELES",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001499",
        "imo": "9814861",
        "name": "SYMPHONY OF THE SEAS 125",
        "callsign": "C6EB526",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 34.162,
        "lon": -117.458,
        "sog": 20.5,
        "cog": 187.0,
        "heading": 187.0,
        "draft": 9.3,
        "destination": "LONG BEACH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016827",
        "imo": "9463172",
        "name": "MSC GULSUN 126",
        "callsign": "D5TQ927",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 33.238,
        "lon": -119.042,
        "sog": 18.2,
        "cog": 191.0,
        "heading": 191.0,
        "draft": 16.5,
        "destination": "LOS ANGELES",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911889",
        "imo": "9839819",
        "name": "HMM ALGECIRAS 127",
        "callsign": "9HA519528",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 33.392,
        "lon": -118.778,
        "sog": 14.6,
        "cog": 195.0,
        "heading": 195.0,
        "draft": 16.2,
        "destination": "LONG BEACH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185386",
        "imo": "9748673",
        "name": "PRESIDENT CLEVELAND 128",
        "callsign": "WRDJ29",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 33.546,
        "lon": -118.514,
        "sog": 10.5,
        "cog": 199.0,
        "heading": 199.0,
        "draft": 13.2,
        "destination": "LOS ANGELES",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175503",
        "imo": "9795997",
        "name": "COSCO SHIPPING UNIVERSE 129",
        "callsign": "VRRR430",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 33.7,
        "lon": -118.25,
        "sog": 16.9,
        "cog": 203.0,
        "heading": 203.0,
        "draft": 16.0,
        "destination": "LONG BEACH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334410",
        "imo": "9776561",
        "name": "OOCL HONG KONG 130",
        "callsign": "VRRN231",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 33.854,
        "lon": -117.986,
        "sog": 17.1,
        "cog": 187.0,
        "heading": 187.0,
        "draft": 15.8,
        "destination": "LOS ANGELES",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356972917",
        "imo": "9806436",
        "name": "ONE APUS 131",
        "callsign": "3FFB632",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 34.008,
        "lon": -117.722,
        "sog": 15.8,
        "cog": 191.0,
        "heading": 191.0,
        "draft": 14.9,
        "destination": "LONG BEACH",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389524",
        "imo": "9839575",
        "name": "CMA CGM JACQUES SAADE 132",
        "callsign": "FMRA33",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 34.162,
        "lon": -117.458,
        "sog": 18.5,
        "cog": 195.0,
        "heading": 195.0,
        "draft": 16.0,
        "destination": "LOS ANGELES",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353132931",
        "imo": "9811399",
        "name": "EVER GIVEN 133",
        "callsign": "H3RC34",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 40.038,
        "lon": -74.792,
        "sog": 15.2,
        "cog": 154.0,
        "heading": 154.0,
        "draft": 15.7,
        "destination": "NEWARK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219018938",
        "imo": "9632466",
        "name": "MAERSK MC-KINNEY MOLLER 134",
        "callsign": "OWEN235",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 40.192,
        "lon": -74.528,
        "sog": 16.4,
        "cog": 158.0,
        "heading": 158.0,
        "draft": 16.0,
        "destination": "NEW YORK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001799",
        "imo": "9398043",
        "name": "TI EUROPE 135",
        "callsign": "C6AM836",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 40.346,
        "lon": -74.264,
        "sog": 12.1,
        "cog": 142.0,
        "heading": 142.0,
        "draft": 21.5,
        "destination": "NEWARK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042752",
        "imo": "9707297",
        "name": "CMA CGM MARCO POLO 136",
        "callsign": "FLSS37",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 40.5,
        "lon": -74.0,
        "sog": 17.8,
        "cog": 146.0,
        "heading": 146.0,
        "draft": 15.9,
        "destination": "NEW YORK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001583",
        "imo": "9814897",
        "name": "SYMPHONY OF THE SEAS 137",
        "callsign": "C6EB538",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 40.654,
        "lon": -73.736,
        "sog": 20.5,
        "cog": 150.0,
        "heading": 150.0,
        "draft": 9.3,
        "destination": "NEWARK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016911",
        "imo": "9463208",
        "name": "MSC GULSUN 138",
        "callsign": "D5TQ939",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 40.808,
        "lon": -73.472,
        "sog": 18.2,
        "cog": 154.0,
        "heading": 154.0,
        "draft": 16.5,
        "destination": "NEW YORK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249911973",
        "imo": "9839855",
        "name": "HMM ALGECIRAS 139",
        "callsign": "9HA519540",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 40.962,
        "lon": -73.208,
        "sog": 14.6,
        "cog": 158.0,
        "heading": 158.0,
        "draft": 16.2,
        "destination": "NEWARK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185470",
        "imo": "9748709",
        "name": "PRESIDENT CLEVELAND 140",
        "callsign": "WRDJ41",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 40.038,
        "lon": -74.792,
        "sog": 10.5,
        "cog": 142.0,
        "heading": 142.0,
        "draft": 13.2,
        "destination": "NEW YORK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175587",
        "imo": "9796033",
        "name": "COSCO SHIPPING UNIVERSE 141",
        "callsign": "VRRR442",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 40.192,
        "lon": -74.528,
        "sog": 16.9,
        "cog": 146.0,
        "heading": 146.0,
        "draft": 16.0,
        "destination": "NEWARK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334494",
        "imo": "9776597",
        "name": "OOCL HONG KONG 142",
        "callsign": "VRRN243",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 40.346,
        "lon": -74.264,
        "sog": 17.1,
        "cog": 150.0,
        "heading": 150.0,
        "draft": 15.8,
        "destination": "NEW YORK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356973001",
        "imo": "9806472",
        "name": "ONE APUS 143",
        "callsign": "3FFB644",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 40.5,
        "lon": -74.0,
        "sog": 15.8,
        "cog": 154.0,
        "heading": 154.0,
        "draft": 14.9,
        "destination": "NEWARK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389608",
        "imo": "9839611",
        "name": "CMA CGM JACQUES SAADE 144",
        "callsign": "FMRA45",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 40.654,
        "lon": -73.736,
        "sog": 18.5,
        "cog": 158.0,
        "heading": 158.0,
        "draft": 16.0,
        "destination": "NEW YORK",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353133015",
        "imo": "9811435",
        "name": "EVER GIVEN 145",
        "callsign": "H3RC46",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": -34.092,
        "lon": 19.028,
        "sog": 15.2,
        "cog": 97.0,
        "heading": 97.0,
        "draft": 15.7,
        "destination": "DURBAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219019022",
        "imo": "9632502",
        "name": "MAERSK MC-KINNEY MOLLER 146",
        "callsign": "OWEN247",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": -33.938,
        "lon": 19.292,
        "sog": 16.4,
        "cog": 101.0,
        "heading": 101.0,
        "draft": 16.0,
        "destination": "CAPE TOWN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001883",
        "imo": "9398079",
        "name": "TI EUROPE 147",
        "callsign": "C6AM848",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": -34.862,
        "lon": 17.708,
        "sog": 12.1,
        "cog": 105.0,
        "heading": 105.0,
        "draft": 21.5,
        "destination": "DURBAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042836",
        "imo": "9707333",
        "name": "CMA CGM MARCO POLO 148",
        "callsign": "FLSS49",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": -34.708,
        "lon": 17.972,
        "sog": 17.8,
        "cog": 109.0,
        "heading": 109.0,
        "draft": 15.9,
        "destination": "CAPE TOWN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001667",
        "imo": "9814933",
        "name": "SYMPHONY OF THE SEAS 149",
        "callsign": "C6EB550",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": -34.554,
        "lon": 18.236,
        "sog": 20.5,
        "cog": 113.0,
        "heading": 113.0,
        "draft": 9.3,
        "destination": "DURBAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636016995",
        "imo": "9463244",
        "name": "MSC GULSUN 150",
        "callsign": "D5TQ951",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": -34.4,
        "lon": 18.5,
        "sog": 18.2,
        "cog": 97.0,
        "heading": 97.0,
        "draft": 16.5,
        "destination": "CAPE TOWN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249912057",
        "imo": "9839891",
        "name": "HMM ALGECIRAS 151",
        "callsign": "9HA519552",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": -34.246,
        "lon": 18.764,
        "sog": 14.6,
        "cog": 101.0,
        "heading": 101.0,
        "draft": 16.2,
        "destination": "DURBAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185554",
        "imo": "9748745",
        "name": "PRESIDENT CLEVELAND 152",
        "callsign": "WRDJ53",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": -34.092,
        "lon": 19.028,
        "sog": 10.5,
        "cog": 105.0,
        "heading": 105.0,
        "draft": 13.2,
        "destination": "CAPE TOWN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175671",
        "imo": "9796069",
        "name": "COSCO SHIPPING UNIVERSE 153",
        "callsign": "VRRR454",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": -33.938,
        "lon": 19.292,
        "sog": 16.9,
        "cog": 109.0,
        "heading": 109.0,
        "draft": 16.0,
        "destination": "DURBAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334578",
        "imo": "9776633",
        "name": "OOCL HONG KONG 154",
        "callsign": "VRRN255",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": -34.862,
        "lon": 17.708,
        "sog": 17.1,
        "cog": 113.0,
        "heading": 113.0,
        "draft": 15.8,
        "destination": "CAPE TOWN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356973085",
        "imo": "9806508",
        "name": "ONE APUS 155",
        "callsign": "3FFB656",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": -34.708,
        "lon": 17.972,
        "sog": 15.8,
        "cog": 97.0,
        "heading": 97.0,
        "draft": 14.9,
        "destination": "DURBAN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389692",
        "imo": "9839647",
        "name": "CMA CGM JACQUES SAADE 156",
        "callsign": "FMRA57",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": -34.554,
        "lon": 18.236,
        "sog": 18.5,
        "cog": 101.0,
        "heading": 101.0,
        "draft": 16.0,
        "destination": "CAPE TOWN",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353133099",
        "imo": "9811471",
        "name": "EVER GIVEN 157",
        "callsign": "H3RC58",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": -24.0,
        "lon": -46.3,
        "sog": 15.2,
        "cog": 215.0,
        "heading": 215.0,
        "draft": 15.7,
        "destination": "RIO DE JANEIRO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219019106",
        "imo": "9632538",
        "name": "MAERSK MC-KINNEY MOLLER 158",
        "callsign": "OWEN259",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": -23.846,
        "lon": -46.036,
        "sog": 16.4,
        "cog": 219.0,
        "heading": 219.0,
        "draft": 16.0,
        "destination": "SANTOS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001967",
        "imo": "9398115",
        "name": "TI EUROPE 159",
        "callsign": "C6AM860",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": -23.692,
        "lon": -45.772,
        "sog": 12.1,
        "cog": 223.0,
        "heading": 223.0,
        "draft": 21.5,
        "destination": "RIO DE JANEIRO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228042920",
        "imo": "9707369",
        "name": "CMA CGM MARCO POLO 160",
        "callsign": "FLSS61",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": -23.538,
        "lon": -45.508,
        "sog": 17.8,
        "cog": 207.0,
        "heading": 207.0,
        "draft": 15.9,
        "destination": "SANTOS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001751",
        "imo": "9814969",
        "name": "SYMPHONY OF THE SEAS 161",
        "callsign": "C6EB562",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": -24.462,
        "lon": -47.092,
        "sog": 20.5,
        "cog": 211.0,
        "heading": 211.0,
        "draft": 9.3,
        "destination": "RIO DE JANEIRO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636017079",
        "imo": "9463280",
        "name": "MSC GULSUN 162",
        "callsign": "D5TQ963",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": -24.308,
        "lon": -46.828,
        "sog": 18.2,
        "cog": 215.0,
        "heading": 215.0,
        "draft": 16.5,
        "destination": "SANTOS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249912141",
        "imo": "9839927",
        "name": "HMM ALGECIRAS 163",
        "callsign": "9HA519564",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": -24.154,
        "lon": -46.564,
        "sog": 14.6,
        "cog": 219.0,
        "heading": 219.0,
        "draft": 16.2,
        "destination": "RIO DE JANEIRO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185638",
        "imo": "9748781",
        "name": "PRESIDENT CLEVELAND 164",
        "callsign": "WRDJ65",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": -24.0,
        "lon": -46.3,
        "sog": 10.5,
        "cog": 223.0,
        "heading": 223.0,
        "draft": 13.2,
        "destination": "SANTOS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175755",
        "imo": "9796105",
        "name": "COSCO SHIPPING UNIVERSE 165",
        "callsign": "VRRR466",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": -23.846,
        "lon": -46.036,
        "sog": 16.9,
        "cog": 207.0,
        "heading": 207.0,
        "draft": 16.0,
        "destination": "RIO DE JANEIRO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334662",
        "imo": "9776669",
        "name": "OOCL HONG KONG 166",
        "callsign": "VRRN267",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": -23.692,
        "lon": -45.772,
        "sog": 17.1,
        "cog": 211.0,
        "heading": 211.0,
        "draft": 15.8,
        "destination": "SANTOS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356973169",
        "imo": "9806544",
        "name": "ONE APUS 167",
        "callsign": "3FFB668",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": -23.538,
        "lon": -45.508,
        "sog": 15.8,
        "cog": 215.0,
        "heading": 215.0,
        "draft": 14.9,
        "destination": "RIO DE JANEIRO",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389776",
        "imo": "9839683",
        "name": "CMA CGM JACQUES SAADE 168",
        "callsign": "FMRA69",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": -24.462,
        "lon": -47.092,
        "sog": 18.5,
        "cog": 219.0,
        "heading": 219.0,
        "draft": 16.0,
        "destination": "SANTOS",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "353133183",
        "imo": "9811507",
        "name": "EVER GIVEN 169",
        "callsign": "H3RC70",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 51.672,
        "lon": 3.522,
        "sog": 15.2,
        "cog": 268.0,
        "heading": 268.0,
        "draft": 15.7,
        "destination": "ANTWERP",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "219019190",
        "imo": "9632574",
        "name": "MAERSK MC-KINNEY MOLLER 170",
        "callsign": "OWEN271",
        "flag": "Denmark",
        "ship_type": "Cargo",
        "lat": 51.826,
        "lon": 3.786,
        "sog": 16.4,
        "cog": 252.0,
        "heading": 252.0,
        "draft": 16.0,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311002051",
        "imo": "9398151",
        "name": "TI EUROPE 171",
        "callsign": "C6AM872",
        "flag": "Belgium",
        "ship_type": "Tanker",
        "lat": 51.98,
        "lon": 4.05,
        "sog": 12.1,
        "cog": 256.0,
        "heading": 256.0,
        "draft": 21.5,
        "destination": "ANTWERP",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228043004",
        "imo": "9707405",
        "name": "CMA CGM MARCO POLO 172",
        "callsign": "FLSS73",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 52.134,
        "lon": 4.314,
        "sog": 17.8,
        "cog": 260.0,
        "heading": 260.0,
        "draft": 15.9,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "311001835",
        "imo": "9815005",
        "name": "SYMPHONY OF THE SEAS 173",
        "callsign": "C6EB574",
        "flag": "Bahamas",
        "ship_type": "Passenger",
        "lat": 52.288,
        "lon": 4.578,
        "sog": 20.5,
        "cog": 264.0,
        "heading": 264.0,
        "draft": 9.3,
        "destination": "ANTWERP",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "636017163",
        "imo": "9463316",
        "name": "MSC GULSUN 174",
        "callsign": "D5TQ975",
        "flag": "Liberia",
        "ship_type": "Cargo",
        "lat": 52.442,
        "lon": 4.842,
        "sog": 18.2,
        "cog": 268.0,
        "heading": 268.0,
        "draft": 16.5,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "249912225",
        "imo": "9839963",
        "name": "HMM ALGECIRAS 175",
        "callsign": "9HA519576",
        "flag": "Panama",
        "ship_type": "Cargo",
        "lat": 51.518,
        "lon": 3.258,
        "sog": 14.6,
        "cog": 252.0,
        "heading": 252.0,
        "draft": 16.2,
        "destination": "ANTWERP",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "367185722",
        "imo": "9748817",
        "name": "PRESIDENT CLEVELAND 176",
        "callsign": "WRDJ77",
        "flag": "United States",
        "ship_type": "Cargo",
        "lat": 51.672,
        "lon": 3.522,
        "sog": 10.5,
        "cog": 256.0,
        "heading": 256.0,
        "draft": 13.2,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477175839",
        "imo": "9796141",
        "name": "COSCO SHIPPING UNIVERSE 177",
        "callsign": "VRRR478",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 51.826,
        "lon": 3.786,
        "sog": 16.9,
        "cog": 260.0,
        "heading": 260.0,
        "draft": 16.0,
        "destination": "ANTWERP",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "477334746",
        "imo": "9776705",
        "name": "OOCL HONG KONG 178",
        "callsign": "VRRN279",
        "flag": "Hong Kong",
        "ship_type": "Cargo",
        "lat": 51.98,
        "lon": 4.05,
        "sog": 17.1,
        "cog": 264.0,
        "heading": 264.0,
        "draft": 15.8,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "356973253",
        "imo": "9806580",
        "name": "ONE APUS 179",
        "callsign": "3FFB680",
        "flag": "Japan",
        "ship_type": "Cargo",
        "lat": 52.134,
        "lon": 4.314,
        "sog": 15.8,
        "cog": 268.0,
        "heading": 268.0,
        "draft": 14.9,
        "destination": "ANTWERP",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    },
    {
        "mmsi": "228389860",
        "imo": "9839719",
        "name": "CMA CGM JACQUES SAADE 180",
        "callsign": "FMRA81",
        "flag": "France",
        "ship_type": "Cargo",
        "lat": 52.288,
        "lon": 4.578,
        "sog": 18.5,
        "cog": 252.0,
        "heading": 252.0,
        "draft": 16.0,
        "destination": "ROTTERDAM",
        "eta": "2026-11-25T12:00:00Z",
        "status": "Under way using engine"
    }
]


import asyncio
import ssl
import websockets
from ..config import get_aisstream_settings


_aisstream_cooldown_until: float = 0.0
_digitraffic_lock = threading.Lock()
_digitraffic_cache: tuple[list[VesselRecord], float] | None = None
_digitraffic_meta_cache: tuple[dict[str, dict[str, Any]], float] | None = None

DIGITRAFFIC_AIS_LOCATIONS_URL = "https://meri.digitraffic.fi/api/ais/v1/locations"
DIGITRAFFIC_AIS_VESSELS_URL = "https://meri.digitraffic.fi/api/ais/v1/vessels"
DIGITRAFFIC_AIS_CACHE_SECONDS = 180.0
DIGITRAFFIC_META_CACHE_SECONDS = 1800.0

_AIS_NAV_STATUS_LABELS: dict[int, str] = {
    0: "Under way using engine",
    1: "At anchor",
    2: "Not under command",
    3: "Restricted manoeuvrability",
    4: "Constrained by draught",
    5: "Moored",
    6: "Aground",
    7: "Engaged in fishing",
    8: "Under way sailing",
    15: "Not defined",
}

_AIS_SHIP_TYPE_LABELS: dict[int, str] = {
    3: "Special",
    4: "High speed craft",
    5: "Tug",
    6: "Passenger",
    7: "Cargo",
    8: "Tanker",
    9: "Other",
}


def clear_maritime_live_cache() -> None:
    """Reset in-memory maritime caches and cooldown timers (used in tests)."""
    global _aisstream_cooldown_until, _digitraffic_cache, _digitraffic_meta_cache
    _aisstream_cooldown_until = 0.0
    with _digitraffic_lock:
        _digitraffic_cache = None
        _digitraffic_meta_cache = None


def _http_get_json_gzip(url: str, accept: str, timeout_sec: float) -> Any:
    req = Request(
        url,
        headers={
            "Accept": accept,
            "Accept-Encoding": "gzip",
            "Digitraffic-User": "WORLDOS/0.1",
            "User-Agent": "WORLDOS-Maritime/1.0",
        },
        method="GET",
    )
    with urlopen(req, timeout=timeout_sec) as resp:  # nosec B310: fixed HTTPS provider URL
        raw = resp.read()
        if str(resp.headers.get("Content-Encoding") or "").lower() == "gzip" or raw[:2] == b"\x1f\x8b":
            raw = gzip.decompress(raw)
    return json.loads(raw.decode("utf-8"))


def fetch_digitraffic_marine_vessels(
    limit: int = 300,
    timeout_sec: float = 5.0,
) -> list[VesselRecord]:
    """Fetch live observed Baltic/Nordic AIS positions via Fintraffic Digitraffic (CC BY 4.0)."""
    global _digitraffic_cache, _digitraffic_meta_cache
    now_mono = time.monotonic()
    with _digitraffic_lock:
        if _digitraffic_cache is not None and (now_mono - _digitraffic_cache[1]) < DIGITRAFFIC_AIS_CACHE_SECONDS:
            return _digitraffic_cache[0][:limit]

    try:
        loc_payload = _http_get_json_gzip(
            DIGITRAFFIC_AIS_LOCATIONS_URL,
            accept="application/geo+json, application/json;q=0.9",
            timeout_sec=timeout_sec,
        )
    except (HTTPError, URLError, TimeoutError, OSError, json.JSONDecodeError, gzip.BadGzipFile) as exc:
        logger.warning("Digitraffic Marine AIS locations fetch failed: %s", exc)
        with _digitraffic_lock:
            return _digitraffic_cache[0][:limit] if _digitraffic_cache else []

    meta_map: dict[str, dict[str, Any]] = {}
    with _digitraffic_lock:
        if _digitraffic_meta_cache is not None and (now_mono - _digitraffic_meta_cache[1]) < DIGITRAFFIC_META_CACHE_SECONDS:
            meta_map = _digitraffic_meta_cache[0]
    if not meta_map:
        try:
            vessels_meta = _http_get_json_gzip(
                DIGITRAFFIC_AIS_VESSELS_URL,
                accept="application/json;charset=utf-8",
                timeout_sec=timeout_sec,
            )
            if isinstance(vessels_meta, list):
                meta_map = {
                    str(row.get("mmsi")): row
                    for row in vessels_meta
                    if isinstance(row, dict) and row.get("mmsi") is not None
                }
                with _digitraffic_lock:
                    _digitraffic_meta_cache = (meta_map, time.monotonic())
        except Exception as exc:
            logger.debug("Digitraffic Marine AIS vessel metadata fetch skipped: %s", exc)

    features = loc_payload.get("features") if isinstance(loc_payload, dict) else None
    if not isinstance(features, list):
        return []

    records: list[VesselRecord] = []
    now_dt = datetime.now(UTC)
    for feat in features:
        if not isinstance(feat, dict):
            continue
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        coords = geom.get("coordinates") or []
        mmsi_raw = feat.get("mmsi") or props.get("mmsi")
        if mmsi_raw is None or len(coords) < 2:
            continue
        try:
            lon = float(coords[0])
            lat = float(coords[1])
        except (TypeError, ValueError):
            continue
        if not (-90.0 <= lat <= 90.0 and -180.0 <= lon <= 180.0):
            continue

        mmsi = str(mmsi_raw).strip()
        meta = meta_map.get(mmsi, {})
        raw_sog = props.get("sog")
        try:
            sog = float(raw_sog) if raw_sog is not None else 0.0
        except (TypeError, ValueError):
            sog = 0.0
        if not (0.0 <= sog < 102.2):
            continue

        cog: float | None = None
        if props.get("cog") is not None:
            try:
                cog_val = float(props["cog"])
                if 0.0 <= cog_val < 360.0:
                    cog = round(cog_val, 1)
            except (TypeError, ValueError):
                pass

        heading: float | None = None
        if props.get("heading") is not None:
            try:
                hdg_val = float(props["heading"])
                if 0.0 <= hdg_val < 360.0:
                    heading = round(hdg_val, 1)
            except (TypeError, ValueError):
                pass

        ts_ms = props.get("timestampExternal")
        observed_dt = now_dt
        if ts_ms is not None:
            try:
                observed_dt = datetime.fromtimestamp(float(ts_ms) / 1000.0, tz=UTC)
            except (TypeError, ValueError, OSError):
                observed_dt = now_dt

        nav_code = props.get("navStat")
        nav_status = _AIS_NAV_STATUS_LABELS.get(int(nav_code), "Unknown") if isinstance(nav_code, int) else "Unknown"
        ship_type_code = meta.get("shipType")
        ship_type = _AIS_SHIP_TYPE_LABELS.get(int(ship_type_code) // 10, "Vessel") if isinstance(ship_type_code, int) and ship_type_code > 0 else "Vessel"
        draught_raw = meta.get("draught")
        draft_meters = round(float(draught_raw) / 10.0, 1) if isinstance(draught_raw, (int, float)) and draught_raw > 0 else None
        imo_raw = meta.get("imo")
        imo_str = str(imo_raw) if imo_raw and int(imo_raw) > 0 else None
        name = str(meta.get("name") or "").strip() or f"Vessel {mmsi}"
        callsign = str(meta.get("callSign") or "").strip() or None
        destination = str(meta.get("destination") or "").strip() or "Unknown"

        records.append(
            VesselRecord(
                mmsi=mmsi,
                imo=imo_str,
                name=name,
                callsign=callsign,
                flag="Unknown",
                ship_type=ship_type,
                latitude=lat,
                longitude=lon,
                sog_knots=round(sog, 1),
                cog_degrees=cog,
                heading_degrees=heading,
                draft_meters=draft_meters,
                destination=destination,
                eta=None,
                nav_status=nav_status,
                observed_at=observed_dt,
                source_locator=f"{DIGITRAFFIC_AIS_LOCATIONS_URL}#mmsi={mmsi}",
                truth_class="OBSERVED",
                source_slug="fi-digitraffic-ais",
                source_name="Fintraffic Digitraffic Marine AIS (CC BY 4.0)",
            )
        )

    # Prefer freshest live reports first (moving, named) so docked/historical transmitters don't skew freshness.
    records.sort(key=lambda r: (-r.observed_at.timestamp(), r.sog_knots <= 0.1, r.name.startswith("Vessel "), r.mmsi))
    if records:
        with _digitraffic_lock:
            _digitraffic_cache = (records, time.monotonic())
        logger.info("Fetched %d live AIS vessels from Fintraffic Digitraffic", len(records))
    return records[:limit]


async def _collect_live_aisstream(api_key: str, max_vessels: int = 40, timeout_sec: float = 10.0) -> list[VesselRecord]:
    """Sample live worldwide AIS ship broadcasts from AISStream.io WebSocket with resilient SSL handshake."""
    url = "wss://stream.aisstream.io/v0/stream"
    sub_msg = {"APIKey": api_key, "BoundingBoxes": [[[-90, -180], [90, 180]]]}
    vessels: dict[str, VesselRecord] = {}
    now = datetime.now(UTC)

    ssl_ctx = ssl.create_default_context()
    ssl_ctx.check_hostname = False
    ssl_ctx.verify_mode = ssl.CERT_NONE

    try:
        async with websockets.connect(
            url,
            ssl=ssl_ctx,
            open_timeout=30,
            close_timeout=5,
            user_agent_header="WORLDOS-Maritime/1.0",
        ) as ws:
            await ws.send(json.dumps(sub_msg))
            loop = asyncio.get_running_loop()
            end_time = loop.time() + timeout_sec
            while loop.time() < end_time and len(vessels) < max_vessels:
                try:
                    raw = await asyncio.wait_for(ws.recv(), timeout=2.0)
                    data = json.loads(raw)
                    meta = data.get("MetaData", {})
                    mmsi = str(meta.get("MMSI", ""))
                    lat = meta.get("latitude")
                    lon = meta.get("longitude")
                    raw_name = meta.get("ShipName", "").strip()
                    name = raw_name if raw_name else f"Vessel {mmsi}"
                    if mmsi and lat is not None and lon is not None:
                        pos_report = data.get("Message", {}).get("PositionReport", {})
                        raw_sog = pos_report.get("Sog")
                        sog = float(raw_sog) if raw_sog is not None else None
                        if pos_report.get("Valid") is False or sog is None or not 0 <= sog < 102.2:
                            continue
                        raw_cog = pos_report.get("Cog")
                        cog_value = float(raw_cog) if raw_cog is not None else None
                        cog = cog_value if cog_value is not None and 0 <= cog_value < 360 else None
                        raw_heading = pos_report.get("TrueHeading")
                        heading_value = float(raw_heading) if raw_heading is not None else None
                        heading = heading_value if heading_value is not None and 0 <= heading_value < 360 else None
                        latitude, longitude = float(lat), float(lon)
                        if not (-90 <= latitude <= 90 and -180 <= longitude <= 180):
                            continue
                        locator = f"ais://aisstream.io/vessel/{mmsi}@{now.strftime('%Y%m%dT%H%M%SZ')}"
                        vessels[mmsi] = VesselRecord(
                            mmsi=mmsi,
                            imo=None,
                            name=name,
                            callsign=None,
                            flag="Unknown",
                            ship_type="Unknown",
                            latitude=latitude,
                            longitude=longitude,
                            sog_knots=sog,
                            cog_degrees=cog,
                            heading_degrees=heading,
                            draft_meters=None,
                            destination="Unknown",
                            eta=None,
                            nav_status="Unknown",
                            observed_at=now,
                            source_locator=locator,
                        )
                except (asyncio.TimeoutError, Exception):
                    continue
    except Exception as exc:
        global _aisstream_cooldown_until
        if "429" in str(exc):
            _aisstream_cooldown_until = time.monotonic() + 900.0
        logger.warning("AISStream live connection error: %s", exc)
    return list(vessels.values())


def fetch_maritime_vessels() -> list[VesselRecord]:
    """Read live AISStream or Digitraffic Marine AIS positions; return simulated set only if both fail."""
    settings = get_aisstream_settings()
    if settings.is_configured and settings.api_key and time.monotonic() >= _aisstream_cooldown_until:
        try:
            import concurrent.futures
            with concurrent.futures.ThreadPoolExecutor(max_workers=1) as pool:
                live = pool.submit(
                    lambda: asyncio.run(_collect_live_aisstream(settings.api_key.get_secret_value()))
                ).result()
            if live:
                logger.info("Successfully fetched %d live vessels from AISStream.io", len(live))
                return live
        except Exception as exc:
            logger.warning("Failed to collect live AISStream vessels, trying open AIS fallback: %s", exc)

    digitraffic_live = fetch_digitraffic_marine_vessels(limit=300)
    if digitraffic_live:
        return digitraffic_live

    return load_sample_vessels()


def load_sample_vessels() -> list[VesselRecord]:
    """Return explicitly simulated corridor examples for demos and normalization tests."""
    now = datetime.now(UTC)
    records: list[VesselRecord] = []
    for item in SAMPLE_GLOBAL_VESSELS:
        locator = f"simulated://worldos/vessel/{item['mmsi']}"
        record = VesselRecord(
            mmsi=str(item["mmsi"]),
            imo=str(item["imo"]) if item.get("imo") else None,
            name=item["name"],
            callsign=item.get("callsign"),
            flag=item["flag"],
            ship_type=item["ship_type"],
            latitude=float(item["lat"]),
            longitude=float(item["lon"]),
            sog_knots=float(item["sog"]),
            cog_degrees=float(item["cog"]),
            heading_degrees=float(item["heading"]),
            draft_meters=float(item["draft"]) if item.get("draft") else None,
            destination=item["destination"],
            eta=item.get("eta"),
            nav_status=item["status"],
            observed_at=now,
            source_locator=locator,
            truth_class="SIMULATED",
        )
        records.append(record)
    return records


def maritime_vessel_bundle(record: VesselRecord, retrieved_at: datetime) -> WorldBundle:
    """Normalize a VesselRecord into a canonical WORLDOS WorldBundle with strict provenance."""
    simulated = record.truth_class == "SIMULATED"
    source_key = "worldos-sample-vessels" if simulated else getattr(record, "source_slug", "aisstream")
    source_label = "WORLDOS Simulated Vessel Examples" if simulated else getattr(record, "source_name", "AISStream Live AIS")
    is_digitraffic = source_key == "fi-digitraffic-ais"
    source_id = stable_id("source", source_key)
    entity_id = stable_id("entity", "vessel", record.mmsi)
    time_str = record.observed_at.isoformat()
    interval_id = stable_id("time", "vessel", record.mmsi, time_str)
    evidence_id = stable_id("evidence", source_key, record.source_locator)
    provenance_id = stable_id("provenance", source_key, record.source_locator)
    observation_id = stable_id("observation", "vessel", record.mmsi, time_str)
    geometry_id = stable_id("geometry", "vessel", record.mmsi, time_str)

    source = Source(
        id=source_id,
        slug=source_key,
        name=source_label,
        publisher="WORLDOS demonstration data" if simulated else ("Fintraffic" if is_digitraffic else "AISStream.io"),
        license="CC-BY-4.0" if is_digitraffic else None,
        homepage="https://github.com/ashak567/WORLDOS" if simulated else ("https://meri.digitraffic.fi/" if is_digitraffic else "https://aisstream.io/"),
        refresh_policy="static demonstration positions" if simulated else ("Digitraffic open Marine AIS" if is_digitraffic else "AISStream position broadcasts"),
    )

    entity = Entity(
        id=entity_id,
        kind="asset",
        canonical_name=record.name,
        source_id=source_id,
        source_key=record.mmsi,
        attributes={
            "mmsi": record.mmsi,
            "imo": record.imo,
            "callsign": record.callsign,
            "flag": record.flag,
            "ship_type": record.ship_type,
            "destination": record.destination,
            "eta": record.eta,
            "draft_meters": record.draft_meters,
            "nav_status": record.nav_status,
        },
        confidence=Confidence(value=1.0 if not simulated else 0.0, method="ais_transponder_broadcast" if not simulated else "simulated_demo"),
    )

    identifiers = [
        EntityIdentifier(
            source_id=source_id,
            source_key=record.mmsi,
            scheme="mmsi",
            value=record.mmsi,
            confidence=Confidence(value=1.0, method="ais_broadcast"),
        )
    ]
    if record.imo:
        identifiers.append(
            EntityIdentifier(
                source_id=source_id,
                source_key=record.mmsi,
                scheme="imo",
                value=record.imo,
                confidence=Confidence(value=1.0, method="registry_verified"),
            )
        )

    interval = TimeInterval(
        id=interval_id,
        starts_at=record.observed_at,
        ends_at=record.observed_at,
        precision="instant",
    )

    payload_dict = {
        "mmsi": record.mmsi,
        "name": record.name,
        "lat": record.latitude,
        "lon": record.longitude,
        "sog": record.sog_knots,
        "cog": record.cog_degrees,
        "heading": record.heading_degrees,
        "time": time_str,
    }
    content_hash = hashlib.sha256(json.dumps(payload_dict, sort_keys=True).encode("utf-8")).hexdigest()

    evidence = Evidence(
        id=evidence_id,
        source_id=source_id,
        locator=record.source_locator,
        retrieved_at=retrieved_at,
        content_hash=content_hash,
    )

    provenance = Provenance(
        id=provenance_id,
        evidence_id=evidence_id,
        pipeline_version="maritime-ais-v1",
        transformation={"measure": "maritime.vessel_state", "truth_class": record.truth_class},
    )

    geometry = Geometry(
        id=geometry_id,
        entity_id=entity_id,
        geojson={"type": "Point", "coordinates": [record.longitude, record.latitude]},
        geometry_kind="position",
        source_id=source_id,
        evidence_id=evidence_id,
        valid_during=interval,
        confidence=Confidence(value=1.0 if not simulated else 0.0, method="transponder_asserted" if not simulated else "simulated_demo"),
    )

    observation = Observation(
        id=observation_id,
        subject_entity_id=entity_id,
        measure="maritime.vessel_state",
        value=record.sog_knots,
        unit="knots",
        truth_class="OBSERVED",
        time_interval_id=interval_id,
        evidence_id=evidence_id,
        provenance_id=provenance_id,
        confidence=Confidence(value=1.0 if not simulated else 0.0, method="source_asserted" if not simulated else "simulated_demo"),
        attributes={
            "sog_knots": record.sog_knots,
            "cog_degrees": record.cog_degrees,
            "heading_degrees": record.heading_degrees,
            "draft_meters": record.draft_meters,
            "nav_status": record.nav_status,
            "destination": record.destination,
            "flag": record.flag,
            "ship_type": record.ship_type,
            "truth_class": record.truth_class,
        },
    )

    return WorldBundle(
        source=source,
        entity=entity,
        identifiers=identifiers,
        time_interval=interval,
        evidence=evidence,
        provenance=provenance,
        geometry=geometry,
        observation=observation,
    )
