// The Extended Brain in Notion: reading the chart numbers (scripts/stats-sync.ts)
// and making each day's daily log (scripts/daily-log.ts).
import {
  countByDay, countByWeek, Debt, IdentityBar, nyDay, ProjectBar, Ratio, readRatio, rosterCounts, shortTrack, Stats,
} from './stats';

export const IDS = {
  tasks: '173da0eb-6b0e-8112-b9d8-000b070917fd',      // Tasks [EB]
  projects: '173da0eb-6b0e-8113-8ec1-000bf90c4cfb',   // Projects [EB]
  habits: '173da0eb-6b0e-81cb-ad2e-000b14897693',     // Habit Tracker [EB]
  domains: '173da0eb-6b0e-8143-8e3f-000b5d954fef',    // Domains [EB]
  identity: '173da0eb-6b0e-813e-9725-000bdbd8c870',   // Identity [EB]
  notes: '173da0eb-6b0e-813b-8e09-000b572cbdbe',      // Notes [EB]
  log: '173da0eb-6b0e-812e-957f-000b3f3b5541',        // Log Database [EB]
  ask: '9b56c481-336b-45aa-9a6d-62239e19c3b0',        // Ask Ledger: Lead & Close Tracker
  debts: '309da0eb-6b0e-808b-9a4a-000b48bd7e2a',      // Debts (Financial Dashboard)
  snapshot: '3d9a2980-eb74-4bab-b790-18a72d092580',   // 💰 Daily Snapshot
  roster: 'a4aa9360-aa9e-4c6f-839a-ad8c3b316c15',     // March 2027 Intensive: Roster, Rooms & Deposit Tracker
  intensive: '3ebda0eb-6b0e-809e-a4f5-e64e4ff28d47',  // Projects [EB]: Intensive (its due date)
  todayTemplate: '173da0eb-6b0e-8161-b351-ca4d67f25b17', // Log Database [EB]: @Today template
  habitStats: '173da0eb-6b0e-8123-930e-d08f4b3a35c0', // habit stax [EB] row every daily log links to
  // The tick-box habits every daily log links to through Habit days (as the @Today template does):
  // Study Block, Rehearsal, Daily Shutdown, Weekly Review.
  tickHabits: [
    '41bda0eb-6b0e-81a2-b1f9-d833888ed944', '41bda0eb-6b0e-81a9-a963-e62e09b4e5f0',
    '41bda0eb-6b0e-8199-a02e-c6be16e95d64', '41bda0eb-6b0e-8140-8019-f38763aea330',
  ],
};
const NOTION_VERSION = '2025-09-03';

export type Notion = (path: string, method?: string, body?: unknown) => Promise<any>;

/** A Notion API caller that retries rate limits, server errors, and transient network failures. */
export function notionClient(token: string, fetcher: typeof fetch = fetch, baseDelayMs = 1000): Notion {
  return async (path, method = 'GET', body) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      let res: Response;
      try {
        res = await fetcher(`https://api.notion.com/v1${path}`, {
          method,
          headers: { Authorization: `Bearer ${token}`, 'Notion-Version': NOTION_VERSION, 'Content-Type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined,
        });
      } catch {
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, (2 ** attempt) * baseDelayMs));
          continue;
        }
        throw new NotionError(503, 'Notion network request failed; try again later.');
      }
      if (res.status === 429 || res.status >= 500) {
        if (attempt < 3) {
          await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 2 ** attempt) * baseDelayMs));
          continue;
        }
        throw new NotionError(res.status, 'Notion kept failing; try again later.');
      }
      const json: any = await res.json().catch(() => ({}));
      if (!res.ok) {
        const hint = res.status === 404 || res.status === 403
          ? ' Connect it in Notion: Dashboard: i3 Brain → ••• → Connections → add the connection the Log Database uses.' : '';
        throw new NotionError(res.status, `${res.status}: ${json.message || res.statusText}.${hint}`);
      }
      return json;
    }
    throw new NotionError(503, 'Notion kept failing; try again later.');
  };
}
export class NotionError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

async function mapLimit<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** Every page a data source query returns, across pages of results. */
export async function queryAll(n: Notion, ds: string, body: Record<string, unknown> = {}): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await n(`/data_sources/${ds}/query`, 'POST', { page_size: 100, ...body, ...(cursor ? { start_cursor: cursor } : {}) });
    out.push(...res.results.filter((p: any) => !p.in_trash && !p.archived));
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out;
}

/** A formula or rollup read through the property endpoint, which counts every related page (a queried page stops at 25). */
export async function exact(n: Notion, page: any, name: string): Promise<string | number | null> {
  const id = page.properties?.[name]?.id;
  if (!id) return null;
  let item: any = null;
  let cursor: string | undefined;
  do {
    const res = await n(`/pages/${page.id}/properties/${encodeURIComponent(id)}${cursor ? `?start_cursor=${encodeURIComponent(cursor)}` : ''}`);
    item = res.object === 'list' ? res.property_item : res;
    cursor = res.object === 'list' && res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  if (item?.type === 'formula') return item.formula?.string ?? item.formula?.number ?? null;
  if (item?.type === 'rollup') return item.rollup?.number ?? null;
  return null;
}
const num = (v: string | number | null) => (typeof v === 'number' ? v : Number(v) || 0);
export const plain = (rich: any[] | undefined) => (rich || []).map((t: any) => t.plain_text).join('').trim();
export const titleOf = (p: any, name: string) => plain(p.properties?.[name]?.title);
const isDone = (p: any) => p.properties?.done?.checkbox === true || p.properties?.Status?.status?.name === '✅';
const isTrashed = (p: any) => p.properties?.Status?.status?.name === '🗑️';
const text = (s: string) => [{ type: 'text', text: { content: s.slice(0, 2000) } }];
/** "December 12, 2026": the name every daily log carries. */
export const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' });
const addDays = (day: string, d: number) => { const x = new Date(`${day}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + d); return x.toISOString().slice(0, 10); };

// ---------- Chart sections ----------
export const SECTIONS = ['habits', 'tasks', 'projects', 'study', 'identities', 'inbox', 'closes', 'intensive', 'money'] as const;
export type Section = (typeof SECTIONS)[number];

async function habits(n: Notion): Promise<Pick<Stats, 'habits'>> {
  const pages = await queryAll(n, IDS.habits, {
    filter: { and: [
      { property: 'Status', status: { equals: 'Active' } },
      { property: 'Logged by', select: { is_not_empty: true } },
    ] },
    sorts: [{ property: 'target/week', direction: 'descending' }],
  });
  const out: Ratio[] = await mapLimit(pages, 3, async (p) => ({ name: titleOf(p, 'name'), ...readRatio(String(await exact(n, p, 'This week') ?? '')) }));
  return { habits: out };
}

async function tasks(n: Notion, today: string): Promise<Pick<Stats, 'tasksByWeek'>> {
  const since = addDays(today, -7 * 8 - 7);
  const pages = (await queryAll(n, IDS.tasks, {
    filter: { and: [
      { or: [{ property: 'done', checkbox: { equals: true } }, { property: 'Status', status: { equals: '✅' } }] },
      { or: [{ property: 'Calendar', date: { on_or_after: since } }, { timestamp: 'last_edited_time', last_edited_time: { on_or_after: since } }] },
    ] },
  })).filter((p) => !isTrashed(p));
  // A done task counts in the week of its Calendar day, or of its last edit when it has none.
  return { tasksByWeek: countByWeek(pages.map((p) => nyDay(p.properties?.Calendar?.date?.start || p.last_edited_time)), today) };
}

async function projects(n: Notion): Promise<Pick<Stats, 'projects'>> {
  const pages = await queryAll(n, IDS.projects, {
    filter: { and: [
      { property: 'progress', status: { equals: 'In progress' } },
      { property: 'type', select: { equals: 'Short term' } },
    ] },
    sorts: [{ property: 'due', direction: 'ascending' }],
  });
  const out: ProjectBar[] = await mapLimit(pages, 3, async (p) => {
    const live = (await queryAll(n, IDS.tasks, { filter: { property: 'Project', relation: { contains: p.id } } })).filter((t) => !isTrashed(t));
    const due = p.properties?.due?.date?.start;
    return { name: titleOf(p, 'Name'), done: live.filter(isDone).length, live: live.length, due: due ? nyDay(due) : null };
  });
  return { projects: out };
}

async function study(n: Notion): Promise<Pick<Stats, 'study'>> {
  const pages = await queryAll(n, IDS.domains, { filter: { property: 'Name', title: { contains: 'Track' } } });
  const out = await mapLimit(pages, 3, async (p) => ({ name: shortTrack(titleOf(p, 'Name')), ...readRatio(String(await exact(n, p, 'Study bar') ?? '')) }));
  return { study: out.sort((a, b) => a.name.localeCompare(b.name)) };
}

async function identities(n: Notion): Promise<Pick<Stats, 'identities'>> {
  const pages = (await queryAll(n, IDS.identity, { filter: { property: 'status', select: { equals: 'active' } } }))
    .filter((p) => !/personal files/i.test(titleOf(p, 'Name'))); // a container, not an identity
  const out: IdentityBar[] = await mapLimit(pages, 3, async (p) => {
    const tasksDone = await exact(n, p, 'Tasks done');
    const tasksLive = await exact(n, p, 'Tasks live');
    const habitXp = await exact(n, p, 'Habit XP');
    const study7d = await exact(n, p, 'Study 7d');
    return { name: titleOf(p, 'Name'), tasksDone: num(tasksDone), tasksLive: num(tasksLive), habitXp: num(habitXp), study7d: num(study7d) };
  });
  return { identities: out };
}

/** The Task Inbox and Notes Inbox, by the same rules as their views on Deep Work Mode. */
async function inbox(n: Notion, today: string): Promise<Pick<Stats, 'inbox' | 'captures'>> {
  const [taskPages, notes] = await Promise.all([
    queryAll(n, IDS.tasks, {
      filter: { and: [
        { or: [{ property: 'Calendar', date: { is_empty: true } }, { property: 'send back to inbox', formula: { checkbox: { equals: true } } }] },
        { property: 'task status', formula: { string: { does_not_contain: '✅' } } },
        { property: 'Type', multi_select: { is_empty: true } },
      ] },
    }),
    queryAll(n, IDS.notes, {
      filter: { and: [
        { property: 'Project', relation: { is_empty: true } },
        { property: 'Domain', relation: { is_empty: true } },
        { property: 'routed', checkbox: { equals: false } },
      ] },
    }),
  ]);
  const inTasks = taskPages.filter((p) => {
    const recycled = p.properties?.['Recycle Bin']?.formula?.boolean === true;
    const tag = p.properties?.Tag?.select?.name;
    return !recycled || (tag !== 'duty' && tag !== 'need');
  });
  return { inbox: { tasks: inTasks.length, notes: notes.length }, captures: countByDay(notes.map((x) => nyDay(x.created_time)), today) };
}

async function closes(n: Notion): Promise<Pick<Stats, 'closes'>> {
  const pages = await queryAll(n, IDS.ask, {
    filter: { property: 'Follow Up Needed', checkbox: { equals: true } },
    sorts: [{ property: 'Date Asked', direction: 'ascending' }],
  });
  const asked = pages
    .map((p) => p.properties?.['Date Asked']?.date?.start)
    .filter(Boolean)
    .map((d) => nyDay(d as string));
  return { closes: { waiting: pages.length, oldest: asked[0] || null, names: pages.map((p) => titleOf(p, 'Name')).filter(Boolean) } };
}

async function blockChildren(n: Notion, id: string): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await n(`/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${encodeURIComponent(cursor)}` : ''}`);
    out.push(...res.results);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out;
}

async function intensive(n: Notion): Promise<Pick<Stats, 'intensive'>> {
  const blocks = (await blockChildren(n, IDS.roster)).filter((b) => b.type === 'table');
  const tables = await mapLimit(blocks, 3, async (b) => (await blockChildren(n, b.id))
    .filter((r) => r.type === 'table_row').map((r) => r.table_row.cells.map((c: any[]) => plain(c))));
  const counts = rosterCounts(tables);
  if (!counts) throw new Error('the Bed Board or the reconciliation table changed shape on the roster page');
  const project = await n(`/pages/${IDS.intensive}`);
  const start = project.properties?.due?.date?.start;
  return { intensive: { ...counts, start: start ? nyDay(start) : null } };
}

async function money(n: Notion): Promise<Pick<Stats, 'money'>> {
  const [debtPages, snap] = await Promise.all([
    queryAll(n, IDS.debts, { filter: { property: 'Active?', checkbox: { equals: true } } }),
    n(`/data_sources/${IDS.snapshot}/query`, 'POST', { page_size: 10, sorts: [{ timestamp: 'created_time', direction: 'descending' }] })
      .then((r) => (r.results || []).find((p: any) => !p.in_trash && !p.archived)),
  ]);
  const debts: Debt[] = debtPages.map((p) => ({ name: titleOf(p, 'Name'), balance: p.properties?.Balance?.number ?? 0, start: p.properties?.['Starting Balance']?.number ?? 0 }));
  return { money: {
    debts,
    bank: snap?.properties?.['Bank Balance']?.number ?? null,
    committed: snap?.properties?.['Committed Next 10 Days']?.number ?? null,
    day: snap ? nyDay(snap.created_time) : null,
  } };
}

/** One section of the chart numbers. */
export function readSection(n: Notion, s: Section, today: string): Promise<Partial<Stats>> {
  switch (s) {
    case 'habits': return habits(n);
    case 'tasks': return tasks(n, today);
    case 'projects': return projects(n);
    case 'study': return study(n);
    case 'identities': return identities(n);
    case 'inbox': return inbox(n, today);
    case 'closes': return closes(n);
    case 'intensive': return intensive(n);
    case 'money': return money(n);
  }
}

export const LABELS: Record<Section, string> = {
  habits: 'Habits', tasks: 'Tasks', projects: 'Projects', study: 'Study', identities: 'Identities',
  inbox: 'Inbox', closes: 'Closes', intensive: 'Intensive', money: 'Money',
};

export const emptyStats = (): Stats => ({
  version: 1, updated: new Date().toISOString(), habits: [], tasksByWeek: [], projects: [], study: [], identities: [],
  inbox: null, captures: [], closes: null, intensive: null, money: null, missing: [],
});

/**
 * Lays freshly read sections over the last numbers. A section that failed keeps
 * its last numbers and is named in `missing`; one read this time clears its entry.
 */
export function mergeSections(before: Stats | null, read: { section: Section; data?: Partial<Stats>; error?: string }[]): Stats {
  const out: Stats = { ...(before || emptyStats()), updated: new Date().toISOString() };
  const missing = new Map((before?.missing || []).map((m) => [m.split(':')[0], m]));
  read.forEach((r) => {
    if (r.data) { Object.assign(out, r.data); missing.delete(LABELS[r.section]); }
    else missing.set(LABELS[r.section], `${LABELS[r.section]}: ${r.error || 'not read'}`);
  });
  out.missing = [...missing.values()];
  return out;
}

export interface SectionResult { section: Section; data?: Partial<Stats>; error?: string }

export async function readSections(n: Notion, today: string, sections: readonly Section[] = SECTIONS): Promise<SectionResult[]> {
  const read: SectionResult[] = [];
  for (const s of sections) {
    try { read.push({ section: s, data: await readSection(n, s, today) }); } catch (err) {
      read.push({ section: s, error: err instanceof Error ? err.message : String(err) });
    }
  }
  return read;
}

export async function readAll(n: Notion, today: string, before: Stats | null, sections: readonly Section[] = SECTIONS): Promise<Stats> {
  return mergeSections(before, await readSections(n, today, sections));
}

// ---------- Today's daily log ----------
async function findTodayLog(n: Notion, day: string): Promise<any | null> {
  const found = (await n(`/data_sources/${IDS.log}/query`, 'POST', {
    page_size: 5,
    filter: { and: [
      { property: 'Select', select: { equals: 'daily log' } },
      { property: 'Name', title: { equals: dayName(day) } },
    ] },
    sorts: [{ timestamp: 'created_time', direction: 'ascending' }],
  })).results.filter((p: any) => !p.in_trash && !p.archived);
  return found.length ? found[0] : null;
}

/** Finds or creates today's daily log in one query, reporting whether it was newly created. */
export async function ensureTodayLog(n: Notion, day: string): Promise<{ page: any; created: boolean }> {
  const existing = await findTodayLog(n, day);
  if (existing) return { page: existing, created: false };
  const properties = {
    Name: { title: text(dayName(day)) },
    Select: { select: { name: 'daily log' } },
    'Habit days': { relation: IDS.tickHabits.map((id) => ({ id })) },
    '😉 stats': { relation: [{ id: IDS.habitStats }] },
  };
  const parent = { type: 'data_source_id', data_source_id: IDS.log };
  try {
    // The template brings the Collect, Calculate and Correct sections with their buttons.
    const page = await n('/pages', 'POST', { parent, properties, template: { type: 'template_id', template_id: IDS.todayTemplate } });
    return { page, created: true };
  } catch (err) {
    if (err instanceof NotionError && err.status === 400) {
      const page = await n('/pages', 'POST', { parent, properties });
      return { page, created: true };
    }
    throw err;
  }
}

/** Today's daily log in Log Database [EB], made from the @Today template when it isn't there yet. */
export async function todayLog(n: Notion, day: string, create = true): Promise<any | null> {
  if (!create) return findTodayLog(n, day);
  return (await ensureTodayLog(n, day)).page;
}
