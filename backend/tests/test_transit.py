from __future__ import annotations

import unittest
from datetime import UTC, datetime

from app.transit import fetch_transit_infrastructure, parse_overpass, realtime_feed_catalog


class TransitTests(unittest.TestCase):
    def test_parse_overpass_keeps_station_stop_and_rail_geometry_with_provenance(self):
        now = datetime(2026, 12, 11, tzinfo=UTC)
        result = parse_overpass({"elements": [
            {"type": "node", "id": 1, "lat": 10, "lon": 20, "tags": {"railway": "station", "name": "Central"}},
            {"type": "node", "id": 2, "lat": 11, "lon": 21, "tags": {"highway": "bus_stop"}},
            {"type": "way", "id": 3, "center": {"lat": 12, "lon": 22}, "geometry": [{"lat": 12, "lon": 22}, {"lat": 13, "lon": 23}], "tags": {"railway": "rail"}},
            {"type": "node", "id": 4, "lat": 91, "lon": 20, "tags": {"railway": "station"}},
        ]}, now)
        self.assertEqual([f["properties"]["kind"] for f in result["features"]], ["railway", "bus_stop", "railway_track"])
        self.assertEqual(result["features"][2]["geometry"]["type"], "LineString")
        self.assertEqual(result["features"][0]["properties"]["source_url"], "https://www.openstreetmap.org/node/1")
        self.assertEqual(result["retrieved_at"], now.isoformat())

    def test_realtime_catalog_does_not_claim_positions_without_a_snapshot(self):
        catalog = realtime_feed_catalog()
        self.assertEqual(catalog["status"], "unavailable")
        self.assertEqual(len(catalog["feeds"]), 4)
        self.assertEqual(catalog["vehicles"], [])
        self.assertTrue(all(feed["status"] == "unavailable" for feed in catalog["feeds"]))
        self.assertTrue(all(feed["latest_observed_at"] is None for feed in catalog["feeds"]))

    def test_overpass_request_must_be_a_small_valid_viewport(self):
        with self.assertRaisesRegex(ValueError, "no larger than 2"):
            fetch_transit_infrastructure(-3, 0, 0, 1)
        with self.assertRaisesRegex(ValueError, "invalid bounding box"):
            fetch_transit_infrastructure(1, 0, 0, 1)


if __name__ == "__main__":
    unittest.main()
