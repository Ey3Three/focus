// Chart numbers for the Extended Brain: worked out from Notion by
// scripts/stats-sync.ts, kept in one private gist (eb-stats.json), and drawn
// by the Stats page (?view=stats). Pure TypeScript: the page, the sync and the
// tests all use it.

export const STATS_FILE = 'eb-stats.json';
const STATS_DESCRIPTION = 'Extended Brain chart numbers (private, written by the Notion stats sync)';
const API = 'https://api.github.com';
export const TZ = 'America/New_York';
export const WEEKS = 8;

export interface Ratio { name: string; done: number; target: number | null }
export interface WeekCount { week: string; done: number } // week = its Monday, YYYY-MM-DD
export interface ProjectBar { name: string; done: number; live: number; due: string | null }

export interface Stats {
  version: 1;
  updated: string;          // ISO time of the sync
  habits: Ratio[];          // Habit Tracker [EB]: active habits, this week
  tasksByWeek: WeekCount[]; // Tasks [EB]: tasks done, oldest week first
  projects: ProjectBar[];   // Projects [EB]: short-term projects in progress
  study: Ratio[];           // Domains [EB]: the Tracks, this week
}

/** "●●○○○  2/5" or "▰▱▱  1/3" → { done: 2, target: 5 }; "4 this week (set a target)" → { done: 4, target: null }. */
export function readRatio(text: string | null | undefined): { done: number; target: number | null } {
  const s = String(text || '');
  const pair = s.match(/(\d+)\s*\/\s*(\d+)\s*$/);
  if (pair) return { done: Number(pair[1]), target: Number(pair[2]) };
  const lone = s.match(/^\s*(\d+)/);
  return { done: lone ? Number(lone[1]) : 0, target: null };
}

/** "Track 1 · The Head — Anatomy, Biomechanics + Sequencing (Jason Crandell)" → "Track 1 · The Head". */
export const shortTrack = (name: string) => name.split(/\s+[—–-]\s+/)[0].split(' · ').slice(0, 2).join(' · ').trim();

/** The calendar day of an ISO date or time in New York, as YYYY-MM-DD. */
export function nyDay(iso: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return new Date(iso).toLocaleDateString('en-CA', { timeZone: TZ });
}

/** The Monday of the week holding a YYYY-MM-DD day. */
export function mondayOf(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}

/** Counts done tasks into the last `weeks` Monday-start weeks, ending with the week of `today`. */
export function countByWeek(days: string[], today: string, weeks = WEEKS): WeekCount[] {
  const last = mondayOf(today);
  const out: WeekCount[] = [];
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(`${last}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - 7 * i);
    out.push({ week: d.toISOString().slice(0, 10), done: 0 });
  }
  const index = new Map(out.map((w, i) => [w.week, i]));
  days.forEach((day) => {
    const i = index.get(mondayOf(day));
    if (i !== undefined) out[i].done++;
  });
  return out;
}

export function parseStats(text: string | null | undefined): Stats | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text);
    if (!raw || raw.version !== 1 || typeof raw.updated !== 'string') return null;
    const arr = (v: unknown) => (Array.isArray(v) ? v : []);
    return {
      version: 1,
      updated: raw.updated,
      habits: arr(raw.habits),
      tasksByWeek: arr(raw.tasksByWeek),
      projects: arr(raw.projects),
      study: arr(raw.study),
    };
  } catch {
    return null;
  }
}

// ---------- GitHub gist ----------
export class StatsError extends Error {}

async function gh(token: string, path: string, init: RequestInit = {}) {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch {
    throw new StatsError('No connection. Showing the last numbers saved here.');
  }
  if (res.status === 401) throw new StatsError('GitHub rejected the token.');
  if (res.status === 404) return null;
  if (!res.ok) throw new StatsError(`GitHub returned ${res.status}.`);
  return res.json();
}

export async function findStatsGist(token: string): Promise<string | undefined> {
  for (let page = 1; page <= 10; page++) {
    const gists = (await gh(token, `/gists?per_page=100&page=${page}`)) as any[] | null;
    if (!gists?.length) return undefined;
    const hit = gists.find((g) => g.files?.[STATS_FILE]);
    if (hit) return hit.id;
  }
  return undefined;
}

export async function readStats(token: string, id: string): Promise<Stats | null> {
  const gist = await gh(token, `/gists/${id}`);
  const file = gist?.files?.[STATS_FILE];
  if (!file) return null;
  const text = file.truncated ? await (await fetch(file.raw_url)).text() : file.content;
  return parseStats(text);
}

export async function writeStats(token: string, id: string | undefined, stats: Stats): Promise<string> {
  const files = { [STATS_FILE]: { content: JSON.stringify(stats, null, 1) } };
  if (id) {
    await gh(token, `/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ description: STATS_DESCRIPTION, files }) });
    return id;
  }
  const created = await gh(token, '/gists', { method: 'POST', body: JSON.stringify({ description: STATS_DESCRIPTION, public: false, files }) });
  return created.id as string;
}
