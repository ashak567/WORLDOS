"""Bounded OpenStreetMap transit infrastructure and operator feed catalog."""
from __future__ import annotations

import json
from datetime import UTC, datetime
from urllib.parse import urlencode
from urllib.request import Request, urlopen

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


def realtime_feed_catalog() -> dict:
    """No realtime feed is bundled: an operator's licensed URL and policy are required."""
    return {
        "status": "unavailable",
        "feeds": [],
        "message": "No operator-authorized GTFS-Realtime vehicle-position feeds are configured. Infrastructure coverage does not imply live vehicle tracking.",
        "supported_format": "GTFS-Realtime VehiclePositions (operator feed required)",
        "credentials": "Configure credentials server-side only after confirming operator terms and rate limits.",
        "as_of": datetime.now(UTC).isoformat(),
    }
