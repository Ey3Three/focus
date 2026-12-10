// Copies finished focus sessions from the gist into Log Database [EB]:
// one "review" row per session (Time in Flow, Start Time, End Time), linked
// to that day's "daily log" row, so the daily log's Focus Time adds them up.
// Run by .github/workflows/notion-sync.yml. Locally: NOTION_TOKEN=… GIST_TOKEN=… npm run notion:sync [-- --dry-run]
import { findGist, merge, readGist, writeGist } from '../src/store';

const LOG_DS = '173da0eb-6b0e-812e-957f-000b3f3b5541'; // Log Database [EB]
const TZ = 'America/New_York';
const NOTION_VERSION = '2025-09-03';
const DRY = process.argv.includes('--dry-run');
const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const GIST_TOKEN = process.env.GIST_TOKEN || '';
const plain = (id: string) => id.replace(/-/g, '');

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
        ? ' Connect the integration to Log Database [EB] in Notion (••• → Connections).' : '';
      throw new Error(`Notion ${method} ${path} failed (${res.status}): ${json.message || res.statusText}.${hint}`);
    }
    return json;
  }
  throw new Error(`Notion ${method} ${path} kept failing; try again later.`);
}

const title = (s: string) => ({ title: [{ type: 'text', text: { content: s } }] });
const dayName = (iso: string) => new Date(iso).toLocaleDateString('en-US', { timeZone: TZ, month: 'long', day: 'numeric', year: 'numeric' });

async function main() {
  if (!NOTION_TOKEN || !GIST_TOKEN) throw new Error('Set NOTION_TOKEN and GIST_TOKEN.');
  const gistId = await findGist(GIST_TOKEN);
  if (!gistId) { console.log('No focus sessions yet.'); return; }
  const store = (await readGist(GIST_TOKEN, gistId))!;
  const pending = Object.values(store.sessions).filter((s) => !s.pageId).sort((a, b) => a.start.localeCompare(b.start));
  if (!pending.length) { console.log('Nothing new.'); return; }

  // Existing daily logs, by their name ("December 9, 2026").
  const days = new Map<string, string>();
  let cursor: string | undefined;
  do {
    const res = await notion(`/data_sources/${LOG_DS}/query`, 'POST', {
      page_size: 100,
      filter: { property: 'Select', select: { equals: 'daily log' } },
      ...(cursor ? { start_cursor: cursor } : {}),
    });
    for (const p of res.results) {
      if (p.in_trash) continue;
      const name = (p.properties?.Name?.title || []).map((t: any) => t.plain_text).join('').trim();
      if (name && !days.has(name)) days.set(name, plain(p.id));
    }
    cursor = res.has_more ? res.next_cursor : undefined;
  } while (cursor);

  let copied = 0;
  for (const s of pending) {
    const name = dayName(s.start);
    let dayId = days.get(name);
    if (!dayId) {
      console.log(`Create daily log ${name}`);
      if (!DRY) {
        const created = await notion('/pages', 'POST', {
          parent: { type: 'data_source_id', data_source_id: LOG_DS },
          properties: { Name: title(name), Select: { select: { name: 'daily log' } } },
        });
        dayId = plain(created.id);
        days.set(name, dayId);
      }
    }
    console.log(`${s.block}: ${s.minutes} min on ${name}`);
    if (DRY || !dayId) continue;
    const page = await notion('/pages', 'POST', {
      parent: { type: 'data_source_id', data_source_id: LOG_DS },
      properties: {
        Name: title(`${s.block} · ${s.minutes} min`),
        Select: { select: { name: 'review' } },
        'Time in Flow': { number: s.minutes },
        'Start Time': { date: { start: s.start } },
        'End Time': { date: { start: s.end } },
        'Parent Item': { relation: [{ id: dayId }] },
      },
    });
    store.sessions[s.id] = { ...s, pageId: plain(page.id) };
    copied++;
  }
  if (DRY) return;
  // Keep anything the timer saved while this ran.
  const fresh = (await readGist(GIST_TOKEN, gistId)) || store;
  await writeGist(GIST_TOKEN, gistId, merge(store, fresh));
  console.log(`Done. ${copied} focus session(s) copied to Log Database [EB].`);
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
