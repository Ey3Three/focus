// Live cross-app summaries read straight from the user's private GitHub gists
// (macros.json, yoga-journey.json, study-progress.json) using the same gist token.
import { mondayOf, nyDay } from './stats';
import { Store } from './store';

export const MACROS_FILE = 'macros.json';
export const YOGA_FILE = 'yoga-journey.json';
export const STUDY_FILE = 'study-progress.json';

const API = 'https://api.github.com';
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

export interface MacroTargets {
  kcal: number;
  p: number;
  c: number;
  f: number;
}

export const DEFAULT_MACRO_TARGETS: MacroTargets = {
  kcal: 2600,
  p: 215,
  f: 80,
  c: 255,
};

export interface LiveMacros {
  day: string;
  kcal: number;
  p: number;
  c: number;
  f: number;
  targets: MacroTargets;
  meals: number;
  weight: { day: string; lb: number } | null;
}

export interface LiveYoga {
  day: string;
  loggedToday: boolean;
  durationToday: number | null;
  weekCount: number;
}

export interface LiveStudy {
  day: string;
  reviewsToday: number;
  dumpsToday: number;
  activeDays7d: number;
}

export interface LiveApps {
  macros: LiveMacros | null;
  yoga: LiveYoga | null;
  study: LiveStudy | null;
}

export interface LiveGistIds {
  macrosGistId?: string;
  yogaGistId?: string;
  studyGistId?: string;
}

const isObj = (v: unknown): v is Record<string, any> => Boolean(v && typeof v === 'object' && !Array.isArray(v));

function toNonNegNum(v: unknown): number {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

function addDays(day: string, delta: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** Extract today's macro totals, targets, meal count, and latest weigh-in (<= today) from macros.json. */
export function extractTodayMacros(raw: unknown, today: string): LiveMacros | null {
  if (!isObj(raw)) return null;

  const dayObj = isObj(raw.days) && isObj(raw.days[today]) ? raw.days[today] : null;
  const entries: unknown[] = dayObj && Array.isArray(dayObj.entries) ? dayObj.entries : [];

  let kcal = 0;
  let p = 0;
  let c = 0;
  let f = 0;
  let meals = 0;

  for (const item of entries) {
    if (!isObj(item)) continue;
    meals++;
    const sv = toNonNegNum(item.servings);
    const per = isObj(item.per) ? item.per : {};
    const perP = toNonNegNum(per.p);
    const perC = toNonNegNum(per.c);
    const perF = toNonNegNum(per.f);
    const perKcal = toNonNegNum(per.kcal) || (perP * 4 + perC * 4 + perF * 9);
    kcal += perKcal * sv;
    p += perP * sv;
    c += perC * sv;
    f += perF * sv;
  }

  const rawTargets = isObj(raw.profile) && isObj(raw.profile.targets) ? raw.profile.targets : {};
  const targetVal = (v: unknown, fallback: number) => {
    const n = toNonNegNum(v);
    return n > 0 ? Math.round(n) : fallback;
  };
  const targets: MacroTargets = {
    kcal: targetVal(rawTargets.kcal, DEFAULT_MACRO_TARGETS.kcal),
    p: targetVal(rawTargets.p, DEFAULT_MACRO_TARGETS.p),
    c: targetVal(rawTargets.c, DEFAULT_MACRO_TARGETS.c),
    f: targetVal(rawTargets.f, DEFAULT_MACRO_TARGETS.f),
  };

  let weight: { day: string; lb: number } | null = null;
  const weightEntries: [string, unknown][] = Array.isArray(raw.weights)
    ? raw.weights
        .filter((pair): pair is [unknown, unknown] => Array.isArray(pair) && pair.length >= 2 && typeof pair[0] === 'string')
        .map(([d, v]) => [d as string, v])
    : isObj(raw.weights)
      ? Object.entries(raw.weights)
      : [];

  for (const [day, val] of weightEntries) {
    if (!DAY_RE.test(day) || day > today) continue;
    const lb = typeof val === 'number'
      ? (Number.isFinite(val) ? val : 0)
      : isObj(val)
        ? toNonNegNum(val.lb)
        : toNonNegNum(val);
    if (lb <= 0) continue;
    if (!weight || day > weight.day) {
      weight = { day, lb: Math.round(lb * 10) / 10 };
    }
  }

  return {
    day: today,
    kcal: Math.round(kcal),
    p: Math.round(p),
    c: Math.round(c),
    f: Math.round(f),
    targets,
    meals,
    weight,
  };
}

/** Extract today's practice status/duration and current Monday–Sunday week log count from yoga-journey.json. */
export function extractTodayYoga(raw: unknown, today: string): LiveYoga | null {
  if (!isObj(raw)) return null;
  const logs = isObj(raw.logs) ? raw.logs : {};
  const todayEntry = isObj(logs[today]) ? logs[today] : null;
  const dur = todayEntry ? toNonNegNum(todayEntry.duration) : 0;

  const weekStart = mondayOf(today);
  let weekCount = 0;
  for (const [day, entry] of Object.entries(logs)) {
    if (!DAY_RE.test(day) || day < weekStart || day > today) continue;
    if (isObj(entry)) weekCount++;
  }

  return {
    day: today,
    loggedToday: Boolean(todayEntry),
    durationToday: dur > 0 ? Math.round(dur) : null,
    weekCount,
  };
}

/** Extract today's review count, brain dump count, and distinct active study days in the last 7 days from study-progress.json. */
export function extractTodayStudy(raw: unknown, today: string): LiveStudy | null {
  if (!isObj(raw)) return null;
  const events: unknown[] = Array.isArray(raw.events) ? raw.events : [];
  const windowStart = addDays(today, -6);

  let reviewsToday = 0;
  let dumpsToday = 0;
  const activeDays = new Set<string>();

  for (const item of events) {
    if (!isObj(item)) continue;
    if (typeof item.ts !== 'number' || !Number.isFinite(item.ts)) continue;
    const d = new Date(item.ts);
    if (Number.isNaN(d.getTime())) continue;
    const day = nyDay(d.toISOString());

    const isReview = item.kind === undefined;
    const isDump = item.kind === 'note' && item.note === 'dump';
    if (!isReview && !isDump) continue;

    if (isReview && day === today) reviewsToday++;
    if (isDump && day === today) dumpsToday++;
    if (day >= windowStart && day <= today) activeDays.add(day);
  }

  return {
    day: today,
    reviewsToday,
    dumpsToday,
    activeDays7d: activeDays.size,
  };
}

/** Total focus minutes logged on `today` across all blocks in a Focus store. */
export function todayFocusMinutes(store: Store | null, today: string): number {
  if (!store) return 0;
  return Object.values(store.sessions)
    .filter((s) => nyDay(s.start) === today)
    .reduce((sum, s) => sum + s.minutes, 0);
}

// ---------- GitHub gist fetching ----------

function ghHeaders(token: string): Record<string, string> {
  return {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

/** Find multiple gist IDs by filename in a single paginated /gists pass. */
export async function findGistsByFiles(
  token: string,
  filenames: readonly string[],
): Promise<Record<string, string | undefined>> {
  const out: Record<string, string | undefined> = {};
  const remaining = new Set(filenames);
  if (!remaining.size) return out;

  for (let page = 1; page <= 10 && remaining.size > 0; page++) {
    let res: Response;
    try {
      res = await fetch(`${API}/gists?per_page=100&page=${page}`, {
        cache: 'no-store',
        headers: ghHeaders(token),
      });
    } catch {
      break;
    }
    if (!res.ok) break;
    const gists = (await res.json().catch(() => null)) as unknown;
    if (!Array.isArray(gists) || gists.length === 0) break;
    for (const g of gists) {
      if (!isObj(g) || typeof g.id !== 'string' || !isObj(g.files)) continue;
      for (const file of [...remaining]) {
        if (g.files[file]) {
          out[file] = g.id;
          remaining.delete(file);
        }
      }
      if (remaining.size === 0) break;
    }
    if (gists.length < 100) break;
  }

  return out;
}

type ReadResult =
  | { status: 'ok'; data: unknown }
  | { status: 'missing' }
  | { status: 'error' };

async function readGistFileJson(token: string, id: string, filename: string): Promise<ReadResult> {
  let res: Response;
  try {
    res = await fetch(`${API}/gists/${id}`, {
      cache: 'no-store',
      headers: ghHeaders(token),
    });
  } catch {
    return { status: 'error' };
  }
  if (res.status === 404) return { status: 'missing' };
  if (!res.ok) return { status: 'error' };
  const gist = (await res.json().catch(() => null)) as unknown;
  const file = isObj(gist) && isObj(gist.files) && isObj(gist.files[filename]) ? gist.files[filename] : null;
  if (!file) return { status: 'missing' };

  let text: string;
  if (file.truncated && typeof file.raw_url === 'string') {
    let rawRes: Response;
    try {
      rawRes = await fetch(file.raw_url, { cache: 'no-store' });
    } catch {
      return { status: 'error' };
    }
    if (!rawRes.ok) return { status: 'error' };
    text = await rawRes.text();
  } else if (typeof file.content === 'string') {
    text = file.content;
  } else {
    return { status: 'missing' };
  }

  try {
    return { status: 'ok', data: JSON.parse(text) };
  } catch {
    return { status: 'error' };
  }
}

/** Read and JSON-parse a single file from a private gist, returning null if missing or unreadable. */
export async function readGistJson(token: string, id: string, filename: string): Promise<unknown | null> {
  const res = await readGistFileJson(token, id, filename);
  return res.status === 'ok' ? res.data : null;
}

/**
 * Find any uncached app gist IDs in a single paginated /gists scan, then fetch
 * macros.json, yoga-journey.json, and study-progress.json in parallel.
 */
export async function fetchLiveApps(
  token: string,
  cachedIds: LiveGistIds = {},
  today: string = nyDay(new Date().toISOString()),
): Promise<{ live: LiveApps; ids: LiveGistIds }> {
  const ids: LiveGistIds = {
    ...(cachedIds.macrosGistId ? { macrosGistId: cachedIds.macrosGistId } : {}),
    ...(cachedIds.yogaGistId ? { yogaGistId: cachedIds.yogaGistId } : {}),
    ...(cachedIds.studyGistId ? { studyGistId: cachedIds.studyGistId } : {}),
  };

  const missingFiles: string[] = [];
  if (!ids.macrosGistId) missingFiles.push(MACROS_FILE);
  if (!ids.yogaGistId) missingFiles.push(YOGA_FILE);
  if (!ids.studyGistId) missingFiles.push(STUDY_FILE);

  if (missingFiles.length > 0) {
    const found = await findGistsByFiles(token, missingFiles);
    if (found[MACROS_FILE]) ids.macrosGistId = found[MACROS_FILE];
    if (found[YOGA_FILE]) ids.yogaGistId = found[YOGA_FILE];
    if (found[STUDY_FILE]) ids.studyGistId = found[STUDY_FILE];
  }

  const [macrosRes, yogaRes, studyRes] = await Promise.allSettled([
    ids.macrosGistId ? readGistFileJson(token, ids.macrosGistId, MACROS_FILE) : Promise.resolve<ReadResult>({ status: 'missing' }),
    ids.yogaGistId ? readGistFileJson(token, ids.yogaGistId, YOGA_FILE) : Promise.resolve<ReadResult>({ status: 'missing' }),
    ids.studyGistId ? readGistFileJson(token, ids.studyGistId, STUDY_FILE) : Promise.resolve<ReadResult>({ status: 'missing' }),
  ]);

  let macros: LiveMacros | null = null;
  if (macrosRes.status === 'fulfilled') {
    if (macrosRes.value.status === 'ok') macros = extractTodayMacros(macrosRes.value.data, today);
    else if (macrosRes.value.status === 'missing') delete ids.macrosGistId;
  }

  let yoga: LiveYoga | null = null;
  if (yogaRes.status === 'fulfilled') {
    if (yogaRes.value.status === 'ok') yoga = extractTodayYoga(yogaRes.value.data, today);
    else if (yogaRes.value.status === 'missing') delete ids.yogaGistId;
  }

  let study: LiveStudy | null = null;
  if (studyRes.status === 'fulfilled') {
    if (studyRes.value.status === 'ok') study = extractTodayStudy(studyRes.value.data, today);
    else if (studyRes.value.status === 'missing') delete ids.studyGistId;
  }

  return {
    live: { macros, yoga, study },
    ids,
  };
}
