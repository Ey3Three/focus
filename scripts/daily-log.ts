// Makes today's daily log in Log Database [EB] from the @Today template, if it
// isn't there yet, so the habit boxes always have a row to land on.
// Run each night by .github/workflows/daily-log.yml.
import { dayName, notionClient, todayLog } from '../src/eb';
import { nyDay } from '../src/stats';

async function main() {
  const token = process.env.NOTION_TOKEN || '';
  if (!token) throw new Error('Set NOTION_TOKEN.');
  const day = nyDay(new Date().toISOString());
  const n = notionClient(token);
  const had = await todayLog(n, day, false);
  if (had) { console.log(`${dayName(day)} is already there.`); return; }
  await todayLog(n, day, true);
  console.log(`Made the daily log for ${dayName(day)}.`);
}

main().catch((err) => { console.error(err instanceof Error ? err.message : err); process.exit(1); });
