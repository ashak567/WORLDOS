"""Deterministic tests for authorized India transit contracts and operator isolation."""
from __future__ import annotations

import os
import unittest
from datetime import UTC, datetime
from unittest.mock import patch

from app.main import transit_india_status
from app.ingestion.india_transit import (
    india_transit_status,
    parse_indian_railways_partner_payload,
    parse_iudx_bmtc_positions,
)


class IndiaTransitTests(unittest.TestCase):
    def test_unconfigured_operators_remain_unavailable_and_separate(self) -> None:
        env = {
            k: ""
            for k in (
                "WORLDOS_INDIAN_RAILWAYS_API_URL",
                "WORLDOS_INDIAN_RAILWAYS_API_KEY",
                "WORLDOS_IUDX_CLIENT_ID",
                "WORLDOS_IUDX_CLIENT_SECRET",
                "WORLDOS_IUDX_BMTC_TOKEN",
                "WORLDOS_KSRTC_API_URL",
                "WORLDOS_KSRTC_API_KEY",
            )
        }
        with patch.dict(os.environ, env, clear=False):
            report = india_transit_status()
            endpoint_report = transit_india_status()
        self.assertEqual(report["live_authorized_feeds"], 0)
        self.assertEqual(endpoint_report["country"], "IN")
        ids = [op["id"] for op in report["operators"]]
        self.assertEqual(ids, ["in-railways-cris-ntes", "in-bmtc-bengaluru", "in-ksrtc-karnataka"])
        self.assertTrue(all(op["available"] is False and op["vehicle_count"] == 0 for op in report["operators"]))
        bmtc = next(op for op in report["operators"] if op["id"] == "in-bmtc-bengaluru")
        ksrtc = next(op for op in report["operators"] if op["id"] == "in-ksrtc-karnataka")
        self.assertNotEqual(bmtc["operator"], ksrtc["operator"])
        self.assertIn("strictly separate", ksrtc["scope"].lower())

    def test_parse_iudx_bmtc_positions_normalizes_valid_records_only(self) -> None:
        now = datetime(2026, 12, 12, 12, 0, tzinfo=UTC)
        payload = {
            "results": [
                {
                    "vehicle": {"id": "KA01F1234", "label": "500D-01"},
                    "trip": {"trip_id": "BMTC_T1", "route_id": "500D"},
                    "stop_id": "STOP_SILK_BOARD",
                    "current_status": "2",
                    "position": {"latitude": 12.917, "longitude": 77.623, "bearing": 90.0},
                    "observationDateTime": "2026-12-12T11:59:50Z",
                },
                {
                    "vehicle": {"id": "INVALID_BUS"},
                    "position": {"latitude": 999.0, "longitude": 77.0},
                },
            ]
        }
        rows = parse_iudx_bmtc_positions(payload, now)
        self.assertEqual(len(rows), 1)
        self.assertEqual(rows[0]["operator"], "BMTC")
        self.assertEqual(rows[0]["route_id"], "500D")
        self.assertEqual(rows[0]["timestamp_basis"], "vehicle")

    def test_indian_railways_partner_payload_preserves_station_event_distinction(self) -> None:
        now = datetime(2026, 12, 12, 12, 0, tzinfo=UTC)
        res = parse_indian_railways_partner_payload(
            {
                "train_number": "12627",
                "train_name": "Karnataka Express",
                "running_status": "Delayed by 12 mins",
                "has_continuous_gps": False,
                "current_station_name": "KSR Bengaluru",
                "origin_station": "KSR Bengaluru",
                "destination_station": "New Delhi",
                "intermediate_stations": [
                    {
                        "station_code": "SBC",
                        "station_name": "KSR Bengaluru",
                        "state": "Karnataka",
                        "scheduled_departure": "2026-12-12T13:50:00Z",
                        "actual_departure": "2026-12-12T14:02:00Z",
                        "delay_minutes": 12,
                    }
                ],
            },
            now,
        )
        self.assertIsNotNone(res)
        self.assertEqual(res["position_basis"], "station_event_reported")
        self.assertEqual(res["stops"][0]["stop_id"], "SBC")
        self.assertIn("no synthetic coordinate interpolation", res["limitations"][0].lower())


if __name__ == "__main__":
    unittest.main()
