# Focus

A Pomodoro timer for my Notion pages: 25 minutes of focus, then a 5 minute break. Each page embeds its own block:

- Projects - Deep Work Mode: `https://ey3three.github.io/focus/?block=Deep%20Work`
- Resources: Teacher - Deep Study: `https://ey3three.github.io/focus/?block=Study`
- Areas - Life/Personal Development: `https://ey3three.github.io/focus/?block=Practice`

The same site also draws my Extended Brain charts (see **Charts** below).

It is separate from Yoga Journey. Sessions save on the device first, sync through one private gist (`focus-sessions.json`), and every hour the **Sync focus sessions to Notion** action writes each finished round into **Log Database [EB]** as a `review` row (Time in Flow, Start Time, End Time) linked to that day's `daily log`, so the daily log's Focus Time adds them up.

## One-time setup

1. **Settings → Pages → Source → GitHub Actions**, then run **Test and deploy to GitHub Pages**.
2. Repository secrets (**Settings → Secrets and variables → Actions**): `GIST_TOKEN` (a gist-only GitHub token) and `NOTION_TOKEN` (the Yoga Journey Sync connection's API token works).
3. In Notion, open Log Database [EB], then **••• → Connections**, and add that connection.
4. In the timer, tap **use the GitHub token saved on this device** (or paste a gist-only token).

## Charts

`https://ey3three.github.io/focus/?view=stats` shows four charts from my Extended Brain, on any Notion plan:

- **Habits this week:** each active habit in Habit Tracker [EB] against its weekly target, read from its This week formula.
- **Tasks done per week:** tasks in Tasks [EB] checked done or set to ✅, over the last eight weeks. A task counts in the week of its Calendar day, or of its last edit when it has no Calendar day.
- **Project progress:** short-term projects in progress in Projects [EB], with the share of their tasks done (trashed tasks left out) and the days left to the due date.
- **Study by Track:** the Track domains in Domains [EB], read from their Study bar formula.

`?show=` picks charts for one page, for example `?view=stats&show=habits,study`.

Every hour the **Chart numbers from Notion** action reads those four databases (it only reads) and saves the numbers in one private gist, `eb-stats.json`. The page loads that gist with the GitHub token already saved on the device, and keeps the last numbers for when there is no connection.

One-time setup: in Notion, open **Dashboard: i3 Brain**, then **••• → Connections**, and add the same connection the Log Database uses, so it can read Tasks, Projects, Habit Tracker and Domains. Then run **Actions → Chart numbers from Notion → Run workflow** once.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the timer locally |
| `npm test` | Tests the merge rules |
| `npm run lint` | Type-checks |
| `NOTION_TOKEN=… GIST_TOKEN=… npm run notion:sync -- --dry-run` | Shows what the sync would write |
| `NOTION_TOKEN=… npm run stats:sync -- --dry-run` | Prints the chart numbers without saving them |
