"""Synthetic protobuf fixtures only; no upstream requests in this suite."""
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta
from io import BytesIO
import gzip
import hashlib
import os
from pathlib import Path
import unittest
from unittest.mock import MagicMock, patch
from urllib.error import HTTPError
from uuid import uuid4

from fastapi.testclient import TestClient
from google.transit import gtfs_realtime_pb2 as gtfs

from app.ingestion.gtfs_realtime import FEEDS, EXPIRE_SECONDS, MAX_BYTES, fetch_vehicle_feed, parse_vehicle_feed, vehicle_bundle
from app.transit import realtime_feed_catalog, refresh_transit_feeds, retry_delay

NOW = datetime(2026, 12, 11, 9, tzinfo=UTC)


def fixture(*, timestamp=True, latitude=3.14, longitude=101.69, age=10):
    message = gtfs.FeedMessage()
    message.header.gtfs_realtime_version = '2.0'
    message.header.timestamp = int(NOW.timestamp())
    entity = message.entity.add(id='synthetic-entity')
    vehicle = entity.vehicle
    vehicle.vehicle.id = 'synthetic-vehicle'
    vehicle.trip.route_id = 'synthetic-route'
    vehicle.trip.trip_id = 'synthetic-trip'
    vehicle.position.latitude = latitude
    vehicle.position.longitude = longitude
    vehicle.position.speed = 0  # Zero is valid and must remain distinct from missing.
    if timestamp:
        vehicle.timestamp = int(NOW.timestamp()) - age
    return message


def snapshot(message=None, error=None):
    return {'payload': (message or fixture()).SerializeToString(), 'retrieved_at': NOW, 'error': error}


class GTFSRealtimeTests(unittest.TestCase):
    def test_batch_ingest_reuses_connection_and_isolates_each_fact(self):
        from app.storage import WorldRepository
        repo = WorldRepository('postgresql://unused')
        connection = MagicMock()
        opened = []

        @contextmanager
        def one_connection():
            opened.append(connection)
            yield connection

        with patch.object(repo, '_connection', side_effect=one_connection), patch.object(repo, 'ingest') as ingest:
            self.assertEqual(repo.ingest_many(['first', 'second']), 2)

        self.assertEqual(opened, [connection])
        self.assertEqual(connection.transaction.call_count, 2)
        self.assertEqual([call.kwargs['connection'] for call in ingest.call_args_list], [connection, connection])

    def test_raw_evidence_and_idempotent_world_bundle(self):
        message = fixture()
        raw = message.SerializeToString()
        records, stats = parse_vehicle_feed(raw, FEEDS[2], NOW)
        self.assertEqual(stats['rejected'], 0)
        record = records[0]
        self.assertEqual(record.speed_mps, 0)
        self.assertIsNone(record.bearing)
        self.assertEqual(record.timestamp_basis, 'vehicle')
        self.assertEqual(record.evidence_content_hash, hashlib.sha256(message.SerializeToString(deterministic=True)).hexdigest())
        bundle = vehicle_bundle(record)
        self.assertEqual(bundle.observation.id, vehicle_bundle(record).observation.id)
        self.assertEqual(bundle.geometry.evidence_id, bundle.evidence.id)
        self.assertEqual(bundle.geometry.geojson['coordinates'], [record.longitude, record.latitude])
        self.assertEqual(bundle.observation.measure, 'transit.vehicle_position')
        import base64
        self.assertEqual(base64.b64decode(bundle.evidence.excerpt), message.SerializeToString(deterministic=True))
        other, _ = parse_vehicle_feed(raw, FEEDS[3], NOW)
        self.assertNotEqual(other[0].entity_id, record.entity_id)

    def test_missing_vehicle_timestamp_is_explicitly_partial_not_retrieval_time(self):
        result = realtime_feed_catalog({FEEDS[0].id: snapshot(fixture(timestamp=False))}, now=NOW + timedelta(seconds=20))
        self.assertEqual(result['vehicles'][0]['timestamp_basis'], 'feed_header')
        self.assertEqual(result['vehicles'][0]['freshness'], 'partial')
        self.assertEqual(datetime.fromisoformat(result['vehicles'][0]['observed_at']), NOW)
        self.assertEqual(result['feeds'][0]['unknown_fix_time_count'], 1)
        message = fixture(timestamp=False)
        message.header.ClearField('timestamp')
        records, stats = parse_vehicle_feed(message.SerializeToString(), FEEDS[0], NOW)
        self.assertEqual(records, [])
        self.assertEqual(stats['rejected'], 1)

    def test_invalid_positions_and_future_times_do_not_become_markers(self):
        for lat, lon in [(91, 101), (3, 181), (float('nan'), 101), (0, 0)]:
            records, stats = parse_vehicle_feed(fixture(latitude=lat, longitude=lon).SerializeToString(), FEEDS[2], NOW)
            self.assertFalse(records)
            self.assertEqual(stats['rejected'], 1)
        self.assertFalse(parse_vehicle_feed(fixture(age=-121).SerializeToString(), FEEDS[2], NOW)[0])
        message = fixture()
        message.entity[0].vehicle.ClearField('position')
        self.assertFalse(parse_vehicle_feed(message.SerializeToString(), FEEDS[2], NOW)[0])

    def test_full_snapshot_removes_missing_deleted_and_expired_vehicles(self):
        current = realtime_feed_catalog({FEEDS[2].id: snapshot()}, now=NOW)
        self.assertEqual(len(current['vehicles']), 1)
        stale = realtime_feed_catalog({FEEDS[2].id: snapshot()}, now=NOW + timedelta(seconds=200))
        self.assertEqual(stale['vehicles'][0]['freshness'], 'stale')
        expired = realtime_feed_catalog({FEEDS[2].id: snapshot()}, now=NOW + timedelta(seconds=EXPIRE_SECONDS + 1))
        self.assertFalse(expired['vehicles'])
        message = fixture()
        message.ClearField('entity')
        empty = realtime_feed_catalog({FEEDS[2].id: snapshot(message)}, now=NOW)
        self.assertFalse(empty['vehicles'])
        message = fixture()
        message.entity[0].is_deleted = True
        self.assertFalse(parse_vehicle_feed(message.SerializeToString(), FEEDS[2], NOW)[0])

    def test_differential_malformed_and_oversize_feeds_are_rejected(self):
        message = fixture()
        message.header.incrementality = gtfs.FeedHeader.DIFFERENTIAL
        with self.assertRaisesRegex(ValueError, 'Differential'):
            parse_vehicle_feed(message.SerializeToString(), FEEDS[2], NOW)
        with self.assertRaises(Exception):
            parse_vehicle_feed(b'not protobuf', FEEDS[2], NOW)
        with self.assertRaisesRegex(ValueError, 'size limit'):
            parse_vehicle_feed(b'x' * (MAX_BYTES + 1), FEEDS[2], NOW)

    def test_duplicate_vehicle_keeps_newest_report(self):
        message = fixture()
        entity = message.entity.add()
        entity.CopyFrom(message.entity[0])
        entity.id = 'synthetic-older'
        entity.vehicle.timestamp -= 50
        entity.vehicle.position.latitude = 2
        records, _ = parse_vehicle_feed(message.SerializeToString(), FEEDS[2], NOW)
        self.assertEqual(len(records), 1)
        self.assertAlmostEqual(records[0].latitude, 3.14, places=5)

    def test_filters_truncation_and_failed_refresh_preserve_age(self):
        cache = {FEEDS[2].id: snapshot(error='Upstream HTTP 503')}
        result = realtime_feed_catalog(cache, now=NOW, mode='bus', bbox=(100, 2, 102, 4), limit=0)
        self.assertEqual(result['total_matched'], 1)
        self.assertTrue(result['truncated'])
        self.assertFalse(result['vehicles'])
        result = realtime_feed_catalog(cache, now=NOW, feed_id=FEEDS[2].id)
        self.assertEqual(result['vehicles'][0]['freshness'], 'stale')
        self.assertEqual(datetime.fromisoformat(result['vehicles'][0]['retrieved_at']), NOW)
        self.assertFalse(realtime_feed_catalog(cache, now=NOW, mode='train')['vehicles'])
        self.assertFalse(realtime_feed_catalog(cache, now=NOW, bbox=(170, -10, -170, 10))['vehicles'])

    def test_bounded_gzip_and_request_headers(self):
        response = MagicMock()
        response.headers = {'Content-Encoding': 'gzip'}
        response.__enter__.return_value = response
        raw = fixture().SerializeToString()
        response.read.return_value = gzip.compress(raw)
        with patch('app.ingestion.gtfs_realtime.build_opener') as opener:
            opener.return_value.open.return_value = response
            self.assertEqual(fetch_vehicle_feed(FEEDS[0]), raw)
            request = opener.return_value.open.call_args.args[0]
            self.assertEqual(request.get_header('Accept-encoding'), 'gzip')
            self.assertEqual(request.get_header('Digitraffic-user'), 'WORLDOS/0.1')
            response.read.return_value = gzip.compress(b'x' * (MAX_BYTES + 1))
            with self.assertRaisesRegex(ValueError, 'size limit'):
                fetch_vehicle_feed(FEEDS[0])

    def test_throttled_poller_does_not_call_upstream(self):
        repo = MagicMock()
        repo.transit_poll_guard.return_value.__enter__.return_value = True
        repo.transit_feed_cache.return_value = {f.id: {'next_attempt_at': datetime.now(UTC) + timedelta(hours=1)} for f in FEEDS}
        with patch('app.transit.fetch_vehicle_feed') as fetch:
            refresh_transit_feeds(repo)
            fetch.assert_not_called()
        repo.ingest_many.assert_not_called()

    def test_failed_feed_does_not_block_other_operators(self):
        repo = MagicMock()
        repo.transit_poll_guard.return_value.__enter__.return_value = True
        repo.transit_feed_cache.return_value = {}
        # Generate fixtures at current time to exercise canonical writes.
        message = fixture()
        message.header.timestamp = int(datetime.now(UTC).timestamp())
        message.entity[0].vehicle.timestamp = message.header.timestamp
        repo.ingest_many.return_value = 1
        with patch('app.transit.fetch_vehicle_feed', side_effect=[OSError('offline')] + [message.SerializeToString()] * 3):
            refresh_transit_feeds(repo)
        self.assertEqual(repo.ingest_many.call_count, 3)
        self.assertEqual(repo.save_transit_feed.call_count, 3)
        self.assertEqual(repo.fail_transit_feed.call_count, 1)

    def test_retry_after_seconds_and_http_date(self):
        for header in ['600', 'Fri, 11 Dec 2026 09:10:00 GMT']:
            error = HTTPError(FEEDS[2].url, 429, 'rate limit', {'Retry-After': header}, BytesIO())
            self.assertEqual(retry_delay(error, NOW), 600)

    def test_provider_429_pauses_sibling_feeds(self):
        repo = MagicMock()
        repo.transit_poll_guard.return_value.__enter__.return_value = True
        cache = {}
        repo.transit_feed_cache.side_effect = lambda: cache
        def record_attempt(feed_id, attempted_at, next_attempt_at):
            cache[feed_id] = {'next_attempt_at': next_attempt_at}
        repo.record_transit_attempt.side_effect = record_attempt
        repo.fail_transit_feed.side_effect = lambda feed_id, error, next_attempt_at: cache[feed_id].update(next_attempt_at=next_attempt_at)
        repo.ingest_many.return_value = 1
        error = HTTPError(FEEDS[1].url, 429, 'rate limit', {'Retry-After': '600'}, BytesIO())
        with patch('app.transit.fetch_vehicle_feed', side_effect=[fixture().SerializeToString(), error]) as fetch:
            refresh_transit_feeds(repo)
        self.assertEqual(fetch.call_count, 2)
        self.assertEqual(repo.fail_transit_feed.call_count, 3)
        self.assertTrue(all(cache[f.id]['next_attempt_at'] > datetime.now(UTC) + timedelta(seconds=590) for f in FEEDS[1:]))

    def test_api_validation_and_gets_never_fetch_upstream(self):
        from app.main import app
        client = TestClient(app)  # No lifespan scheduler in this unit test.
        with patch('app.main.WorldRepository') as repository, patch('app.transit.fetch_vehicle_feed') as fetch:
            repository.return_value.transit_feed_cache.return_value = {FEEDS[2].id: snapshot()}
            with patch('app.transit.datetime') as clock:
                clock.now.return_value = NOW
                response = client.get('/transit/vehicles?mode=bus&limit=1')
            self.assertEqual(response.status_code, 200)
            self.assertEqual(len(response.json()['vehicles']), 1)
            self.assertEqual(client.get('/transit/vehicles?mode=plane').status_code, 422)
            self.assertEqual(client.get('/transit/vehicles?feed_id=unknown').status_code, 404)
            self.assertEqual(client.get('/transit/vehicles?min_lat=3').status_code, 422)
            self.assertEqual(client.get('/transit/vehicles?limit=0').status_code, 422)
            self.assertEqual(client.get('/transit/feeds').status_code, 200)
            fetch.assert_not_called()
            repository.return_value.transit_feed_cache.side_effect = OSError('offline')
            self.assertEqual(client.get('/transit/vehicles').status_code, 503)


@unittest.skipUnless(os.getenv('WORLDOS_TEST_DATABASE_URL'), 'Set WORLDOS_TEST_DATABASE_URL to a disposable PostGIS database')
class TransitDatabaseTests(unittest.TestCase):
    def test_multiple_pollers_cannot_hold_the_advisory_lock(self):
        from app.storage import WorldRepository
        first = WorldRepository(os.environ['WORLDOS_TEST_DATABASE_URL'])
        second = WorldRepository(os.environ['WORLDOS_TEST_DATABASE_URL'])
        with first.transit_poll_guard() as acquired:
            self.assertTrue(acquired)
            with second.transit_poll_guard() as other:
                self.assertFalse(other)
        with second.transit_poll_guard() as released:
            self.assertTrue(released)

    def test_canonical_ingest_idempotence_and_snapshot_restart(self):
        import psycopg
        from psycopg.rows import dict_row
        from app.storage import WorldRepository
        with psycopg.connect(os.environ['WORLDOS_TEST_DATABASE_URL'], row_factory=dict_row) as connection:
            try:
                root = Path(__file__).resolve().parents[1]
                migration = next(path for path in (root / 'db/init/016_transit_feed_cache.sql', root.parent / 'db/init/016_transit_feed_cache.sql') if path.exists())
                connection.execute(migration.read_text())
                class TransactionRepository(WorldRepository):
                    @contextmanager
                    def _connection(self):
                        yield connection
                repo = TransactionRepository(os.environ['WORLDOS_TEST_DATABASE_URL'])
                message = fixture()
                message.entity[0].vehicle.vehicle.id = f'synthetic-{uuid4()}'
                record = parse_vehicle_feed(message.SerializeToString(), FEEDS[2], NOW)[0][0]
                bundle = vehicle_bundle(record)
                self.assertEqual(repo.ingest_many([bundle, bundle]), 2)
                self.assertEqual(repo.ingest_many([bundle, bundle]), 2)
                count = connection.execute('SELECT count(*) AS n FROM observations WHERE id=%s', (bundle.observation.id,)).fetchone()['n']
                self.assertEqual(count, 1)
                repo.record_transit_attempt(FEEDS[2].id, NOW, NOW + timedelta(seconds=120))
                repo.save_transit_feed(FEEDS[2].id, message.SerializeToString(), NOW)
                # New repository reads the persisted snapshot, not process memory.
                restored = TransactionRepository(repo.database_url).transit_feed_cache()
                self.assertEqual(realtime_feed_catalog(restored, now=NOW, feed_id=FEEDS[2].id)['vehicles'][0]['evidence_id'], str(bundle.evidence.id))
            finally:
                connection.rollback()
