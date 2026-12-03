from __future__ import annotations

import unittest
from datetime import UTC, datetime, timedelta, timezone
from unittest.mock import patch

from app.ingestion.satellites import (
    SatelliteRecord,
    classify_satellite_metadata,
    filter_satellite_records,
    load_bundled_catalog,
    load_bundled_satcat_metadata,
    satellite_to_api_state,
)
from app.main import list_satellites, search_satellites_endpoint


class SatelliteApiStateTests(unittest.TestCase):
    def make_record(
        self,
        epoch: datetime,
        elements_epoch: datetime,
        *,
        norad_id: str = "12345",
        name: str = "Test Satellite",
        category: str = "Test",
        operator: str = "",
        country_code: str = "",
        country: str = "",
        mission_purpose: str = "",
        alt_km: float = 490,
        tags: tuple[str, ...] = (),
    ) -> SatelliteRecord:
        return SatelliteRecord(
            norad_id=norad_id,
            name=name,
            designator="2020-001A",
            category=category,
            operator=operator,
            launch_date="2020-01-16",
            apogee_km=alt_km + 10,
            perigee_km=max(100.0, alt_km - 10),
            inclination_deg=45,
            period_min=95,
            eccentricity=0.001,
            current_lat=10,
            current_lon=20,
            current_alt_km=alt_km,
            current_velocity_kms=7.6,
            ground_track=[],
            epoch=epoch,
            elements_epoch=elements_epoch,
            elements_retrieved_at=epoch,
            feed_status="fresh",
            country_code=country_code,
            country=country,
            mission_purpose=mission_purpose,
            ops_status="Operational",
            tags=tags,
        )

    def test_naive_element_epoch_is_treated_as_utc(self) -> None:
        record = self.make_record(
            datetime(2026, 10, 31, 12, tzinfo=UTC),
            datetime(2026, 10, 31, 10),
        )

        state = satellite_to_api_state(record)

        self.assertEqual(state["attributes"]["elements_age_hours"], 2)

    def test_aware_timestamps_with_different_offsets_are_compared_in_utc(self) -> None:
        record = self.make_record(
            datetime(2026, 10, 31, 14, tzinfo=timezone(timedelta(hours=2))),
            datetime(2026, 10, 6, 0, tzinfo=timezone(timedelta(hours=-4))),
        )

        state = satellite_to_api_state(record)

        self.assertEqual(state["attributes"]["elements_age_hours"], 608)

    def test_classify_indian_and_entertainment_satellites(self) -> None:
        gsat30 = classify_satellite_metadata("GSAT-30", "IND", 35786.0, 0.05, "PAY", "+")
        self.assertEqual(gsat30["country_code"], "IND")
        self.assertEqual(gsat30["country"], "India")
        self.assertEqual(gsat30["operator"], "ISRO / NSIL")
        self.assertIn("TV & Entertainment", gsat30["category"])
        self.assertIn("dth", gsat30["tags"])

        cartosat = classify_satellite_metadata("CARTOSAT-3", "IND", 511.0, 97.5, "PAY", "+")
        self.assertEqual(cartosat["country"], "India")
        self.assertEqual(cartosat["category"], "Earth Observation")

        navic = classify_satellite_metadata("IRNSS-1I", "IND", 35786.0, 29.0, "PAY", "+")
        self.assertEqual(navic["category"], "Navigation (NavIC)")

        directv = classify_satellite_metadata("DIRECTV 16", "US", 35786.0, 0.02, "PAY", "+")
        self.assertEqual(directv["country"], "United States")
        self.assertEqual(directv["operator"], "DirecTV")
        self.assertEqual(directv["category"], "TV & Entertainment")

        galileo = classify_satellite_metadata("GSAT0101 (GALILEO-PFM)", "EU", 23222.0, 56.0, "PAY", "+")
        self.assertEqual(galileo["country"], "European Union")
        self.assertEqual(galileo["category"], "Navigation (GNSS)")

    def test_filter_and_rank_satellites(self) -> None:
        now = datetime(2026, 12, 3, 12, tzinfo=UTC)
        records = [
            self.make_record(
                now, now,
                norad_id="44804", name="CARTOSAT-3", category="Earth Observation",
                operator="ISRO", country_code="IND", country="India",
                mission_purpose="High-resolution optical Earth imaging", alt_km=511.0,
                tags=("india", "isro", "earth observation"),
            ),
            self.make_record(
                now, now,
                norad_id="45026", name="GSAT-30", category="TV & Entertainment / Comms",
                operator="ISRO / NSIL", country_code="IND", country="India",
                mission_purpose="Direct-to-Home (DTH) television broadcasting", alt_km=35786.0,
                tags=("india", "isro", "entertainment", "tv", "dth", "geo"),
            ),
            self.make_record(
                now, now,
                norad_id="41552", name="DIRECTV 16", category="TV & Entertainment",
                operator="DirecTV", country_code="US", country="United States",
                mission_purpose="Direct-to-Home (DTH) satellite television", alt_km=35786.0,
                tags=("us", "entertainment", "tv", "dth", "geo"),
            ),
        ]

        ind_only = filter_satellite_records(records, country="India")
        self.assertEqual({r.norad_id for r in ind_only}, {"44804", "45026"})

        tv_only = filter_satellite_records(records, purpose="entertainment")
        self.assertEqual({r.norad_id for r in tv_only}, {"45026", "41552"})

        ind_tv = filter_satellite_records(records, country="India", purpose="tv")
        self.assertEqual([r.norad_id for r in ind_tv], ["45026"])

        exact_norad = filter_satellite_records(records, q="44804")
        self.assertEqual(exact_norad[0].norad_id, "44804")

        geo_only = filter_satellite_records(records, orbit_tier="GEO")
        self.assertEqual({r.norad_id for r in geo_only}, {"45026", "41552"})

    def test_bundled_catalog_and_satcat_include_indian_missions(self) -> None:
        catalog = load_bundled_catalog()
        satcat = load_bundled_satcat_metadata()
        self.assertGreater(len(catalog), 1200)
        self.assertIn("44804", satcat)
        self.assertEqual(satcat["44804"][0], "IND")
        names = {row.get("OBJECT_NAME") for row in catalog}
        self.assertIn("CARTOSAT-3", names)
        self.assertIn("ASTROSAT", names)

    def test_search_satellites_api_endpoint_offline_mocked(self) -> None:
        now = datetime(2026, 12, 3, 12, tzinfo=UTC)
        sample_records = [
            self.make_record(
                now, now,
                norad_id="45026", name="GSAT-30", category="TV & Entertainment / Comms",
                operator="ISRO / NSIL", country_code="IND", country="India",
                mission_purpose="Direct-to-Home (DTH) television broadcasting", alt_km=35786.0,
                tags=("india", "isro", "entertainment", "tv", "dth"),
            ),
            self.make_record(
                now, now,
                norad_id="40930", name="ASTROSAT", category="Space Science",
                operator="ISRO", country_code="IND", country="India",
                mission_purpose="Multi-wavelength space astronomy observatory", alt_km=650.0,
                tags=("india", "isro", "science", "astronomy"),
            ),
        ]
        with patch("app.main._get_resolved_satellites", return_value=sample_records):
            payload = search_satellites_endpoint(country="India", purpose="entertainment")
            self.assertEqual(payload["count"], 1)
            self.assertEqual(payload["satellites"][0]["attributes"]["norad_id"], "45026")
            self.assertEqual(payload["satellites"][0]["attributes"]["country"], "India")

            rows = list_satellites(country="India", q="ASTROSAT")
            self.assertEqual(len(rows), 1)
            self.assertEqual(rows[0]["attributes"]["norad_id"], "40930")


if __name__ == "__main__":
    unittest.main()
