// Reads the Extended Brain in Notion and writes the chart numbers into one
// private gist (eb-stats.json), which the Stats page (?view=stats) draws:
//   habits:      Habit Tracker [EB], active habits, "This week" (done/target)
//   tasksByWeek: Tasks [EB], tasks done in each of the last 8 weeks
//   projects:    Projects [EB], short-term projects in progress, tasks done/live
//   study:       Domains [EB], the Tracks, "Study bar" (sessions/target)
// It only reads Notion. Run by .github/workflows/stats-sync.yml.
// Locally: NOTION_TOKEN=… GIST_TOKEN=… npm run stats:sync [-- --dry-run]
import { countByWeek, findStatsGist, nyDay, ProjectBar, Ratio, readRatio, shortTrack, Stats, writeStats } from '../src/stats';

const TASKS_DS = '173da0eb-6b0e-8112-b9d8-000b070917fd';    // Tasks [EB]
const PROJECTS_DS = '173da0eb-6b0e-8113-8ec1-000bf90c4cfb'; // Projects [EB]
const HABITS_DS = '173da0eb-6b0e-81cb-ad2e-000b14897693';   // Habit Tracker [EB]
const DOMAINS_DS = '173da0eb-6b0e-8143-8e3f-000b5d954fef';  // Domains [EB]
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
        ? ' In Notion, open Dashboard: i3 Brain, then ••• → Connections, and add the same connection the Log Database uses.' : '';
      throw new Error(`Notion ${method} ${path} failed (${res.status}): ${json.message || res.statusText}.${hint}`);
    }
    return json;
  }
  throw new Error(`Notion ${method} ${path} kept failing; try again later.`);
}

/** Every page a data source query returns, across pages of results. */
async function queryAll(ds: string, body: Record<string, unknown>): Promise<any[]> {
  const out: any[] = [];
  let cursor: string | undefined;
  do {
    const res = await notion(`/data_sources/${ds}/query`, 'POST', { page_size: 100, ...body, ...(cursor ? { start_cursor: cursor } : {}) });
    out.push(...res.results.filter((p: any) => !p.in_trash && !p.archived));
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);
  return out;
}

const text = (prop: any): string => {
  if (!prop) return '';
  if (prop.type === 'title') return (prop.title || []).map((t: any) => t.plain_text).join('').trim();
  if (prop.type === 'formula') return String(prop.formula?.string ?? prop.formula?.number ?? '');
  return '';
};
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
  return pages.map((p) => ({ name: text(p.properties.name), ...readRatio(text(p.properties['This week'])) }));
}

async function tasksByWeek(today: string) {
  const pages = await queryAll(TASKS_DS, {
    filter: { or: [
      { property: 'done', checkbox: { equals: true } },
      { property: 'Status', status: { equals: '✅' } },
    ] },
  });
  // A done task counts in the week of its Calendar day, or of its last edit when it has none.
  const days = pages.map((p) => nyDay(p.properties?.Calendar?.date?.start || p.last_edited_time));
  return countByWeek(days, today);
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
    const tasks = await queryAll(TASKS_DS, { filter: { property: 'Project', relation: { contains: p.id } } });
    const live = tasks.filter((t) => !isTrashed(t));
    out.push({
      name: text(p.properties.Name),
      done: live.filter(isDone).length,
      live: live.length,
      due: p.properties?.due?.date?.start || null,
    });
  }
  return out;
}

async function study(): Promise<Ratio[]> {
  const pages = await queryAll(DOMAINS_DS, { filter: { property: 'Name', title: { contains: 'Track' } } });
  return pages
    .map((p) => ({ name: shortTrack(text(p.properties.Name)), ...readRatio(text(p.properties['Study bar'])) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

async function main() {
  if (!NOTION_TOKEN || (!GIST_TOKEN && !DRY)) throw new Error('Set NOTION_TOKEN and GIST_TOKEN.');
  const today = nyDay(new Date().toISOString());
  const stats: Stats = {
    version: 1,
    updated: new Date().toISOString(),
    habits: await habits(),
    tasksByWeek: await tasksByWeek(today),
    projects: await projects(),
    study: await study(),
  };
  console.log(JSON.stringify(stats, null, 1));
  if (DRY) return;
  const id = await findStatsGist(GIST_TOKEN);
  await writeStats(GIST_TOKEN, id, stats);
  console.log(`Done. Chart numbers ${id ? 'updated' : 'saved to a new private gist'}.`);
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
