"""Regression tests for non-blocking aircraft API caching, SQL cutoffs, and OpenSky cooldowns."""
from __future__ import annotations

import io
import json
import time
import unittest
from datetime import UTC, datetime
from unittest.mock import MagicMock, patch
from urllib.error import URLError

from app.ingestion.opensky import (
    OPENSKY_STATES_URL,
    OpenSkyConnectionError,
    OpenSkyTokenManager,
    _cached_aircraft_states,  # noqa: F401
    fetch_aircraft_states,
    set_cached_aircraft_states,
)
from app.main import _clear_aircraft_api_cache, list_aircraft_states


def _clear_opensky_global_cache() -> None:
    import app.ingestion.opensky as opensky_mod

    opensky_mod._cached_aircraft_states = None
    opensky_mod._anon_cooldown_until = 0.0


class TestAircraftApiResilience(unittest.TestCase):
    def setUp(self) -> None:
        _clear_opensky_global_cache()
        _clear_aircraft_api_cache()

    def tearDown(self) -> None:
        _clear_opensky_global_cache()
        _clear_aircraft_api_cache()

    def test_token_manager_cooldown_prevents_repeated_stalls(self) -> None:
        settings = MagicMock()
        settings.is_configured = True
        settings.client_id = "cid"
        settings.client_secret.get_secret_value.return_value = "secret"

        mgr = OpenSkyTokenManager(settings=settings)
        with patch("app.ingestion.opensky.urlopen", side_effect=URLError("timed out")) as mock_open:
            with self.assertRaises(OpenSkyConnectionError):
                mgr.get_token(timeout=0.6)
            first_calls = mock_open.call_count
            self.assertEqual(first_calls, 1)

            t0 = time.perf_counter()
            with self.assertRaises(OpenSkyConnectionError):
                mgr.get_token(timeout=5.0)
            elapsed = time.perf_counter() - t0
            self.assertLess(elapsed, 0.1)
            self.assertEqual(mock_open.call_count, 1)

    def test_anonymous_fallback_only_when_opted_in(self) -> None:
        mgr = MagicMock(spec=OpenSkyTokenManager)
        mgr.get_token.side_effect = OpenSkyConnectionError("token unreachable")

        with self.assertRaises(OpenSkyConnectionError):
            fetch_aircraft_states(token_manager=mgr, allow_anonymous_fallback=False)

        payload = {
            "time": 1700000000,
            "states": [
                [
                    "e49200", "GLO1024 ", "Brazil", 1700000000, 1700000000,
                    -46.33, -23.96, 8500.0, False, 210.0, 180.0, 0.0, None, 8600.0,
                    "1234", False, 0, 4,
                ]
            ],
        }
        fake_resp = MagicMock()
        fake_resp.__enter__.return_value = fake_resp
        fake_resp.__exit__.return_value = False
        fake_resp.read.return_value = json.dumps(payload).encode("utf-8")

        with patch("app.ingestion.opensky.urlopen", return_value=fake_resp) as mock_open:
            records = fetch_aircraft_states(token_manager=mgr, allow_anonymous_fallback=True)
            self.assertEqual(len(records), 1)
            self.assertEqual(records[0].icao24, "e49200")
            self.assertEqual(records[0].locator, OPENSKY_STATES_URL)
            req = mock_open.call_args.args[0]
            self.assertNotIn("Authorization", req.headers)

    def test_list_aircraft_states_caches_and_filters_bbox(self) -> None:
        now_iso = datetime.now(UTC).isoformat()
        sample_db = []
        for idx in range(12):
            in_santos = idx == 0
            sample_db.append(
                {
                    "id": f"obs-{idx}",
                    "observation_id": f"obs-{idx}",
                    "entity_id": f"ent-{idx}",
                    "canonical_name": f"AC{idx}",
                    "measure": "aircraft.state",
                    "value": 9000.0,
                    "unit": "meters",
                    "truth_class": "OBSERVED",
                    "observed_at": now_iso,
                    "longitude": -46.33 if in_santos else 0.5 + idx,
                    "latitude": -23.96 if in_santos else 51.5,
                    "geometry": {"type": "Point", "coordinates": [-46.33 if in_santos else 0.5 + idx, -23.96 if in_santos else 51.5]},
                    "evidence_locator": "https://opensky-network.org/api/states/all",
                    "evidence_content_hash": "hash",
                    "source_slug": "opensky-network",
                    "source_name": "OpenSky Network",
                    "confidence": 1.0,
                    "attributes": {"icao24": f"60000{idx % 10}", "callsign": f"TST{idx}", "category": 4},
                }
            )

        with patch("app.main.WorldRepository") as mock_repo_cls:
            mock_repo_cls.return_value.aircraft_states.return_value = sample_db
            all_rows = list_aircraft_states(limit=100)
            self.assertEqual(len(all_rows), 12)
            self.assertEqual(mock_repo_cls.return_value.aircraft_states.call_count, 1)

            santos_rows = list_aircraft_states(min_lon=-47.0, min_lat=-24.5, max_lon=-45.5, max_lat=-23.0, limit=50)
            self.assertEqual(len(santos_rows), 1)
            self.assertEqual(santos_rows[0]["canonical_name"], "AC0")
            # Served from process cache without second DB query
            self.assertEqual(mock_repo_cls.return_value.aircraft_states.call_count, 1)

    def test_list_aircraft_states_never_blocks_on_db_and_opensky_failure(self) -> None:
        mock_settings = MagicMock()
        mock_settings.is_configured = True
        with (
            patch("app.main.WorldRepository") as mock_repo_cls,
            patch("app.main.get_opensky_settings", return_value=mock_settings),
            patch("app.main.fetch_aircraft_states", side_effect=OpenSkyConnectionError("timed out")),
            patch("app.main.fetch_adsb_lol_aircraft", return_value=[]),
            patch("app.main.fetch_planedata", return_value=([], "")),
        ):
            mock_repo_cls.return_value.aircraft_states.side_effect = RuntimeError("statement timeout")
            t0 = time.perf_counter()
            rows = list_aircraft_states(limit=5)
            elapsed = time.perf_counter() - t0
            self.assertLess(elapsed, 0.5)
            self.assertEqual(len(rows), 5)
            self.assertTrue(all(r.get("truth_class") == "SIMULATED" for r in rows))

    def test_list_aircraft_states_falls_back_to_adsb_lol_observed_when_opensky_times_out(self) -> None:
        from app.ingestion.adsb_lol import clear_adsb_lol_cache, fetch_adsb_lol_aircraft

        clear_adsb_lol_cache()
        mock_settings = MagicMock()
        mock_settings.is_configured = True
        sample_payload = {
            "now": int(time.time() * 1000),
            "ac": [
                {
                    "hex": "800456",
                    "flight": "IGO214  ",
                    "t": "A320",
                    "r": "VT-IJA",
                    "lat": 17.24,
                    "lon": 78.43,
                    "alt_baro": 34000,
                    "gs": 452.0,
                    "track": 122.0,
                    "seen_pos": 2.0,
                    "category": "A3",
                }
            ],
        }
        fake_resp = MagicMock()
        fake_resp.__enter__.return_value = fake_resp
        fake_resp.__exit__.return_value = False
        fake_resp.read.return_value = json.dumps(sample_payload).encode("utf-8")
        fake_resp.headers = {"x-ratelimit-remaining": "420", "x-ratelimit-reset": "3600"}

        with (
            patch("app.main.WorldRepository") as mock_repo_cls,
            patch("app.main.get_opensky_settings", return_value=mock_settings),
            patch("app.main.fetch_aircraft_states", side_effect=OpenSkyConnectionError("timed out")),
            patch("app.ingestion.adsb_lol.urlopen", return_value=fake_resp),
        ):
            mock_repo_cls.return_value.aircraft_states.return_value = []
            rows = list_aircraft_states(limit=10)
            self.assertEqual(len(rows), 1)
            row = rows[0]
            self.assertEqual(row["truth_class"], "OBSERVED")
            self.assertEqual(row["source_slug"], "adsb-lol")
            self.assertEqual(row["attributes"]["icao_type_designator"], "A320")
            self.assertFalse(row["attributes"]["icao_type_verified"])
            self.assertEqual(row["attributes"]["icao_type_truth_class"], "INFERRED")
            # Second call reuses process cache cleanly
            self.assertEqual(len(fetch_adsb_lol_aircraft()), 1)
        clear_adsb_lol_cache()


if __name__ == "__main__":
    unittest.main()
