// Reads the Extended Brain in Notion and writes the chart numbers into one
// private gist (eb-stats.json), which the Stats page (?view=stats) draws.
// It only reads Notion. A section the connection can't reach keeps its last
// numbers. Run hourly by .github/workflows/stats-sync.yml and by the charts'
// Refresh. The reading itself lives in src/eb.ts.
// Locally: NOTION_TOKEN=… GIST_TOKEN=… npm run stats:sync [-- --dry-run]
import { mergeSections, notionClient, readSections, SECTIONS } from '../src/eb';
import { findStatsGist, nyDay, readStats, writeMoneyStats, writeStats } from '../src/stats';

const DRY = process.argv.includes('--dry-run');
const NOTION_TOKEN = process.env.NOTION_TOKEN || '';
const GIST_TOKEN = process.env.GIST_TOKEN || '';
const MONEY_GIST_ID = (process.env.MONEY_GIST_ID || '').trim();

async function main() {
  if (!NOTION_TOKEN || (!GIST_TOKEN && !DRY)) throw new Error('Set NOTION_TOKEN and GIST_TOKEN.');
  const id = GIST_TOKEN ? await findStatsGist(GIST_TOKEN) : undefined;
  const before = id ? await readStats(GIST_TOKEN, id) : null;
  const results = await readSections(notionClient(NOTION_TOKEN), nyDay(new Date().toISOString()), SECTIONS);
  const stats = mergeSections(before, results);
  stats.missing.forEach((m) => console.log(`Not read: ${m}`));
  if (DRY) { console.log(JSON.stringify(stats, null, 1)); return; }
  // Nothing readable on this run means the connection reached none of the EB: leave saved numbers alone and show red.
  if (!results.some((r) => r.data)) throw new Error('No section could be read. Connect the integration to Dashboard: i3 Brain in Notion.');
  await writeStats(GIST_TOKEN, id, stats);
  if (MONEY_GIST_ID) {
    await writeMoneyStats(GIST_TOKEN, MONEY_GIST_ID, stats.money, stats.updated);
  }
  console.log(`Done. Chart numbers ${id ? 'updated' : 'saved to a new private gist'}${MONEY_GIST_ID ? ' (financial stats also mirrored to MONEY_GIST_ID)' : ''}${stats.missing.length ? `; ${stats.missing.length} section(s) kept their last numbers` : ''}.`);
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
