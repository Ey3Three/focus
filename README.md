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

`https://ey3three.github.io/focus/?view=stats&show=…` shows cards from my Extended Brain, on any Notion plan. Name the cards a page shows, comma-separated; `show=all` shows every card but money, and money shows only when named.

| Card | `show=` | From |
| --- | --- | --- |
| This week | `week` | tasks done this week and last, habits at target, study sessions, inbox size |
| Habits this week | `habits` | Habit Tracker [EB], each active habit's This week formula |
| Tasks done per week | `tasks` | Tasks [EB], checked done or ✅, last eight weeks. A task counts in the week of its Calendar day, or of its last edit when it has none |
| Project progress | `projects` | Projects [EB], short-term projects in progress: tasks done of tasks live (trashed left out), days to the due date |
| Study by Track | `study` | Domains [EB], each Track's Study bar formula |
| Who I am becoming | `identity` | Identity [EB], active identities: project tasks done, habit XP, study this week |
| Inbox | `inbox` | the Task Inbox and Notes Inbox, by the rules of their views on Deep Work Mode |
| Captures waiting | `captures` | Notes Inbox notes captured in the last two weeks and still unrouted, by day |
| Closes waiting | `closes` | Ask Ledger rows with Follow Up Needed |
| March intensive | `intensive` | the roster page: deposits in (Deposit column ✅), beds assigned on the Bed Board, days to the Intensive project's due date |
| Debt bosses | `money` | Financial Dashboard: active Debts with % slain, and the newest Daily Snapshot less what is committed for the next 10 days |

Without `show=` the page shows habits, tasks, projects and study.

Every hour the **Chart numbers from Notion** action reads those databases (it only reads) and saves the numbers in one private gist, `eb-stats.json`. Each card is read on its own. A card whose database the connection can't reach keeps its last numbers, and the page names it under the cards. The page loads the gist with the GitHub token already saved on the device and keeps the last numbers for when there is no connection.

**Refresh** runs that action right away and redraws when it finishes, about a minute. Every other chart embed on the same Notion page redraws with it. It needs a second token, saved once per device under **Set up Refresh to sync Notion**: a fine-grained GitHub token for Ey3Three/focus only, with **Actions: Read and write**. Without it, Refresh reloads the last saved numbers.

One-time setup: in Notion, open **Dashboard: i3 Brain**, then **••• → Connections**, and add the same connection the Log Database uses, so it can read everything above. Then run **Actions → Chart numbers from Notion → Run workflow** once.

## Today's daily log

Every night at 12:07 am New York time the **Make today's daily log** action makes the day's row in Log Database [EB] from the @Today template, if it isn't there yet, so the habit boxes in Notion always have a row to land on.

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the timer locally |
| `npm test` | Tests the merge rules |
| `npm run lint` | Type-checks |
| `NOTION_TOKEN=… GIST_TOKEN=… npm run notion:sync -- --dry-run` | Shows what the sync would write |
| `NOTION_TOKEN=… npm run stats:sync -- --dry-run` | Prints the chart numbers without saving them |
