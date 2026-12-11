import React, { useState } from 'react';
import { TransitResponse, TransitVehicle } from '../api';

export function TransitCoverage({ data, error, onFocus, onSelect }: {
  data: TransitResponse | null;
  error: string | null;
  onFocus: (center: [number, number]) => void;
  onSelect: (vehicle: TransitVehicle) => void;
}) {
  const [feedId, setFeedId] = useState('');
  const vehicles = data?.vehicles.filter((v) => !feedId || v.feed_id === feedId) ?? [];
  return (
    <details style={{ padding: '10px 12px', fontSize: 11, borderBottom: '1px solid var(--border-subtle)' }}>
      <summary style={{ cursor: 'pointer' }}>Train &amp; bus coverage · {data?.vehicles.length ?? 0} positions</summary>
      <p>Public operator feeds · backend refresh every 2 minutes. Positions expire after 15 minutes. Feed time alone leaves GPS fix time unknown.</p>
      {error && <p role="status">{error}</p>}
      {!data && !error && <p role="status">Loading operator coverage…</p>}
      {data && !data.enabled && <p role="status">Background transit polling is disabled.</p>}
      {data?.feeds.map((feed) => (
        <div key={feed.id} style={{ marginBottom: 10 }}>
          <button type="button" onClick={() => { setFeedId(feed.id); onFocus(feed.center); }} style={{ color: 'var(--cy)', background: 'transparent', border: '1px solid var(--border-subtle)', padding: 4, cursor: 'pointer' }}>
            {feed.name} · {feed.count} · {feed.status} ↗
          </button>
          <div>{feed.region}{feed.unknown_fix_time_count > 0 ? ` · ${feed.unknown_fix_time_count} GPS fix times unknown` : ''}</div>
          <div>{feed.expired_count > 0 ? `${feed.expired_count} expired · ` : ''}{feed.rejected_count > 0 ? `${feed.rejected_count} invalid · ` : ''}{feed.error}</div>
          <div>Retrieved: {feed.retrieved_at ? new Date(feed.retrieved_at).toUTCString() : 'Not yet retrieved'}</div>
          <a href={feed.documentation_url} target="_blank" rel="noreferrer">Source: {feed.attribution}</a>{' · '}
          <a href={feed.license_url} target="_blank" rel="noreferrer">CC BY 4.0</a>
        </div>
      ))}
      <p>Decoded and filtered for display. Operator telemetry may be missing, delayed or inaccurate.</p>
      <label>Vehicle list (also available without the globe)
        <select value={feedId} onChange={(event) => setFeedId(event.target.value)} style={{ width: '100%', color: '#e2e8f0', background: '#0f172a' }}>
          <option value="">All operators</option>
          {data?.feeds.map((feed) => <option key={feed.id} value={feed.id}>{feed.name}</option>)}
        </select>
      </label>
      <div style={{ maxHeight: 180, overflowY: 'auto' }}>
        {vehicles.slice(0, 100).map((vehicle) => (
          <button key={vehicle.id} type="button" onClick={() => onSelect(vehicle)} style={{ display: 'block', width: '100%', textAlign: 'left', color: '#e2e8f0', background: 'transparent', border: 0, padding: '5px 0', cursor: 'pointer' }}>
            {vehicle.mode === 'train' ? '🚆' : '🚌'} {vehicle.vehicle_id} · {vehicle.route_id || 'Route unknown'} · {vehicle.freshness}
          </button>
        ))}
        {!vehicles.length && <p>No current positions for this selection. Service hours and feed outages affect availability.</p>}
        {vehicles.length > 100 && <p>Showing first 100 of {vehicles.length}; choose an operator to narrow the list.</p>}
      </div>
    </details>
  );
}
