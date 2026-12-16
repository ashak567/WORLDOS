"""Offline unit tests for Digitraffic Marine AIS fallback and cached EUMETSAT cloud WMS endpoints."""
from __future__ import annotations

import gzip
import json
import unittest
from datetime import UTC, datetime
from unittest.mock import MagicMock, patch

from app.ingestion.clouds import clear_cloud_cache, get_cached_cloud_frames, get_cached_cloud_image_png
from app.ingestion.maritime import (
    clear_maritime_live_cache,
    fetch_digitraffic_marine_vessels,
    fetch_maritime_vessels,
    load_sample_vessels,
    maritime_vessel_bundle,
)
from app.main import ingest_maritime_vessels, list_maritime_vessels, list_weather_cloud_frames


class TestLiveFeedFallbacks(unittest.TestCase):
    def setUp(self) -> None:
        clear_maritime_live_cache()
        clear_cloud_cache()

    def tearDown(self) -> None:
        clear_maritime_live_cache()
        clear_cloud_cache()

    def test_digitraffic_marine_ais_fallback_returns_observed_vessels(self) -> None:
        locations = {
            "type": "FeatureCollection",
            "features": [
                {
                    "mmsi": 230992680,
                    "type": "Feature",
                    "geometry": {"type": "Point", "coordinates": [20.2977, 60.1171]},
                    "properties": {
                        "mmsi": 230992680,
                        "sog": 12.4,
                        "cog": 260.7,
                        "navStat": 0,
                        "heading": 260,
                        "timestampExternal": 1797410957109,
                    },
                }
            ],
        }
        vessels_meta = [
            {
                "mmsi": 230992680,
                "name": "FINNMAID",
                "callSign": "OJNA",
                "destination": "HELSINKI",
                "draught": 71,
                "imo": 9319466,
                "shipType": 60,
            }
        ]

        def _fake_urlopen(req, timeout=5.0):
            resp = MagicMock()
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = False
            resp.headers = {"Content-Encoding": "gzip"}
            if "/locations" in req.full_url:
                resp.read.return_value = gzip.compress(json.dumps(locations).encode("utf-8"))
            else:
                resp.read.return_value = gzip.compress(json.dumps(vessels_meta).encode("utf-8"))
            return resp

        mock_settings = MagicMock()
        mock_settings.is_configured = False
        mock_settings.api_key = None

        with (
            patch("app.ingestion.maritime.get_aisstream_settings", return_value=mock_settings),
            patch("app.ingestion.maritime.urlopen", side_effect=_fake_urlopen),
            patch("app.main.WorldRepository") as mock_repo_cls,
        ):
            mock_repo_cls.return_value.maritime_vessels.return_value = []
            records = fetch_maritime_vessels()
            self.assertEqual(len(records), 1)
            self.assertEqual(records[0].truth_class, "OBSERVED")
            self.assertEqual(records[0].name, "FINNMAID")
            self.assertEqual(records[0].source_slug, "fi-digitraffic-ais")

            api_rows = list_maritime_vessels(limit=10)
            self.assertEqual(len(api_rows), 1)
            self.assertEqual(api_rows[0]["truth_class"], "OBSERVED")
            self.assertEqual(api_rows[0]["source_slug"], "fi-digitraffic-ais")

            # Outside Digitraffic bbox must NOT fabricate simulated fallback vessels when live AIS is up
            outside_rows = list_maritime_vessels(min_lon=70.0, min_lat=10.0, max_lon=85.0, max_lat=25.0, limit=10)
            self.assertEqual(outside_rows, [])

    def test_ingest_maritime_never_persists_simulated_fallback(self) -> None:
        simulated = load_sample_vessels()
        bundle = maritime_vessel_bundle(simulated[0], datetime.now(UTC))
        self.assertEqual(bundle.observation.attributes["truth_class"], "SIMULATED")
        self.assertEqual(bundle.source.slug, "worldos-sample-vessels")

        with (
            patch("app.main.fetch_maritime_vessels", return_value=simulated),
            patch("app.main.WorldRepository") as mock_repo_cls,
        ):
            res = ingest_maritime_vessels()
            self.assertEqual(res["records_fetched"], 0)
            self.assertEqual(res["records_persisted"], 0)
            mock_repo_cls.return_value.ingest.assert_not_called()

    def test_cloud_capabilities_and_png_proxy_cache(self) -> None:
        sample_xml = b"""<?xml version="1.0" encoding="UTF-8"?>
<WMS_Capabilities version="1.3.0">
  <Capability>
    <Layer>
      <Layer>
        <Name>worldcloudmap_ir108</Name>
        <Dimension name="time" units="ISO8601" default="2026-12-16T08:00:00.000Z">2026-12-16T05:00:00.000Z/2026-12-16T08:00:00.000Z/PT1H</Dimension>
      </Layer>
    </Layer>
  </Capability>
</WMS_Capabilities>"""
        fake_png = b"\x89PNG\r\n\x1a\nfakepayload"

        def _fake_urlopen(req, timeout=30.0):
            resp = MagicMock()
            resp.__enter__.return_value = resp
            resp.__exit__.return_value = False
            resp.read.return_value = sample_xml if "GetCapabilities" in req.full_url else fake_png
            return resp

        with patch("app.ingestion.clouds.urlopen", side_effect=_fake_urlopen) as mock_open:
            frames = list_weather_cloud_frames()["frames"]
            self.assertEqual(len(frames), 3)
            self.assertEqual(frames[-1]["utcIso"], "2026-12-16T08:00:00.000Z")
            # Second call hits memory cache
            self.assertEqual(len(get_cached_cloud_frames()), 3)
            self.assertEqual(mock_open.call_count, 1)

            png = get_cached_cloud_image_png("2026-12-16T08:00:00.000Z")
            self.assertTrue(png.startswith(b"\x89PNG"))
            # Second PNG call hits cache
            _ = get_cached_cloud_image_png("2026-12-16T08:00:00Z")
            self.assertEqual(mock_open.call_count, 2)


if __name__ == "__main__":
    unittest.main()
