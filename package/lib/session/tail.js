// JSONL snapshots may omit eventCount. Locate the end with single-event
// probes, then request at most the newest 512 records of this session.
export async function readTail(store, row) {
  const handle = await store.open(row.id, 'read');
  try {
    const min = handle.inheritedEventCount ?? 0;
    let count = row.snap.eventCount;
    if (!Number.isSafeInteger(count)) {
      let lo = min, hi = min + 512;
      const exists = async offset => (await handle.read(offset,1)).events.length > 0;
      while (await exists(hi)) {
        lo = hi + 1;
        hi = min + 2 * (hi-min);
        if (!Number.isSafeInteger(hi)) throw Error('Invalid session size');
      }
      while (lo < hi) {
        const mid = lo + Math.floor((hi-lo)/2);
        if (await exists(mid)) lo = mid + 1;
        else hi = mid;
      }
      count = lo;
    }
    if (min >= count) return [];
    const start = Math.max(min,count-512);
    return (await handle.read(start,count-start)).events;
  } finally { await handle.close(); }
}
