// Chart numbers for the Extended Brain: worked out from Notion by
// scripts/stats-sync.ts, kept in one private gist (eb-stats.json), and drawn
// by the Stats page (?view=stats). Pure TypeScript: the page, the sync and the
// tests all use it.
import { readRaw, writeJson } from './storage';

export const STATS_FILE = 'eb-stats.json';
export const MONEY_FILE = 'eb-money.json';
export const ACTIONS_KEY = 'focus.actions.v1';
export const SHARED_ACTIONS_KEY = 'ey3three.actions.v1';
const STATS_DESCRIPTION = 'Extended Brain chart numbers (private, written by the Notion stats sync)';
const MONEY_DESCRIPTION = 'Extended Brain financial numbers (private, written by the Notion stats sync)';
const API = 'https://api.github.com';
export const TZ = 'America/New_York';
export const WEEKS = 8;

export interface Ratio { name: string; done: number; target: number | null }
export interface WeekCount { week: string; done: number } // week = its Monday, YYYY-MM-DD
export interface ProjectBar { name: string; done: number; live: number; due: string | null }

export interface DayCount { day: string; count: number }
export interface IdentityBar { name: string; tasksDone: number; tasksLive: number; habitXp: number; study7d: number }
export interface Debt { name: string; balance: number; start: number }

export interface Stats {
  version: 1;
  updated: string;          // ISO time of the sync
  habits: Ratio[];          // Habit Tracker [EB]: active habits, this week
  tasksByWeek: WeekCount[]; // Tasks [EB]: tasks done, oldest week first
  projects: ProjectBar[];   // Projects [EB]: short-term projects in progress
  study: Ratio[];           // Domains [EB]: the Tracks, this week
  identities: IdentityBar[];                     // Identity [EB]: active identities
  inbox: { tasks: number; notes: number } | null; // Task Inbox and Notes Inbox
  captures: DayCount[];                          // Notes Inbox by the day captured, last 14 days
  closes: { waiting: number; oldest: string | null; names: string[] } | null; // Ask Ledger, Follow Up Needed
  intensive: { deposits: number; bedsTaken: number; beds: number; start: string | null } | null; // Roster page
  money: { debts: Debt[]; bank: number | null; committed: number | null; day: string | null } | null; // Financial Dashboard
  missing: string[];        // sections the last sync could not read, with the reason
}

/** "●●○○○  2/5" or "▰▱▱  1/3 ✅" → { done: 2, target: 5 }; "4 this week (set a target)" → { done: 4, target: null }. */
export function readRatio(text: string | null | undefined): { done: number; target: number | null } {
  const s = String(text || '');
  const pair = s.match(/(?:^|[^\d/])(\d+)\s*\/\s*(\d+)(?!\s*\/|\d)/);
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

/** One entry per day for the last `days` days ending `today`, counting how many of `list` fall on each. */
export function countByDay(list: string[], today: string, days = 14): DayCount[] {
  const out: DayCount[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(`${today}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() - i);
    out.push({ day: d.toISOString().slice(0, 10), count: 0 });
  }
  const index = new Map(out.map((x, i) => [x.day, i]));
  list.forEach((day) => { const i = index.get(day); if (i !== undefined) out[i].count++; });
  return out;
}

/** Share of a debt paid off since its starting balance, 0 to 1 (the % Slain formula). */
export const slain = (d: Debt) => (d.start > 0 ? Math.max(0, Math.min(1, (d.start - d.balance) / d.start)) : 0);

/** Counts from the roster page tables: rows whose Deposit cell starts with ✅, and beds whose Who cell is filled. */
export function rosterCounts(tables: string[][][]): { deposits: number; bedsTaken: number; beds: number } | null {
  const clean = (s: string) => (s || '').replace(/[*_]/g, '').trim().toLowerCase();
  const recon = tables.find((t) => t[0]?.some((c) => clean(c) === 'deposit') && t[0]?.some((c) => clean(c).startsWith('intake')));
  const board = tables.find((t) => t[0]?.some((c) => clean(c) === 'room') && t[0]?.some((c) => clean(c) === 'who'));
  if (!recon || !board) return null;
  const dep = recon[0].findIndex((c) => clean(c) === 'deposit');
  const who = board[0].findIndex((c) => clean(c) === 'who');
  const rows = board.slice(1).filter((r) => r.some((c) => clean(c)));
  return {
    deposits: recon.slice(1).filter((r) => (r[dep] || '').trim().startsWith('✅')).length,
    bedsTaken: rows.filter((r) => { const w = clean(r[who]); return w && w !== 'open'; }).length,
    beds: rows.length,
  };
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

const isObj = (v: unknown): v is Record<string, any> => Boolean(v && typeof v === 'object' && !Array.isArray(v));
const isFin = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const optFin = (v: unknown): number | null => (isFin(v) ? v : null);
const optStr = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null);

/** Return a copy of `stats` with financial figures removed (for shared caches and broadcasts). */
export function stripMoney(stats: Stats): Stats {
  return { ...stats, money: null };
}

export function parseStats(text: string | null | undefined): Stats | null {
  if (!text) return null;
  try {
    const raw = JSON.parse(text);
    if (!isObj(raw) || raw.version !== 1 || typeof raw.updated !== 'string') return null;
    const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
    const ratios = (v: unknown): Ratio[] => arr(v)
      .filter((x): x is Record<string, any> => isObj(x) && typeof x.name === 'string' && isFin(x.done))
      .map((x) => ({ name: x.name, done: x.done, target: optFin(x.target) }));
    return {
      version: 1,
      updated: raw.updated,
      habits: ratios(raw.habits),
      tasksByWeek: arr(raw.tasksByWeek)
        .filter((x): x is Record<string, any> => isObj(x) && typeof x.week === 'string' && isFin(x.done))
        .map((x) => ({ week: x.week, done: x.done })),
      projects: arr(raw.projects)
        .filter((x): x is Record<string, any> => isObj(x) && typeof x.name === 'string' && isFin(x.done) && isFin(x.live))
        .map((x) => ({ name: x.name, done: x.done, live: x.live, due: optStr(x.due) })),
      study: ratios(raw.study),
      identities: arr(raw.identities)
        .filter((x): x is Record<string, any> => isObj(x) && typeof x.name === 'string' && isFin(x.tasksDone) && isFin(x.tasksLive) && isFin(x.habitXp) && isFin(x.study7d))
        .map((x) => ({ name: x.name, tasksDone: x.tasksDone, tasksLive: x.tasksLive, habitXp: x.habitXp, study7d: x.study7d })),
      inbox: isObj(raw.inbox) && isFin(raw.inbox.tasks) && isFin(raw.inbox.notes)
        ? { tasks: raw.inbox.tasks, notes: raw.inbox.notes }
        : null,
      captures: arr(raw.captures)
        .filter((x): x is Record<string, any> => isObj(x) && typeof x.day === 'string' && isFin(x.count))
        .map((x) => ({ day: x.day, count: x.count })),
      closes: isObj(raw.closes) && isFin(raw.closes.waiting)
        ? {
          waiting: raw.closes.waiting,
          oldest: optStr(raw.closes.oldest),
          names: arr(raw.closes.names).filter((n): n is string => typeof n === 'string'),
        }
        : null,
      intensive: isObj(raw.intensive) && isFin(raw.intensive.deposits) && isFin(raw.intensive.bedsTaken) && isFin(raw.intensive.beds)
        ? {
          deposits: raw.intensive.deposits,
          bedsTaken: raw.intensive.bedsTaken,
          beds: raw.intensive.beds,
          start: optStr(raw.intensive.start),
        }
        : null,
      money: isObj(raw.money) && Array.isArray(raw.money.debts)
        ? {
          debts: raw.money.debts
            .filter((d: unknown): d is Record<string, any> => isObj(d) && typeof d.name === 'string' && isFin(d.balance) && isFin(d.start))
            .map((d: Record<string, any>) => ({ name: d.name, balance: d.balance, start: d.start })),
          bank: optFin(raw.money.bank),
          committed: optFin(raw.money.committed),
          day: optStr(raw.money.day),
        }
        : null,
      missing: arr(raw.missing).filter((m): m is string => typeof m === 'string'),
    };
  } catch {
    return null;
  }
}

// ---------- GitHub gist ----------
export class StatsError extends Error {}

async function gh(token: string, path: string, init: RequestInit = {}, allow404 = (init.method || 'GET').toUpperCase() === 'GET') {
  let res: Response;
  try {
    res = await fetch(`${API}${path}`, {
      cache: 'no-store', // GitHub marks these cacheable for 60 seconds; a fresh sync has to show at once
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
  if (res.status === 404 && allow404) return null;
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
  let text: string;
  if (file.truncated) {
    let rawRes: Response;
    try {
      rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    } catch {
      throw new StatsError('No connection while reading chart numbers.');
    }
    if (!rawRes.ok) throw new StatsError(`GitHub returned ${rawRes.status} while reading chart numbers.`);
    text = await rawRes.text();
  } else {
    text = file.content;
  }
  const parsed = parseStats(text);
  if (!parsed) throw new StatsError('Chart numbers in GitHub could not be read.');
  return parsed;
}

export async function writeStats(token: string, id: string | undefined, stats: Stats): Promise<string> {
  const files = { [STATS_FILE]: { content: JSON.stringify(stats, null, 1) } };
  if (id) {
    await gh(token, `/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ description: STATS_DESCRIPTION, files }) }, false);
    return id;
  }
  const created = await gh(token, '/gists', { method: 'POST', body: JSON.stringify({ description: STATS_DESCRIPTION, public: false, files }) }, false);
  if (!created?.id) throw new StatsError('GitHub did not return a gist ID.');
  return created.id as string;
}

export async function writeMoneyStats(token: string, id: string, money: Stats['money'], updated: string): Promise<void> {
  const files = { [MONEY_FILE]: { content: JSON.stringify({ version: 1, updated, money }, null, 1) } };
  await gh(token, `/gists/${id}`, { method: 'PATCH', body: JSON.stringify({ description: MONEY_DESCRIPTION, files }) }, false);
}

// ---------- Running the sync from the page ----------
export const REPO = 'Ey3Three/focus';
export const WORKFLOW = 'stats-sync.yml';

/** Reads a GitHub Actions token from focus.actions.v1 or the shared ey3three.actions.v1 key. */
export function readActionsToken(): string | undefined {
  for (const key of [ACTIONS_KEY, SHARED_ACTIONS_KEY]) {
    const raw = readRaw(key);
    if (!raw) continue;
    try {
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed === 'string' && parsed.trim()) return parsed.trim();
      if (isObj(parsed) && typeof parsed.token === 'string' && parsed.token.trim()) return parsed.token.trim();
    } catch {
      if (raw.trim()) return raw.trim();
    }
  }
  return undefined;
}

/** Saves a GitHub Actions token to both focus.actions.v1 and the shared ey3three.actions.v1 key. */
export function saveActionsToken(token: string): void {
  const tok = token.trim();
  if (!tok) return;
  writeJson(ACTIONS_KEY, { token: tok });
  writeJson(SHARED_ACTIONS_KEY, { token: tok });
}

function abortError(): Error {
  const err = new Error('Aborted');
  err.name = 'AbortError';
  return err;
}

function waitMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(abortError());
  return new Promise((resolve, reject) => {
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve(); }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function actions(token: string, path: string, init: RequestInit = {}) {
  if (init.signal?.aborted) throw abortError();
  let res: Response;
  try {
    res = await fetch(`${API}/repos/${REPO}/actions${path}`, {
      cache: 'no-store',
      ...init,
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${token}`,
        'X-GitHub-Api-Version': '2022-11-28',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
  } catch (err) {
    if (init.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw abortError();
    throw new StatsError('No connection.');
  }
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new StatsError('GitHub refused the sync token. It needs Actions: Read and write on Ey3Three/focus.');
  }
  if (!res.ok) throw new StatsError(`GitHub returned ${res.status}.`);
  return res.status === 204 ? null : res.json();
}

interface WorkflowRun {
  id?: number | string;
  status?: string;
  conclusion?: string | null;
}

/**
 * Starts the "Chart numbers from Notion" action and waits for it to finish.
 * `tick` gets the seconds waited so far. Resolves true when the run succeeded.
 */
export async function runSync(
  token: string,
  tick: (secs: number) => void,
  timeoutSecs = 240,
  signal?: AbortSignal,
  pollMs = 3000,
): Promise<boolean> {
  const started = Date.now();
  const before = await actions(token, `/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=1`, { signal });
  const lastId = Number(before?.workflow_runs?.[0]?.id) || 0;
  await actions(token, `/workflows/${WORKFLOW}/dispatches`, { method: 'POST', body: JSON.stringify({ ref: 'main' }), signal });
  let trackedId: number | null = null;
  for (;;) {
    await waitMs(pollMs, signal);
    const secs = Math.round((Date.now() - started) / 1000);
    tick(secs);
    if (secs > timeoutSecs) throw new StatsError('The sync is taking longer than usual. The numbers update when it finishes.');
    const res = await actions(token, `/workflows/${WORKFLOW}/runs?event=workflow_dispatch&per_page=5`, { signal });
    const runs: WorkflowRun[] = Array.isArray(res?.workflow_runs) ? res.workflow_runs : [];
    const run: WorkflowRun | undefined = trackedId !== null
      ? runs.find((r) => Number(r.id) === trackedId)
      : runs.find((r) => Number(r.id) > lastId);
    if (run && trackedId === null) trackedId = Number(run.id);
    if (run?.status === 'completed') return run.conclusion === 'success';
  }
}
