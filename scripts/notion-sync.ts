// Copies finished focus sessions from the gist into Log Database [EB]:
// one "review" row per session (Time in Flow, Start Time, End Time), linked
// to that day's "daily log" row, so the daily log's Focus Time adds them up.
// Run by .github/workflows/notion-sync.yml. Locally: NOTION_TOKEN=… GIST_TOKEN=… npm run notion:sync [-- --dry-run]
import { dayName, IDS, notionClient, queryAll, titleOf, todayLog } from '../src/eb';
import { nyDay } from '../src/stats';
import { findGist, merge, readGist, writeGist } from '../src/store';

const DRY = process.argv.includes('--dry-run');
const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const GIST_TOKEN = process.env.GIST_TOKEN || '';
const plainId = (id: string) => id.replace(/-/g, '');
const title = (s: string) => ({ title: [{ type: 'text', text: { content: s.slice(0, 2000) } }] });

async function main() {
  if (!NOTION_TOKEN || !GIST_TOKEN) throw new Error('Set NOTION_TOKEN and GIST_TOKEN.');
  const gistId = await findGist(GIST_TOKEN);
  if (!gistId) { console.log('No focus sessions yet.'); return; }
  const store = await readGist(GIST_TOKEN, gistId);
  if (!store) throw new Error('Focus sessions gist could not be read.');
  const pending = Object.values(store.sessions).filter((s) => !s.pageId).sort((a, b) => a.start.localeCompare(b.start));
  if (!pending.length) { console.log('Nothing new.'); return; }

  const n = notionClient(NOTION_TOKEN);

  // Existing daily logs, by their name ("December 9, 2026").
  const days = new Map<string, string>();
  const existingLogs = await queryAll(n, IDS.log, {
    filter: { property: 'Select', select: { equals: 'daily log' } },
  });
  for (const p of existingLogs) {
    if (p.in_trash || p.archived) continue;
    const name = titleOf(p, 'Name');
    if (name && !days.has(name)) days.set(name, plainId(p.id));
  }

  let copied = 0;
  let syncErr: unknown = null;
  try {
    for (const s of pending) {
      const day = nyDay(s.start);
      const name = dayName(day);
      let dayId = days.get(name);
      if (!dayId) {
        console.log(`Create daily log ${name}`);
        if (!DRY) {
          const created = await todayLog(n, day, true);
          dayId = plainId(created.id);
          days.set(name, dayId);
        }
      }
      console.log(`${s.block}: ${s.minutes} min on ${name}`);
      if (DRY || !dayId) continue;
      const page = await n('/pages', 'POST', {
        parent: { type: 'data_source_id', data_source_id: IDS.log },
        properties: {
          Name: title(`${s.block} · ${s.minutes} min`),
          Select: { select: { name: 'review' } },
          'Time in Flow': { number: s.minutes },
          'Start Time': { date: { start: s.start } },
          'End Time': { date: { start: s.end } },
          'Parent Item': { relation: [{ id: dayId }] },
        },
      });
      store.sessions[s.id] = { ...s, pageId: plainId(page.id) };
      copied++;
    }
  } catch (err) {
    syncErr = err;
  } finally {
    if (!DRY && copied > 0) {
      try {
        // Keep anything the timer saved while this ran, and persist all created pageIds even after a partial failure.
        const fresh = await readGist(GIST_TOKEN, gistId);
        if (!fresh) throw new Error('Focus sessions gist could not be re-read before saving synced sessions.');
        await writeGist(GIST_TOKEN, gistId, merge(store, fresh));
      } catch (persistErr) {
        if (syncErr) console.error('Failed to persist partial sync progress:', persistErr instanceof Error ? persistErr.message : persistErr);
        else throw persistErr;
      }
    }
  }
  if (syncErr) throw syncErr;
  if (DRY) return;
  console.log(`Done. ${copied} focus session(s) copied to Log Database [EB].`);
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
