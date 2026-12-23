import json
import os
import unittest
from datetime import UTC, datetime
from unittest.mock import patch
from app import main, planedata


class FallbackTests(unittest.TestCase):
    def setUp(self):
        self.now = datetime.now(UTC)
        self.stamp = int(self.now.timestamp()) - 10
        self.row = ["abcdef", "TEST", "X", self.stamp, self.stamp, 77, 13, 9100, False,
                    221, 160, 1, None, 9120, None, False, 0, "VT-TEST", "A320"]
        main._clear_aircraft_api_cache()
        self.addCleanup(main._clear_aircraft_api_cache)

    def parse(self, *rows):
        return planedata.parse_snapshot(json.dumps(dict(states=rows, attribution="test")).encode(), self.now)

    def test_invalid_positions_times_duplicates_and_ground_stations(self):
        invalid = []
        for i, v in [(3,None),(3,self.stamp-600),(3,self.stamp+500),(5,182),(6,92),(18,"TWR"),(0,"bad")]:
            vec = self.row.copy()
            vec[0] = "aaaaaa"
            vec[i] = v
            invalid.append(vec)
        rows, _ = self.parse(*invalid, self.row, self.row)
        self.assertEqual(len(rows), 1)
        state, kind = rows[0]
        self.assertEqual((state.icao24,kind,state.category), ("abcdef","A320",None))
        self.assertEqual(state.time_position.timestamp(), self.stamp)

    def test_outage_preserves_source_and_cache(self):
        with (patch.dict(os.environ, WORLDOS_PLANEDATA="true"),
              patch.object(main, "WorldRepository") as repo,
              patch.object(main, "fetch_aircraft_states", side_effect=TimeoutError()),
              patch.object(main, "fetch_adsb_lol_aircraft", return_value=[]),
              patch.object(main, "fetch_planedata", return_value=self.parse(self.row)) as fallback):
            repo.return_value.aircraft_states.return_value = []
            data = main.list_aircraft_states(limit=10)
            self.assertEqual(len(data), 1)
            self.assertEqual(data[0]["source_slug"], "planedata")
            self.assertFalse(data[0]["attributes"]["icao_type_verified"])
            self.assertEqual(data[0]["truth_class"], "OBSERVED")
            self.assertEqual(main.list_aircraft_states(min_lon=0,min_lat=0,max_lon=10,max_lat=10), [])
            self.assertEqual(fallback.call_count, 1)

    def test_provider_retry_after_blocks_further_calls(self):
        from app.ingestion import adsb_lol
        from urllib.error import HTTPError
        adsb_lol.clear_adsb_lol_cache()
        self.addCleanup(adsb_lol.clear_adsb_lol_cache)
        limited = HTTPError("https://api.adsb.lol", 429, "busy", {"Retry-After":"7200"}, None)
        with patch.object(adsb_lol, "urlopen", side_effect=limited) as fetch:
            adsb_lol._fetch_endpoint("/v2/type/A320", 1)
            self.assertGreater(adsb_lol._cooldown_until_mono, adsb_lol.time.monotonic()+7100)
            self.assertEqual(adsb_lol.fetch_adsb_lol_aircraft(), [])
            self.assertEqual(fetch.call_count, 1)
