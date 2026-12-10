# Focus

A Pomodoro timer for my Notion pages: 25 minutes of focus, then a 5 minute break. Each page embeds its own block:

- Projects - Deep Work Mode: `https://ey3three.github.io/focus/?block=Deep%20Work`
- Resources: Teacher - Deep Study: `https://ey3three.github.io/focus/?block=Study`
- Areas - Life/Personal Development: `https://ey3three.github.io/focus/?block=Practice`

It is separate from Yoga Journey. Sessions save on the device first, sync through one private gist (`focus-sessions.json`), and every hour the **Sync focus sessions to Notion** action writes each finished round into **Log Database [EB]** as a `review` row (Time in Flow, Start Time, End Time) linked to that day's `daily log`, so the daily log's Focus Time adds them up.

## One-time setup

1. **Settings → Pages → Source → GitHub Actions**, then run **Test and deploy to GitHub Pages**.
2. Repository secrets (**Settings → Secrets and variables → Actions**): `GIST_TOKEN` (a gist-only GitHub token) and `NOTION_TOKEN` (the Yoga Journey Sync connection's API token works).
3. In Notion, open Log Database [EB], then **••• → Connections**, and add that connection.
4. In the timer, tap **use the GitHub token saved on this device** (or paste a gist-only token).

## Commands

| Command | What it does |
| --- | --- |
| `npm run dev` | Runs the timer locally |
| `npm test` | Tests the merge rules |
| `npm run lint` | Type-checks |
| `NOTION_TOKEN=… GIST_TOKEN=… npm run notion:sync -- --dry-run` | Shows what the sync would write |
