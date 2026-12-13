"""Tests for evidence-aware ICAO24-to-ICAO Doc 8643 aircraft type metadata attribution."""
from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path

from app.ingestion.aircraft_type_registry import resolve_aircraft_type_metadata


class TestAircraftTypeRegistry(unittest.TestCase):
    def test_simulated_flights_never_resolve_real_hex(self) -> None:
        meta = resolve_aircraft_type_metadata(icao24="600002", truth_class="SIMULATED", category=4)
        self.assertIsNone(meta["icao_type_designator"])
        self.assertFalse(meta["icao_type_verified"])
        self.assertEqual(meta["icao_type_truth_class"], "SIMULATED")
        self.assertEqual(meta["icao_type_status"], "SIMULATED_FEED")

    def test_mictronics_lookup_is_attributed_but_never_auto_verified(self) -> None:
        # 600002 -> EK-YRA A320; 600005 -> EK73792 B738 in bundled Mictronics ODC-By DB
        a320 = resolve_aircraft_type_metadata(icao24="600002", truth_class="OBSERVED", category=4)
        self.assertEqual(a320["icao_type_designator"], "A320")
        self.assertEqual(a320["icao_type_registration"], "EK-YRA")
        self.assertFalse(a320["icao_type_verified"])
        self.assertEqual(a320["icao_type_truth_class"], "INFERRED")
        self.assertEqual(a320["icao_type_status"], "COMMUNITY_UNVERIFIED")
        self.assertIn("ODC-By", a320["icao_type_source"])
        self.assertFalse(a320["icao_type_conflict"])

        b738 = resolve_aircraft_type_metadata(icao24="600005", truth_class="OBSERVED", category=4)
        self.assertEqual(b738["icao_type_designator"], "B738")
        self.assertFalse(b738["icao_type_verified"])

    def test_non_aircraft_ground_codes_are_excluded(self) -> None:
        # faa640 -> TWR ground tower in Mictronics
        twr = resolve_aircraft_type_metadata(icao24="faa640", truth_class="OBSERVED", category=12)
        self.assertIsNone(twr["icao_type_designator"])
        self.assertFalse(twr["icao_type_verified"])

    def test_rotorcraft_category_conflict_blocks_fixed_wing_type(self) -> None:
        conflict = resolve_aircraft_type_metadata(icao24="600002", truth_class="OBSERVED", category=8)
        self.assertIsNone(conflict["icao_type_designator"])
        self.assertFalse(conflict["icao_type_verified"])
        self.assertTrue(conflict["icao_type_conflict"])
        self.assertEqual(conflict["icao_type_status"], "CATEGORY_CONFLICT")

    def test_authoritative_registry_verifies_exact_match_and_flags_conflict(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            auth_path = Path(td) / "auth.json"
            auth_path.write_text(
                json.dumps(
                    [
                        {
                            "icao24": "600002",
                            "icao_type_designator": "A320",
                            "model_name": "Airbus A320-214",
                            "source": "CAA Airworthiness Register",
                            "evidence_locator": "https://caa.example/reg/EK-YRA",
                        },
                        {
                            "icao24": "600005",
                            "icao_type_designator": "A320",  # disagrees with Mictronics B738
                            "source": "CAA Airworthiness Register",
                            "evidence_locator": "https://caa.example/reg/EK73792",
                        },
                    ]
                ),
                encoding="utf-8",
            )
            verified = resolve_aircraft_type_metadata(
                icao24="600002", truth_class="OBSERVED", category=4, authoritative_path=auth_path
            )
            self.assertEqual(verified["icao_type_designator"], "A320")
            self.assertTrue(verified["icao_type_verified"])
            self.assertEqual(verified["icao_type_truth_class"], "OBSERVED")
            self.assertEqual(verified["icao_type_status"], "VERIFIED")
            self.assertFalse(verified["icao_type_conflict"])

            disagreement = resolve_aircraft_type_metadata(
                icao24="600005", truth_class="OBSERVED", category=4, authoritative_path=auth_path
            )
            self.assertIsNone(disagreement["icao_type_designator"])
            self.assertFalse(disagreement["icao_type_verified"])
            self.assertTrue(disagreement["icao_type_conflict"])
            self.assertEqual(disagreement["icao_type_status"], "CONFLICT")

    def test_main_enrichment_populates_community_attribution_only(self) -> None:
        from app.main import _enrich_aircraft_payload

        rec = {
            "entity_id": "test-1",
            "truth_class": "OBSERVED",
            "latitude": 40.0,
            "longitude": 44.0,
            "attributes": {"icao24": "600002", "callsign": "EXV101", "category": 4},
        }
        enriched = _enrich_aircraft_payload(rec)
        attr = enriched["attributes"]
        self.assertEqual(attr["icao_type_designator"], "A320")
        self.assertFalse(attr["icao_type_verified"])
        self.assertEqual(attr["icao_type_status"], "COMMUNITY_UNVERIFIED")

        sim_rec = {
            "entity_id": "sim-1",
            "truth_class": "SIMULATED",
            "latitude": 51.4,
            "longitude": -0.4,
            "attributes": {"icao24": "600002", "callsign": "BAW186", "category": 1},
        }
        sim_enriched = _enrich_aircraft_payload(sim_rec)
        self.assertIsNone(sim_enriched["attributes"]["icao_type_designator"])
        self.assertFalse(sim_enriched["attributes"]["icao_type_verified"])
        self.assertEqual(sim_enriched["attributes"]["icao_type_status"], "SIMULATED_FEED")


if __name__ == "__main__":
    unittest.main()
