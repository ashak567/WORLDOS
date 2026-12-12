"""Deterministic tests for unified transport journey resolution across trains, buses, and ships."""
from __future__ import annotations

import io
import json
import unittest
import zipfile
from datetime import UTC, datetime
from unittest.mock import MagicMock

from fastapi import HTTPException

from app.main import transport_journey
from app.transport_journey import (
    resolve_fintraffic_train_journey,
    resolve_malaysia_gtfs_journey,
    resolve_ship_journey,
)


def _gtfs_zip_bytes() -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("routes.txt", "route_id,route_short_name,route_long_name\nR1,T100,KL Sentral - Batu Caves\n")
        zf.writestr("trips.txt", "route_id,service_id,trip_id,trip_headsign\nR1,DAILY,TRIP_MY_1,Batu Caves\n")
        zf.writestr(
            "stops.txt",
            "stop_id,stop_name,stop_lat,stop_lon\nS1,KL Sentral,3.134,101.686\nS2,Bank Negara,3.155,101.693\nS3,Batu Caves,3.237,101.683\n",
        )
        zf.writestr(
            "stop_times.txt",
            "trip_id,arrival_time,departure_time,stop_id,stop_sequence\n"
            "TRIP_MY_1,08:00:00,08:05:00,S1,1\n"
            "TRIP_MY_1,08:15:00,08:16:00,S2,2\n"
            "TRIP_MY_1,24:30:00,24:30:00,S3,3\n",
        )
    return buf.getvalue()


class TransportJourneyTests(unittest.TestCase):
    def test_fintraffic_train_journey_joins_timetable_and_preserves_unknowns(self) -> None:
        stations_payload = json.dumps([
            {"stationShortCode": "HKI", "stationName": "Helsinki Central", "latitude": 60.171, "longitude": 24.941, "countryCode": "FI"},
            {"stationShortCode": "TPE", "stationName": "Tampere", "latitude": 61.498, "longitude": 23.773, "countryCode": "FI"},
            {"stationShortCode": "OUL", "stationName": "Oulu", "latitude": 65.011, "longitude": 25.483, "countryCode": "FI"},
        ]).encode("utf-8")
        train_payload = json.dumps([
            {
                "trainNumber": 27,
                "trainType": "IC",
                "trainCategory": "Long-distance",
                "commuterLineID": "",
                "operatorShortCode": "vr",
                "runningCurrently": True,
                "cancelled": False,
                "timeTableRows": [
                    {
                        "stationShortCode": "HKI",
                        "type": "DEPARTURE",
                        "commercialStop": True,
                        "commercialTrack": "7",
                        "scheduledTime": "2026-12-12T10:00:00.000Z",
                        "actualTime": "2026-12-12T10:02:00.000Z",
                        "differenceInMinutes": 2,
                        "cancelled": False,
                    },
                    {
                        "stationShortCode": "TPE",
                        "type": "ARRIVAL",
                        "commercialStop": True,
                        "commercialTrack": "2",
                        "scheduledTime": "2026-12-12T11:30:00.000Z",
                        "liveEstimateTime": "2026-12-12T11:36:00.000Z",
                        "differenceInMinutes": 6,
                        "cancelled": False,
                    },
                    {
                        "stationShortCode": "OUL",
                        "type": "ARRIVAL",
                        "commercialStop": True,
                        "commercialTrack": "1",
                        "scheduledTime": "2026-12-12T15:30:00.000Z",
                        "cancelled": False,
                    },
                ],
            }
        ]).encode("utf-8")

        def fake_fetch(url: str) -> bytes:
            if "metadata/stations" in url:
                return stations_payload
            return train_payload

        vehicle = {
            "id": "fi-digitraffic:27",
            "feed_id": "fi-digitraffic",
            "mode": "train",
            "vehicle_id": "27",
            "route_id": "IC27",
            "trip_id": "27_20261212",
            "latitude": 61.1,
            "longitude": 24.2,
            "observed_at": "2026-12-12T11:10:00+00:00",
            "retrieved_at": "2026-12-12T11:10:15+00:00",
            "timestamp_basis": "feed_header",
            "freshness": "partial",
            "truth_class": "OBSERVED",
        }
        journey = resolve_fintraffic_train_journey(vehicle, fetcher=fake_fetch)
        self.assertEqual(journey.origin, "Helsinki Central")
        self.assertEqual(journey.destination, "Oulu")
        self.assertEqual(journey.service_number, "IC 27")
        self.assertEqual(journey.journey_status, "delayed")
        self.assertEqual([s.status for s in journey.stops], ["completed", "delayed", "upcoming"])
        self.assertIn("per_vehicle_gps_fix_timestamp", journey.unknown_fields)
        self.assertIn("actual_arrival_pending", journey.unknown_fields)

    def test_malaysia_gtfs_static_join_and_missing_trip_never_fabricates(self) -> None:
        zip_bytes = _gtfs_zip_bytes()
        vehicle = {
            "id": "my-rapid-kl:BUS42",
            "feed_id": "my-rapid-kl",
            "mode": "bus",
            "vehicle_id": "BUS42",
            "route_id": "R1",
            "trip_id": "TRIP_MY_1",
            "latitude": 3.14,
            "longitude": 101.69,
            "observed_at": "2026-12-12T01:00:00+00:00",
            "retrieved_at": "2026-12-12T01:00:10+00:00",
            "timestamp_basis": "vehicle",
            "freshness": "fresh",
            "truth_class": "OBSERVED",
        }
        journey = resolve_malaysia_gtfs_journey(vehicle, fetcher=lambda _u: zip_bytes)
        self.assertEqual(journey.origin, "KL Sentral")
        self.assertEqual(journey.destination, "Batu Caves")
        self.assertEqual(len(journey.stops), 3)
        self.assertEqual(journey.stops[2].status, "unknown")
        self.assertIsNone(journey.actual_arrival)
        self.assertIn("actual_arrival", journey.unknown_fields)

        missing_trip = {**vehicle, "trip_id": "UNMATCHED_TRIP"}
        unmatched = resolve_malaysia_gtfs_journey(missing_trip, fetcher=lambda _u: zip_bytes)
        self.assertEqual(unmatched.stops, [])
        self.assertIsNone(unmatched.origin)
        self.assertIn("stops", unmatched.unknown_fields)

    def test_ship_journey_preserves_observed_ais_and_marks_port_unknowns(self) -> None:
        row = {
            "entity_id": "00edd4b4-7e1f-5055-863f-b49fbcdd1687",
            "canonical_name": "ZIM VIRGINIA",
            "truth_class": "OBSERVED",
            "observed_at": "2026-12-11T09:38:30+00:00",
            "latitude": 40.67,
            "longitude": -74.14,
            "source_name": "AISStream Live AIS",
            "evidence_locator": "ais://aisstream.io/vessel/428002000",
            "attributes": {
                "mmsi": "428002000",
                "imo": "9231808",
                "flag": "Israel",
                "ship_type": "Cargo",
                "sog_knots": 14.0,
                "cog_degrees": 120.0,
                "destination": "NEWARK",
                "eta": "2026-12-14T08:00:00Z",
                "nav_status": "Under way using engine",
            },
        }
        track = [{"observed_at": datetime(2026, 12, 11, 8, 0, tzinfo=UTC), "latitude": 40.5, "longitude": -74.0, "attributes": {"sog_knots": 13.5}}]
        journey = resolve_ship_journey(row, track)
        self.assertEqual(journey.destination, "NEWARK")
        self.assertIsNone(journey.origin)
        self.assertEqual(journey.stops, [])
        self.assertEqual(len(journey.observed_track), 1)
        self.assertIn("intermediate_port_calls", journey.unknown_fields)

    def test_transport_journey_endpoint_returns_404_for_missing_entity(self) -> None:
        from unittest.mock import patch

        repo = MagicMock()
        repo.transit_feed_cache.return_value = {}
        repo.maritime_vessel.return_value = None
        with patch("app.storage.WorldRepository", return_value=repo):
            with self.assertRaises(HTTPException) as ctx:
                transport_journey(mode="ship", id="nonexistent-vessel-999")
        self.assertEqual(ctx.exception.status_code, 404)


if __name__ == "__main__":
    unittest.main()
