// The page side of the live relay: its address and key saved on this device,
// calls to it, and redrawing every chart embed on the page straight after a
// change. The relay itself is worker/index.ts.
import { mergeSections, Section, SECTIONS } from './eb';
import { findStatsGist, parseStats, Stats, writeStats } from './stats';

export const RELAY_KEY = 'focus.relay.v1';
export const SETTINGS_KEY = 'focus.sync.v1';
export const CACHE_KEY = 'focus.stats.v1';
export const CHANNEL = 'eb-stats';

export interface Relay { url: string; key: string }

function get<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function put(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

export const relaySettings = (): Relay | null => {
  const r = get<Partial<Relay>>(RELAY_KEY, {});
  return r.url && r.key ? { url: r.url, key: r.key } : null;
};
export function saveRelay(url: string, key: string) {
  const clean = url.trim().replace(/\/+$/, '');
  put(RELAY_KEY, { url: /^https?:\/\//.test(clean) ? clean : `https://${clean}`, key: key.trim() });
}

export class RelayError extends Error {}

export async function relay<T = any>(path: string, body?: unknown): Promise<T> {
  const r = relaySettings();
  if (!r) throw new RelayError('Set up the live relay first.');
  let res: Response;
  try {
    res = await fetch(`${r.url}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      cache: 'no-store',
      headers: { 'X-Capture-Key': r.key, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new RelayError('No connection to the relay.');
  }
  const json: any = await res.json().catch(() => ({}));
  if (!res.ok) throw new RelayError(res.status === 401 ? 'The relay refused the capture key.' : json.error || `The relay returned ${res.status}.`);
  return json as T;
}

export const cachedStats = (): Stats | null => { try { return parseStats(localStorage.getItem(CACHE_KEY)); } catch { return null; } };

let channel: BroadcastChannel | null = null;
export function statsChannel(): BroadcastChannel | null {
  if (!channel) { try { channel = new BroadcastChannel(CHANNEL); } catch { channel = null; } }
  return channel;
}

/**
 * Reads chart sections straight from Notion through the relay, lays them over
 * the last numbers, saves them to the gist (so the hourly sync and other devices
 * see them), and hands them to every chart embed on the page.
 */
export async function liveRefresh(sections: readonly Section[] = SECTIONS): Promise<Stats> {
  const read = await Promise.all(sections.map(async (section) => {
    try { return { section, data: await relay(`/section/${section}`) }; } catch (err) {
      return { section, error: err instanceof Error ? err.message : String(err) };
    }
  }));
  const stats = mergeSections(cachedStats(), read);
  put(CACHE_KEY, stats);
  statsChannel()?.postMessage({ stats });
  const settings = get<{ token?: string; statsGistId?: string }>(SETTINGS_KEY, {});
  if (settings.token) {
    try {
      const id = settings.statsGistId || (await findStatsGist(settings.token));
      const saved = await writeStats(settings.token, id, stats);
      put(SETTINGS_KEY, { ...get(SETTINGS_KEY, {}), statsGistId: saved });
    } catch { /* the charts already show the new numbers; the hourly sync saves them */ }
  }
  return stats;
}
