import React, { useEffect, useState } from 'react';
import { IndiaOperatorStatus, TransitFeedHealth, TransitResponse, TransitVehicle, fetchIndiaTransitStatus } from '../api';

function formatShortUtc(value?: string | null): string {
  if (!value) return 'Never';
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return value;
  return `${new Date(ms).toISOString().slice(11, 19)} UTC`;
}

function statusColor(status: TransitFeedHealth['status']): string {
  switch (status) {
    case 'fresh':
      return '#34d399';
    case 'partial':
      return '#fbbf24';
    case 'stale':
      return '#fb923c';
    default:
      return '#f87171';
  }
}

export function TransitCoverage({ data, error, onFocus, onSelect }: {
  data: TransitResponse | null;
  error: string | null;
  onFocus: (center: [number, number]) => void;
  onSelect: (vehicle: TransitVehicle) => void;
}) {
  const [feedId, setFeedId] = useState('');
  const [indiaOps, setIndiaOps] = useState<IndiaOperatorStatus[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    fetchIndiaTransitStatus(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setIndiaOps(res.operators || []);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const allVehicles = data?.vehicles ?? [];
  const trainCount = allVehicles.filter((v) => v.mode === 'train').length;
  const busCount = allVehicles.filter((v) => v.mode === 'bus').length;
  const feeds = data?.feeds ?? [];
  const latestRetrieved = feeds
    .map((f) => f.retrieved_at)
    .filter((v): v is string => Boolean(v))
    .sort()
    .at(-1);
  const latestObserved = feeds
    .map((f) => f.latest_observed_at)
    .filter((v): v is string => Boolean(v))
    .sort()
    .at(-1);
  const vehicles = allVehicles.filter((v) => !feedId || v.feed_id === feedId);

  return (
    <div style={{ padding: '10px 12px', fontSize: 11, borderBottom: '1px solid var(--border-subtle)' }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 6 }}>
        <strong style={{ fontSize: 10, letterSpacing: '0.07em', color: 'var(--cy)' }}>
          TRANSIT FEED TELEMETRY
        </strong>
        <span style={{ fontSize: 10, color: '#e2e8f0' }}>
          🚆 {trainCount} · 🚌 {busCount}
        </span>
      </div>

      {error && (
        <div role="status" style={{ color: '#f87171', fontSize: 10, marginBottom: 6 }}>
          {error}
        </div>
      )}
      {!data && !error && (
        <div role="status" style={{ color: 'var(--text-muted)', fontSize: 10, marginBottom: 6 }}>
          Loading operator coverage…
        </div>
      )}
      {data && !data.enabled && (
        <div role="status" style={{ color: '#fbbf24', fontSize: 10, marginBottom: 6 }}>
          Background transit polling is disabled.
        </div>
      )}

      {data && (
        <div style={{ fontSize: 10, color: 'var(--text-secondary)', lineHeight: 1.45, marginBottom: 6 }}>
          <div>
            Feed status:{' '}
            <strong style={{ color: statusColor(data.status as TransitFeedHealth['status']) }}>
              {data.status.toUpperCase()}
            </strong>
            {' · '}
            Last obs: {formatShortUtc(latestObserved)}
            {' · '}
            Retrieved: {formatShortUtc(latestRetrieved)}
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 6 }}>
            {feeds.map((feed) => (
              <button
                key={feed.id}
                type="button"
                onClick={() => {
                  setFeedId(feed.id);
                  onFocus(feed.center);
                }}
                title={`${feed.region} · Last obs ${formatShortUtc(feed.latest_observed_at)} · Retrieved ${formatShortUtc(feed.retrieved_at)}`}
                style={{
                  fontSize: 9,
                  padding: '2px 6px',
                  borderRadius: 3,
                  cursor: 'pointer',
                  border: `1px solid ${feedId === feed.id ? 'var(--cy)' : 'rgba(148,163,184,0.28)'}`,
                  background: feedId === feed.id ? 'rgba(6, 182, 212, 0.2)' : 'rgba(15, 23, 42, 0.72)',
                  color: statusColor(feed.status),
                }}
              >
                {feed.name}: {feed.count}
              </button>
            ))}
          </div>
        </div>
      )}

      <details>
        <summary style={{ cursor: 'pointer', fontSize: 10, color: 'var(--text-primary)' }}>
          Operator details, India access &amp; vehicle list ({vehicles.length})
        </summary>
        <p style={{ margin: '6px 0', color: 'var(--text-muted)', fontSize: 10 }}>
          Public operator feeds · backend polls due feeds every 2 minutes per operator. Positions become stale after 3 minutes and expire after 15 minutes.
        </p>
        {feeds.map((feed) => (
          <div key={feed.id} style={{ marginBottom: 8, paddingBottom: 6, borderBottom: '1px solid rgba(148,163,184,0.12)' }}>
            <button
              type="button"
              onClick={() => {
                setFeedId(feed.id);
                onFocus(feed.center);
              }}
              style={{
                color: 'var(--cy)',
                background: 'transparent',
                border: '1px solid var(--border-subtle)',
                padding: '3px 6px',
                borderRadius: 3,
                cursor: 'pointer',
                fontSize: 10,
              }}
            >
              {feed.name} · {feed.count} · {feed.status.toUpperCase()} ↗
            </button>
            <div style={{ marginTop: 3, fontSize: 10 }}>
              {feed.region}
              {feed.unknown_fix_time_count > 0 ? ` · ${feed.unknown_fix_time_count} GPS fix times unknown (header time only)` : ''}
            </div>
            <div style={{ fontSize: 10, color: feed.error ? '#f87171' : 'var(--text-muted)' }}>
              {feed.expired_count > 0 ? `${feed.expired_count} expired · ` : ''}
              {feed.rejected_count > 0 ? `${feed.rejected_count} invalid · ` : ''}
              {feed.error ? `Error: ${feed.error}` : feed.count === 0 ? '0 active vehicles currently reported by operator' : 'Active feed nominal'}
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
              Last observation: {feed.latest_observed_at ? new Date(feed.latest_observed_at).toUTCString() : 'None active'} · Retrieved: {feed.retrieved_at ? new Date(feed.retrieved_at).toUTCString() : 'Not yet retrieved'}
            </div>
            <div style={{ fontSize: 9 }}>
              <a href={feed.documentation_url} target="_blank" rel="noreferrer">
                Source: {feed.attribution}
              </a>
              {' · '}
              <a href={feed.license_url} target="_blank" rel="noreferrer">
                CC BY 4.0
              </a>
            </div>
          </div>
        ))}
        {indiaOps.length > 0 && (
          <div style={{ marginBottom: 8, paddingBottom: 6, borderBottom: '1px solid rgba(148,163,184,0.16)' }}>
            <div style={{ fontSize: 9, fontWeight: 700, letterSpacing: '0.07em', color: '#fbbf24', marginBottom: 4 }}>
              INDIA AUTHORIZED OPERATOR STATUS (SEPARATE OPERATORS)
            </div>
            {indiaOps.map((op) => (
              <div key={op.id} style={{ fontSize: 10, marginBottom: 5, padding: '4px 6px', background: 'rgba(15, 23, 42, 0.55)', borderRadius: 3 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 4 }}>
                  <strong style={{ color: '#e2e8f0' }}>{op.operator}</strong>
                  <span style={{ color: op.available ? '#34d399' : '#f87171', fontSize: 9 }}>
                    {op.available ? 'ACTIVE' : op.access_status.replace('_', ' ').toUpperCase()}
                  </span>
                </div>
                <div style={{ fontSize: 9, color: 'var(--text-muted)' }}>
                  {op.scope} · Provider: {op.provider_to_contact}
                </div>
                <div style={{ fontSize: 9, color: '#fbbf24', marginTop: 2 }}>
                  Env: {op.required_env_vars.join(', ')}
                </div>
              </div>
            ))}
          </div>
        )}
        <label style={{ display: 'block', fontSize: 10, marginTop: 6 }}>
          Vehicle list (also usable without 3D WebGL)
          <select
            value={feedId}
            onChange={(event) => setFeedId(event.target.value)}
            style={{ width: '100%', color: '#e2e8f0', background: '#0f172a', marginTop: 4, padding: 4 }}
          >
            <option value="">All operators ({allVehicles.length})</option>
            {feeds.map((feed) => (
              <option key={feed.id} value={feed.id}>
                {feed.name} ({feed.count})
              </option>
            ))}
          </select>
        </label>
        <div style={{ maxHeight: 180, overflowY: 'auto', marginTop: 6 }}>
          {vehicles.slice(0, 100).map((vehicle) => (
            <button
              key={vehicle.id}
              type="button"
              onClick={() => onSelect(vehicle)}
              style={{
                display: 'block',
                width: '100%',
                textAlign: 'left',
                color: '#e2e8f0',
                background: 'transparent',
                border: 0,
                padding: '4px 0',
                cursor: 'pointer',
                fontSize: 10,
              }}
            >
              {vehicle.mode === 'train' ? '🚆' : '🚌'} {vehicle.vehicle_id} · {vehicle.route_id || 'Route unknown'} · {vehicle.freshness}
            </button>
          ))}
          {!vehicles.length && (
            <p style={{ color: 'var(--text-muted)', fontSize: 10 }}>
              No current positions for this selection. Operator service hours and feed outages affect availability.
            </p>
          )}
          {vehicles.length > 100 && (
            <p style={{ color: 'var(--text-muted)', fontSize: 10 }}>
              Showing first 100 of {vehicles.length}; choose an operator above to narrow the list.
            </p>
          )}
        </div>
      </details>
    </div>
  );
}

