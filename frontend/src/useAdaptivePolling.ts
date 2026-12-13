import { useEffect, useRef } from 'react';

/** Schedule from completion, so a slow provider can never accumulate requests. */
export function useAdaptivePolling(
  enabled: boolean,
  scope: string,
  intervalMs: number,
  poll: (signal: AbortSignal) => Promise<void>,
) {
  const pollRef = useRef(poll);
  pollRef.current = poll;
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let busy = false;
    let timer: ReturnType<typeof setTimeout>;
    const controller = new AbortController();
    const run = async () => {
      if (stopped || busy) return;
      if (document.hidden) { timer = setTimeout(run, 60_000); return; }
      busy = true;
      try { await pollRef.current(controller.signal); }
      catch (error) { if (!controller.signal.aborted) console.debug('Feed refresh retained previous snapshot', error); }
      finally {
        busy = false;
        if (!stopped) timer = setTimeout(run, intervalMs);
      }
    };
    const visible = () => { if (!document.hidden && !busy) { clearTimeout(timer); void run(); } };
    // Debounce successive camera moveEnd events and React's development effect replay.
    timer = setTimeout(run, 400);
    document.addEventListener('visibilitychange', visible);
    return () => { stopped = true; clearTimeout(timer); controller.abort(); document.removeEventListener('visibilitychange', visible); };
  }, [enabled, scope, intervalMs]);
}

export function mergeSnapshots<T extends { entity_id?: string; id?: string; observed_at?: string }>(current: T[], incoming: T[]): T[] {
  const records = new Map(current.map(x => [String(x.entity_id || x.id), x]));
  for (const record of incoming) {
    const id = String(record.entity_id || record.id);
    const previous = records.get(id);
    if (!previous || Date.parse(record.observed_at || '') >= Date.parse(previous.observed_at || '') || !previous.observed_at) records.set(id, record);
  }
  return [...records.values()];
}
