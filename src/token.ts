// A GitHub token already saved on this device by the Study app, Yoga Journey
// or the timer itself (same site), so a new embed needs no setup.

function get<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}

/** The first GitHub token this device has: the timer's, then Yoga Journey's, then Study's. */
export async function savedToken(): Promise<string | null> {
  const timer = get<{ token?: string }>('focus.sync.v1', {}).token;
  if (timer) return timer;
  const journey = get<{ token?: string }>('yogaJourney.sync.v1', {}).token;
  if (journey) return journey;
  try {
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    if (!dbs.some((d) => d.name === 'study')) return null;
    return await new Promise((resolve) => {
      let settled = false;
      const done = (val: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(val);
      };
      const timer = setTimeout(() => done(null), 2000);
      const req = indexedDB.open('study');
      req.onerror = () => done(null);
      req.onblocked = () => done(null);
      req.onsuccess = () => {
        const db = req.result;
        if (settled) { db.close(); return; }
        try {
          const g = db.transaction('kv', 'readonly').objectStore('kv').get('settings');
          g.onsuccess = () => { db.close(); done(g.result?.gistToken || null); };
          g.onerror = () => { db.close(); done(null); };
        } catch { db.close(); done(null); }
      };
    });
  } catch {
    return null;
  }
}
