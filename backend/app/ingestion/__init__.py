"""Explicit ingestion adapters; each maps a public source to the world contract."""
from .cameras import camera_to_world_bundle, load_authoritative_cameras
from .fires import is_saa_oceanic_false_alarm, load_authoritative_thermal_anomalies, thermal_anomaly_to_world_bundle
from .infrastructure import infrastructure_to_world_bundle, load_authoritative_infrastructure
from .live_hazards import LiveHazardFeedError, fetch_gdacs_alerts, fetch_open_natural_events, fetch_recent_earthquakes
from .live_context import LiveContextFeedError, fetch_global_climate, fetch_global_news
from .maritime import fetch_maritime_vessels, load_sample_vessels, maritime_vessel_bundle
from .natural_earth import fetch_country_boundary, parse_country_boundary
from .opensky import fetch_aircraft_states, load_sample_aircraft
from .satellites import (
    SatelliteFeedError,
    fetch_current_satellites,
    fetch_satellite_ground_track,
    filter_satellite_records,
    get_active_catalog_cache,
    load_authoritative_satellites,
    refresh_satcat_metadata_cache,
    satellite_to_api_state,
    satellite_to_world_bundle,
)
from .usgs import EarthquakeRecord, fetch_earthquake
from .world_bank import fetch_country_point, fetch_population

__all__ = [
    "EarthquakeRecord",
    "SatelliteFeedError",
    "camera_to_world_bundle",
    "fetch_aircraft_states",
    "fetch_current_satellites",
    "fetch_satellite_ground_track",
    "filter_satellite_records",
    "get_active_catalog_cache",
    "refresh_satcat_metadata_cache",
    "fetch_gdacs_alerts",
    "fetch_open_natural_events",
    "fetch_recent_earthquakes",
    "fetch_country_boundary",
    "fetch_country_point",
    "fetch_earthquake",
    "fetch_maritime_vessels",
    "fetch_population",
    "infrastructure_to_world_bundle",
    "load_sample_aircraft",
    "load_authoritative_cameras",
    "load_authoritative_infrastructure",
    "load_authoritative_satellites",
    "load_authoritative_thermal_anomalies",
    "load_sample_vessels",
    "LiveHazardFeedError",
    "LiveContextFeedError",
    "fetch_global_climate",
    "fetch_global_news",
    "maritime_vessel_bundle",
    "parse_country_boundary",
    "satellite_to_world_bundle",
    "satellite_to_api_state",
    "thermal_anomaly_to_world_bundle",
]
