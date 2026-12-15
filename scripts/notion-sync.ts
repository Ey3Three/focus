// Copies finished focus sessions from the gist into Log Database [EB]:
// one "review" row per session (Time in Flow, Start Time, End Time), linked
// to that day's "daily log" row, so the daily log's Focus Time adds them up.
// Also checks the "Study Block" habit checkbox on today's daily log when
// study-progress.json has at least one review logged today (NY time).
// Run by .github/workflows/notion-sync.yml. Locally: NOTION_TOKEN=… GIST_TOKEN=… npm run notion:sync [-- --dry-run]
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { dayName, IDS, Notion, notionClient, queryAll, titleOf, todayLog } from '../src/eb';
import { findGistsByFiles, readGistJson, STUDY_FILE } from '../src/liveGists';
import { nyDay } from '../src/stats';
import { findGist, merge, readGist, writeGist } from '../src/store';

const DRY = process.argv.includes('--dry-run');
const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const GIST_TOKEN = process.env.GIST_TOKEN || '';
const plainId = (id: string) => id.replace(/-/g, '');
const title = (s: string) => ({ title: [{ type: 'text', text: { content: s.slice(0, 2000) } }] });

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v && typeof v === 'object' && !Array.isArray(v));

/** Returns true if study-progress.json has at least one review event on `day` (YYYY-MM-DD, NY time). */
export function hasStudyReviewsOnDay(studyRaw: unknown, day: string): boolean {
  if (!isObj(studyRaw) || !Array.isArray(studyRaw.events)) return false;
  for (const e of studyRaw.events) {
    if (!isObj(e)) continue;
    if (e.kind !== undefined) continue;
    if (typeof e.ts !== 'number' || !Number.isFinite(e.ts)) continue;
    const d = new Date(e.ts);
    if (Number.isNaN(d.getTime())) continue;
    if (nyDay(d.toISOString()) === day) return true;
  }
  return false;
}

/** Finds a checkbox property named "Study Block" (case-insensitive, trimmed) on a Notion page. */
export function findStudyBlockCheckbox(page: unknown): { name: string; checked: boolean } | null {
  if (!isObj(page) || !isObj(page.properties)) return null;
  for (const [name, val] of Object.entries(page.properties)) {
    if (name.trim().toLowerCase() !== 'study block') continue;
    if (!isObj(val)) continue;
    if (val.type === 'checkbox' || (val.type === undefined && typeof val.checkbox === 'boolean')) {
      return { name, checked: Boolean(val.checkbox) };
    }
  }
  return null;
}

async function syncStudyBlockHabit(n: Notion, gistToken: string, todayNy: string, dry: boolean): Promise<void> {
  const found = await findGistsByFiles(gistToken, [STUDY_FILE]);
  const studyGistId = found[STUDY_FILE];
  if (!studyGistId) return;

  const studyRaw = await readGistJson(gistToken, studyGistId, STUDY_FILE);
  if (!hasStudyReviewsOnDay(studyRaw, todayNy)) return;

  const name = dayName(todayNy);
  if (dry) {
    const existing = await todayLog(n, todayNy, false);
    if (!existing) {
      console.log(`[dry-run] Would create daily log ${name} and check Study Block from study app reviews.`);
      return;
    }
    const prop = findStudyBlockCheckbox(existing);
    if (prop && !prop.checked) {
      console.log(`[dry-run] Would check ${prop.name} on ${name} from study app reviews.`);
    }
    return;
  }

  const logPage = await todayLog(n, todayNy, true);
  const prop = findStudyBlockCheckbox(logPage);
  if (prop && !prop.checked) {
    await n(`/pages/${logPage.id}`, 'PATCH', {
      properties: { [prop.name]: { checkbox: true } },
    });
    console.log(`Checked Study Block on ${name} from study app reviews.`);
  }
}

async function main() {
  if (!NOTION_TOKEN || !GIST_TOKEN) throw new Error('Set NOTION_TOKEN and GIST_TOKEN.');
  const n = notionClient(NOTION_TOKEN);

  let syncErr: unknown = null;
  const gistId = await findGist(GIST_TOKEN);
  if (!gistId) {
    console.log('No focus sessions yet.');
  } else {
    const store = await readGist(GIST_TOKEN, gistId);
    if (!store) throw new Error('Focus sessions gist could not be read.');
    const pending = Object.values(store.sessions).filter((s) => !s.pageId).sort((a, b) => a.start.localeCompare(b.start));
    if (!pending.length) {
      console.log('Nothing new.');
    } else {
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
            else syncErr = persistErr;
          }
        }
      }
      if (!syncErr && !DRY) {
        console.log(`Done. ${copied} focus session(s) copied to Log Database [EB].`);
      }
    }
  }

  // Always check Study app reviews for today's Study Block habit, isolated so errors never break focus sync.
  try {
    await syncStudyBlockHabit(n, GIST_TOKEN, nyDay(new Date().toISOString()), DRY);
  } catch (err) {
    console.error('Study Block habit check failed:', err instanceof Error ? err.message : err);
  }

  if (syncErr) throw syncErr;
}

const isMain = Boolean(process.argv[1])
  && import.meta.url.toLowerCase() === pathToFileURL(resolve(process.argv[1])).href.toLowerCase();
if (isMain) {
  main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
}
