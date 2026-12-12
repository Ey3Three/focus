// Reads the Extended Brain in Notion and writes the chart numbers into one
// private gist (eb-stats.json), which the Stats page (?view=stats) draws.
// It only reads Notion. Each section is read on its own, so one database the
// connection can't reach leaves that card empty and the rest still update.
// Run by .github/workflows/stats-sync.yml, hourly and from the page's Refresh.
// Locally: NOTION_TOKEN=… GIST_TOKEN=… npm run stats:sync [-- --dry-run]
import {
  countByDay, countByWeek, Debt, findStatsGist, IdentityBar, nyDay, ProjectBar, Ratio, readRatio, readStats, rosterCounts, shortTrack, Stats, writeStats,
} from '../src/stats';

const TASKS_DS = '173da0eb-6b0e-8112-b9d8-000b070917fd';     // Tasks [EB]
const PROJECTS_DS = '173da0eb-6b0e-8113-8ec1-000bf90c4cfb';  // Projects [EB]
const HABITS_DS = '173da0eb-6b0e-81cb-ad2e-000b14897693';    // Habit Tracker [EB]
const DOMAINS_DS = '173da0eb-6b0e-8143-8e3f-000b5d954fef';   // Domains [EB]
const IDENTITY_DS = '173da0eb-6b0e-813e-9725-000bdbd8c870';  // Identity [EB]
const NOTES_DS = '173da0eb-6b0e-813b-8e09-000b572cbdbe';     // Notes [EB]
const ASK_DS = '9b56c481-336b-45aa-9a6d-62239e19c3b0';       // Ask Ledger: Lead & Close Tracker
const DEBTS_DS = '309da0eb-6b0e-808b-9a4a-000b48bd7e2a';     // Debts (Financial Dashboard)
const SNAPSHOT_DS = '3d9a2980-eb74-4bab-b790-18a72d092580';  // 💰 Daily Snapshot
const ROSTER_PAGE = 'a4aa9360-aa9e-4c6f-839a-ad8c3b316c15';  // March 2027 Intensive: Roster, Rooms & Deposit Tracker
const INTENSIVE_PROJECT = '3ebda0eb-6b0e-809e-a4f5-e64e4ff28d47'; // Projects [EB]: Intensive (its due date)
const NOTION_VERSION = '2025-09-03';
const DRY = process.argv.includes('--dry-run');
const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const GIST_TOKEN = process.env.GIST_TOKEN || '';

async function notion(path: string, method = 'GET', body?: unknown): Promise<any> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(`https://api.notion.com/v1${path}`, {
      method,
      headers: { Authorization: `Bearer ${NOTION_TOKEN}`, 'Notion-Version': NOTION_VERSION, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (res.status === 429 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, (Number(res.headers.get('retry-after')) || 2 ** attempt) * 1000));
      continue;
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const hint = res.status === 404 || res.status === 403
        ? ' Connect it in Notion: Dashboard: i3 Brain → ••• → Connections → add the connection the Log Database uses.' : '';
      throw new Error(`${res.status}: ${json.message || res.statusText}.${hint}`);
    }
    return json;
  }
  throw new Error('Notion kept failing; try again later.');
}

/** Every page a data source query returns, across pages of results. */
async function queryAll(ds: string, body: Record<string, unknown> = {}): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion(`/data_sources/${ds}/query`, 'POST', { page_size: 100, ...body, ...(cursor ? { start_cursor: cursor } : {}) });
    out.push(...res.results.filter((p: any) => !p.in_trash && !p.archived));
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out;
}

/**
 * A formula or rollup value read through the property endpoint, which counts
 * every related page. (The value on a queried page stops counting at 25.)
 */
async function exact(page: any, name: string): Promise<string | number | null> {
  const id = page.properties?.[name]?.id;
  if (!id) return null;
  let item: any = null;
  let cursor: string | undefined;
  do {
    const res = await notion(`/pages/${page.id}/properties/${encodeURIComponent(id)}${cursor ? `?start_cursor=${cursor}` : ''}`);
    item = res.object === 'list' ? res.property_item : res;
    cursor = res.object === 'list' && res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  if (item?.type === 'formula') return item.formula?.string ?? item.formula?.number ?? null;
  if (item?.type === 'rollup') return item.rollup?.number ?? null;
  return null;
}
const num = (v: string | number | null) => (typeof v === 'number' ? v : Number(v) || 0);

const plain = (rich: any[] | undefined) => (rich || []).map((t: any) => t.plain_text).join('').trim();
const title = (p: any, name: string) => plain(p.properties?.[name]?.title);
const isDone = (p: any) => p.properties?.done?.checkbox === true || p.properties?.Status?.status?.name === '✅';
const isTrashed = (p: any) => p.properties?.Status?.status?.name === '🗑️';

async function habits(): Promise<Ratio[]> {
  const pages = await queryAll(HABITS_DS, {
    filter: { and: [
      { property: 'Status', status: { equals: 'Active' } },
      { property: 'Logged by', select: { is_not_empty: true } },
    ] },
    sorts: [{ property: 'target/week', direction: 'descending' }],
  });
  const out: Ratio[] = [];
  for (const p of pages) out.push({ name: title(p, 'name'), ...readRatio(String(await exact(p, 'This week') ?? '')) });
  return out;
}

async function tasksByWeek(today: string) {
  const pages = await queryAll(TASKS_DS, {
    filter: { or: [
      { property: 'done', checkbox: { equals: true } },
      { property: 'Status', status: { equals: '✅' } },
    ] },
  });
  // A done task counts in the week of its Calendar day, or of its last edit when it has none.
  return countByWeek(pages.map((p) => nyDay(p.properties?.Calendar?.date?.start || p.last_edited_time)), today);
}

async function projects(): Promise<ProjectBar[]> {
  const pages = await queryAll(PROJECTS_DS, {
    filter: { and: [
      { property: 'progress', status: { equals: 'In progress' } },
      { property: 'type', select: { equals: 'Short term' } },
    ] },
    sorts: [{ property: 'due', direction: 'ascending' }],
  });
  const out: ProjectBar[] = [];
  for (const p of pages) {
    const tasks = (await queryAll(TASKS_DS, { filter: { property: 'Project', relation: { contains: p.id } } })).filter((t) => !isTrashed(t));
    out.push({ name: title(p, 'Name'), done: tasks.filter(isDone).length, live: tasks.length, due: p.properties?.due?.date?.start || null });
  }
  return out;
}

async function study(): Promise<Ratio[]> {
  const pages = await queryAll(DOMAINS_DS, { filter: { property: 'Name', title: { contains: 'Track' } } });
  const out: Ratio[] = [];
  for (const p of pages) out.push({ name: shortTrack(title(p, 'Name')), ...readRatio(String(await exact(p, 'Study bar') ?? '')) });
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

async function identities(): Promise<IdentityBar[]> {
  const pages = await queryAll(IDENTITY_DS, { filter: { property: 'status', select: { equals: 'active' } } });
  const out: IdentityBar[] = [];
  for (const p of pages) {
    const name = title(p, 'Name');
    if (/personal files/i.test(name)) continue; // a container, not an identity
    out.push({
      name,
      tasksDone: num(await exact(p, 'Tasks done')),
      tasksLive: num(await exact(p, 'Tasks live')),
      habitXp: num(await exact(p, 'Habit XP')),
      study7d: num(await exact(p, 'Study 7d')),
    });
  }
  return out;
}

/** The Task Inbox and Notes Inbox, by the same rules as their views on Deep Work Mode. */
async function inboxes(today: string) {
  const tasks = (await queryAll(TASKS_DS, {
    filter: { and: [
      { or: [
        { property: 'Calendar', date: { is_empty: true } },
        { property: 'send back to inbox', formula: { checkbox: { equals: true } } },
      ] },
      { property: 'task status', formula: { string: { does_not_contain: '✅' } } },
      { property: 'Type', multi_select: { is_empty: true } },
    ] },
  })).filter((p) => {
    const recycled = p.properties?.['Recycle Bin']?.formula?.boolean === true;
    const tag = p.properties?.Tag?.select?.name;
    return !recycled || (tag !== 'duty' && tag !== 'need');
  });
  const notes = await queryAll(NOTES_DS, {
    filter: { and: [
      { property: 'Project', relation: { is_empty: true } },
      { property: 'Domain', relation: { is_empty: true } },
      { property: 'routed', checkbox: { equals: false } },
    ] },
  });
  return {
    inbox: { tasks: tasks.length, notes: notes.length },
    captures: countByDay(notes.map((n) => nyDay(n.created_time)), today),
  };
}

async function closes() {
  const pages = await queryAll(ASK_DS, {
    filter: { property: 'Follow Up Needed', checkbox: { equals: true } },
    sorts: [{ property: 'Date Asked', direction: 'ascending' }],
  });
  const asked = pages.map((p) => p.properties?.['Date Asked']?.date?.start).filter(Boolean) as string[];
  return { waiting: pages.length, oldest: asked[0] || null, names: pages.map((p) => title(p, 'Name')).filter(Boolean) };
}

async function blockChildren(id: string): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion(`/blocks/${id}/children?page_size=100${cursor ? `&start_cursor=${cursor}` : ''}`);
    out.push(...res.results);
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out;
}

async function intensive() {
  const tables: string[][][] = [];
  for (const b of await blockChildren(ROSTER_PAGE)) {
    if (b.type !== 'table') continue;
    const rows = await blockChildren(b.id);
    tables.push(rows.filter((r) => r.type === 'table_row').map((r) => r.table_row.cells.map((c: any[]) => plain(c))));
  }
  const counts = rosterCounts(tables);
  if (!counts) throw new Error('the Bed Board or the reconciliation table changed shape on the roster page');
  const project = await notion(`/pages/${INTENSIVE_PROJECT}`);
  return { ...counts, start: project.properties?.due?.date?.start || null };
}

async function money() {
  const debts: Debt[] = (await queryAll(DEBTS_DS, { filter: { property: 'Active?', checkbox: { equals: true } } }))
    .map((p) => ({ name: title(p, 'Name'), balance: p.properties?.Balance?.number ?? 0, start: p.properties?.['Starting Balance']?.number ?? 0 }));
  const snap = (await notion(`/data_sources/${SNAPSHOT_DS}/query`, 'POST', {
    page_size: 1,
    sorts: [{ timestamp: 'created_time', direction: 'descending' }],
  })).results[0];
  return {
    debts,
    bank: snap?.properties?.['Bank Balance']?.number ?? null,
    committed: snap?.properties?.['Committed Next 10 Days']?.number ?? null,
    day: snap ? nyDay(snap.created_time) : null,
  };
}

async function main() {
  if (!NOTION_TOKEN || (!GIST_TOKEN && !DRY)) throw new Error('Set NOTION_TOKEN and GIST_TOKEN.');
  const today = nyDay(new Date().toISOString());
  // A section that can't be read this time keeps the numbers it had.
  const id = GIST_TOKEN ? await findStatsGist(GIST_TOKEN) : undefined;
  const before = id ? await readStats(GIST_TOKEN, id) : null;
  const missing: string[] = [];
  async function read<T>(label: string, fn: () => Promise<T>, previous: T): Promise<T> {
    try { return await fn(); } catch (err) {
      missing.push(`${label}: ${err instanceof Error ? err.message : err}`);
      return previous;
    }
  }
  const box = await read('Inbox', () => inboxes(today), { inbox: before?.inbox ?? null, captures: before?.captures ?? [] });
  const stats: Stats = {
    version: 1,
    updated: new Date().toISOString(),
    habits: await read('Habits', habits, before?.habits ?? []),
    tasksByWeek: await read('Tasks', () => tasksByWeek(today), before?.tasksByWeek ?? []),
    projects: await read('Projects', projects, before?.projects ?? []),
    study: await read('Study', study, before?.study ?? []),
    identities: await read('Identities', identities, before?.identities ?? []),
    inbox: box.inbox,
    captures: box.captures,
    closes: await read('Closes', closes, before?.closes ?? null),
    intensive: await read('Intensive', intensive, before?.intensive ?? null),
    money: await read('Money', money, before?.money ?? null),
    missing,
  };
  missing.forEach((m) => console.log(`Not read: ${m}`));
  if (DRY) { console.log(JSON.stringify(stats, null, 1)); return; }
  // Nothing readable means the connection reaches none of the EB: leave the saved numbers alone and show red.
  if (missing.length >= 9) throw new Error('No section could be read. Connect the integration to Dashboard: i3 Brain in Notion.');
  await writeStats(GIST_TOKEN, id, stats);
  console.log(`Done. Chart numbers ${id ? 'updated' : 'saved to a new private gist'}${missing.length ? `; ${missing.length} section(s) kept their last numbers` : ''}.`);
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
