// A GitHub token already saved on this device by the Study app, Yoga Journey
// or the timer itself (same site), so a new embed needs no setup.
import { readJson } from './storage';

function storedToken(key: string): string | null {
  const saved = readJson<{ token?: unknown }>(key, {});
  return typeof saved.token === 'string' && saved.token.trim().length > 0 ? saved.token : null;
}

/** The first GitHub token this device has: the timer's, then Yoga Journey's, then Study's. */
export async function savedToken(): Promise<string | null> {
  const timer = storedToken('focus.sync.v1');
  if (timer) return timer;
  const journey = storedToken('yogaJourney.sync.v1');
  if (journey) return journey;
  if (typeof indexedDB === 'undefined') return null;
  try {
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    if (!dbs.some((d) => d.name === 'study')) return null;
    return await new Promise<string | null>((resolve) => {
      let settled = false;
      const done = (val: string | null) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeout);
        resolve(val);
      };
      const timeout = setTimeout(() => done(null), 2000);
      const req = indexedDB.open('study');
      req.onerror = () => done(null);
      req.onblocked = () => done(null);
      req.onsuccess = () => {
        const db = req.result;
        if (settled) { db.close(); return; }
        try {
          const g = db.transaction('kv', 'readonly').objectStore('kv').get('settings');
          g.onsuccess = () => {
            db.close();
            const tok = (g.result as { gistToken?: unknown } | undefined)?.gistToken;
            done(typeof tok === 'string' && tok.trim().length > 0 ? tok : null);
          };
          g.onerror = () => { db.close(); done(null); };
        } catch { db.close(); done(null); }
      };
    });
  } catch {
    return null;
  }
}
