// Focus sessions: saved on the device, synced through one private GitHub gist
// (focus-sessions.json), and copied into Log Database [EB] by the Notion sync.
// Pure TypeScript: the page and scripts/notion-sync.ts both use it.

export const GIST_FILE = 'focus-sessions.json';
const GIST_DESCRIPTION = 'Focus sessions (private, synced by the Focus timer)';
const API = 'https://api.github.com';

export interface Session {
  id: string;
  block: string;          // Deep Work, Study or Practice
  start: string;          // ISO time
  end: string;            // ISO time
  minutes: number;
  pageId?: string | null; // the review row in Log Database [EB], once synced
}

export interface Store {
  version: 1;
  sessions: Record<string, Session>;
}

export const emptyStore = (): Store => ({ version: 1, sessions: {} });

const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

/** Union of both copies. A session never changes after it is saved, except to gain its Notion link. */
export function merge(a: Store, b: Store): Store {
  const sessions: Record<string, Session> = {};
  Object.values(a.sessions).forEach((s) => {
    if (s && typeof s.id === 'string' && !FORBIDDEN_KEYS.has(s.id)) sessions[s.id] = s;
  });
  Object.values(b.sessions).forEach((s) => {
    if (!s || typeof s.id !== 'string' || FORBIDDEN_KEYS.has(s.id)) return;
    const have = sessions[s.id];
    sessions[s.id] = have ? { ...have, pageId: have.pageId || s.pageId || null } : s;
  });
  return { version: 1, sessions };
}

export function parse(text: string | null | undefined): Store | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    if (!raw.sessions || typeof raw.sessions !== 'object' || Array.isArray(raw.sessions)) return null;
    const out = emptyStore();
    Object.values(raw.sessions).forEach((s: any) => {
      if (
        s && typeof s === 'object' && !Array.isArray(s)
        && typeof s.id === 'string' && s.id.length > 0 && !FORBIDDEN_KEYS.has(s.id)
        && typeof s.start === 'string' && s.start.length > 0
        && typeof s.minutes === 'number' && Number.isFinite(s.minutes) && s.minutes >= 0
      ) {
        out.sessions[s.id] = {
          id: s.id,
          block: typeof s.block === 'string' && s.block.trim() ? s.block : 'Deep Work',
          start: s.start,
          end: typeof s.end === 'string' && s.end.length > 0 ? s.end : s.start,
          minutes: s.minutes,
          pageId: typeof s.pageId === 'string' && s.pageId.length > 0 ? s.pageId : null,
        };
      }
    });
    return out;
  } catch {
    return null;
  }
}

// ---------- GitHub gist ----------
export class SyncError extends Error {}

async function gh(token: string, path: string, init: RequestInit = {}, allow404 = (init.method || 'GET').toUpperCase() === 'GET') {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      cache: 'no-store',
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new SyncError('No connection. Sessions are saved here and sync later.');
  }
  if (res.status === 401) throw new SyncError('GitHub rejected the token.');
  if (res.status === 404 && allow404) return null;
  if (!res.ok) throw new SyncError(`GitHub returned ${res.status}.`);
  return res.json();
}

export async function findGist(token: string): Promise<string | undefined> {
  for (let page = 1; page <= 10; page++) {
    const gists = (await gh(token, `/gists?per_page=100&page=${page}`)) as any[] | null;
    if (!gists?.length) return undefined;
    const hit = gists.find((g) => g.files?.[GIST_FILE]);
    if (hit) return hit.id;
  }
  return undefined;
}

export async function readGist(token: string, id: string): Promise<Store | null> {
  const gist = await gh(token, `/gists/${id}`);
  const file = gist?.files?.[GIST_FILE];
  if (!file) return null;
  let text: string;
  if (file.truncated) {
    let rawRes: Response;
    try {
      rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    } catch {
      throw new SyncError('No connection while reading saved sessions.');
    }
    if (!rawRes.ok) throw new SyncError(`GitHub returned ${rawRes.status} while reading saved sessions.`);
    text = await rawRes.text();
  } else {
    text = file.content;
  }
  const parsed = parse(text);
  if (!parsed) throw new SyncError('Saved sessions in GitHub could not be read.');
  return parsed;
}

export async function writeGist(token: string, id: string | undefined, store: Store): Promise<string> {
  const files = { [GIST_FILE]: { content: JSON.stringify(store, null, 1) } };
  if (id) {
    await gh(token, `/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ description: GIST_DESCRIPTION, files }) }, false);
    return id;
  }
  const created = await gh(token, '/gists', { method: 'POST', body: JSON.stringify({ description: GIST_DESCRIPTION, public: false, files }) }, false);
  if (!created?.id) throw new SyncError('GitHub did not return a gist ID.');
  return created.id as string;
}

export function canonicalStoreEqual(a: Store, b: Store): boolean {
  if (a.version !== b.version) return false;
  const aKeys = Object.keys(a.sessions);
  const bKeys = Object.keys(b.sessions);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.prototype.hasOwnProperty.call(b.sessions, key)) return false;
    const sa = a.sessions[key];
    const sb = b.sessions[key];
    if (
      sa.id !== sb.id
      || sa.block !== sb.block
      || sa.start !== sb.start
      || sa.end !== sb.end
      || sa.minutes !== sb.minutes
      || (sa.pageId || null) !== (sb.pageId || null)
    ) {
      return false;
    }
  }
  return true;
}

export async function syncStore(token: string, gistId: string | undefined, local: Store) {
  let id = gistId;
  let remote = id ? await readGist(token, id) : null;
  if (!remote) {
    id = await findGist(token);
    remote = id ? await readGist(token, id) : null;
  }
  const merged = remote ? merge(local, remote) : local;
  if (!remote || !canonicalStoreEqual(merged, remote)) {
    id = await writeGist(token, id, merged);
  }
  if (!id) throw new SyncError('GitHub did not return a gist ID.');
  return { gistId: id, store: merged };
}
