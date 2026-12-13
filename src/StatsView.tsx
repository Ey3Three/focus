import React, { useCallback, useEffect, useState } from 'react';
import {
  DayCount, findStatsGist, IdentityBar, parseStats, ProjectBar, Ratio, readStats, runSync, slain, Stats, StatsError, TZ, WeekCount,
} from './stats';
import { savedToken } from './token';
import { CACHE_KEY, liveRefresh, relaySettings, statsChannel } from './live';

// The Extended Brain charts. Numbers come from the private gist the stats sync
// writes every hour, or right away from Refresh. ?show=habits,tasks picks the
// cards a page shows; money shows only when a page asks for it.

const SETTINGS_KEY = 'focus.sync.v1';
const ACTIONS_KEY = 'focus.actions.v1';
const RED = '#D82900';
export const CHARTS = ['week', 'habits', 'tasks', 'projects', 'study', 'identity', 'inbox', 'captures', 'closes', 'intensive', 'money'] as const;
export type Chart = (typeof CHARTS)[number];
export const DEFAULT_CHARTS: Chart[] = ['habits', 'tasks', 'projects', 'study'];

interface Settings { token?: string; gistId?: string; statsGistId?: string }

function get<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function put(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

const todayNY = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const shortDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const daysUntil = (day: string) => Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${todayNY()}T12:00:00Z`)) / 86400000);
const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

const Card: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="bg-white/[0.04] border border-white/10 rounded-2xl p-4">
    <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400 mb-3">{title}</h2>
    {children}
  </section>
);
const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-sm text-zinc-400">{children}</p>;
const Bar: React.FC<{ pct: number }> = ({ pct }) => (
  <div className="h-2 bg-white/10 rounded-full overflow-hidden">
    <div className="h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, pct))}%`, background: RED }} />
  </div>
);
const Big: React.FC<{ value: React.ReactNode; label: string }> = ({ value, label }) => (
  <div className="flex-1 min-w-0">
    <div className="text-3xl font-extrabold tracking-tight num">{value}</div>
    <div className="text-xs text-zinc-400 mt-0.5">{label}</div>
  </div>
);

/** One row per habit or Track: a dot for each time it counts toward the weekly target. */
const Dots: React.FC<{ rows: Ratio[]; unit: string }> = ({ rows, unit }) => (
  <ul className="space-y-2.5">
    {rows.map((r) => {
      const target = r.target || 0;
      const met = target > 0 && r.done >= target;
      return (
        <li key={r.name} className="flex items-center gap-3">
          <span className="flex-1 min-w-0 text-sm text-zinc-200 truncate" title={r.name}>{r.name}</span>
          {target > 0 && (
            <span className="flex gap-1 shrink-0" aria-hidden>
              {Array.from({ length: target }, (_, i) => (
                <span key={i} className="w-3 h-3 rounded-full" style={i < r.done ? { background: RED } : { border: '1.5px solid rgba(255,255,255,0.25)' }} />
              ))}
            </span>
          )}
          <span className={`num text-sm w-14 text-right shrink-0 ${met ? 'text-white font-bold' : 'text-zinc-400'}`}>
            {target > 0 ? `${r.done}/${target}` : `${r.done} ${unit}`}
          </span>
        </li>
      );
    })}
  </ul>
);

/** Vertical bars, the newest highlighted in red. */
const Columns: React.FC<{ values: number[]; labels: string[]; label: (i: number) => string; height?: string }> = ({ values, labels, label, height = 'h-32' }) => {
  const max = Math.max(1, ...values);
  const last = values.length - 1;
  return (
    <div>
      <div className={`flex items-end gap-1.5 ${height}`} role="img" aria-label={values.map((v, i) => `${label(i)}: ${v}`).join(', ')}>
        {values.map((v, i) => (
          <div key={i} className="flex-1 h-full flex flex-col justify-end items-center gap-1">
            <span className={`num text-xs ${i === last ? 'text-white font-bold' : 'text-zinc-400'}`}>{v || ''}</span>
            <div className="w-full rounded-t-md" style={{ height: `${Math.max(2, (100 * v) / max)}%`, background: i === last ? RED : 'rgba(255,255,255,0.22)' }} />
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 mt-1.5">
        {labels.map((l, i) => (
          <span key={i} className={`flex-1 text-center text-[10px] num ${i === last ? 'text-white' : 'text-zinc-500'}`}>{l}</span>
        ))}
      </div>
    </div>
  );
};

const Weeks: React.FC<{ weeks: WeekCount[] }> = ({ weeks }) => (
  <Columns
    values={weeks.map((w) => w.done)}
    labels={weeks.map((w, i) => (i === weeks.length - 1 ? 'This wk' : shortDate(w.week)))}
    label={(i) => `Week of ${shortDate(weeks[i].week)}`}
  />
);

const Captures: React.FC<{ days: DayCount[]; total: number }> = ({ days, total }) => (
  <div>
    <div className="flex items-baseline gap-2 mb-3">
      <span className="text-3xl font-extrabold num">{total}</span>
      <span className="text-sm text-zinc-400">notes waiting for a home</span>
    </div>
    <Columns
      height="h-20"
      values={days.map((d) => d.count)}
      labels={days.map((d, i) => (i === days.length - 1 ? 'Today' : i % 2 === 1 ? '' : shortDate(d.day)))}
      label={(i) => `Captured ${shortDate(days[i].day)}, still unrouted`}
    />
    <div className="text-xs text-zinc-500 mt-2">Captured in the last two weeks and still unrouted, by day.</div>
  </div>
);

const Projects: React.FC<{ rows: ProjectBar[] }> = ({ rows }) => (
  <ul className="space-y-3.5">
    {rows.map((p) => {
      const pct = p.live ? Math.round((100 * p.done) / p.live) : 0;
      const left = p.due ? daysUntil(p.due) : null;
      return (
        <li key={p.name}>
          <div className="flex items-baseline justify-between gap-3 mb-1.5">
            <span className="text-sm text-zinc-200 truncate" title={p.name}>{p.name}</span>
            <span className="num text-sm font-bold shrink-0">{pct}%</span>
          </div>
          <Bar pct={pct} />
          <div className="num text-xs text-zinc-400 mt-1">
            {p.done} of {p.live} tasks done
            {p.due && left !== null ? ` · due ${shortDate(p.due)} · ${left >= 0 ? `${left} days left` : `${-left} days past`}` : ''}
          </div>
        </li>
      );
    })}
  </ul>
);

const Identities: React.FC<{ rows: IdentityBar[] }> = ({ rows }) => (
  <ul className="space-y-3.5">
    {rows.map((r) => {
      const pct = r.tasksLive ? Math.round((100 * r.tasksDone) / r.tasksLive) : 0;
      return (
        <li key={r.name}>
          <div className="flex items-baseline justify-between gap-3 mb-1.5">
            <span className="text-sm font-bold text-zinc-100">{r.name}</span>
            <span className="num text-xs text-zinc-400 shrink-0">{r.habitXp.toLocaleString('en-US')} XP</span>
          </div>
          <Bar pct={pct} />
          <div className="num text-xs text-zinc-400 mt-1">
            {pct}% of project tasks · {r.study7d} study this week
          </div>
        </li>
      );
    })}
  </ul>
);

export const StatsView: React.FC<{ show: Chart[] }> = ({ show }) => {
  const [stats, setStats] = useState<Stats | null>(() => { try { return parseStats(localStorage.getItem(CACHE_KEY)); } catch { return null; } });
  const [token, setToken] = useState<string | undefined>(() => get<Settings>(SETTINGS_KEY, {}).token);
  const [syncToken, setSyncToken] = useState<string | undefined>(() => get<{ token?: string }>(ACTIONS_KEY, {}).token);
  const [found, setFound] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState<number | null>(null);
  const [setup, setSetup] = useState(false);

  const load = useCallback(async (tok: string, announce = false) => {
    setLoading(true);
    try {
      let id = get<Settings>(SETTINGS_KEY, {}).statsGistId;
      let fresh = id ? await readStats(tok, id) : null;
      if (!fresh) {
        id = await findStatsGist(tok);
        fresh = id ? await readStats(tok, id) : null;
      }
      if (fresh && id) {
        // A live refresh on this device can be newer than the saved copy; keep whichever is newer.
        const local = (() => { try { return parseStats(localStorage.getItem(CACHE_KEY)); } catch { return null; } })();
        if (local && Date.parse(local.updated) > Date.parse(fresh.updated)) fresh = local;
        setStats(fresh);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(fresh)); } catch { /* storage unavailable */ }
        put(SETTINGS_KEY, { ...get<Settings>(SETTINGS_KEY, {}), statsGistId: id });
        setNote(null);
        if (announce) statsChannel()?.postMessage({ stats: fresh }); // the other embeds on this Notion page redraw too
      } else {
        setNote('No chart numbers yet. They show up after the first Notion stats sync runs.');
      }
    } catch (err) {
      setNote(err instanceof StatsError ? err.message : 'Could not load the numbers. Showing the last ones saved here.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (token) load(token);
    else savedToken().then(setFound);
  }, [token, load]);

  // Fresh numbers when the page comes back to the screen, and new numbers from another embed on the page.
  useEffect(() => {
    const ch = statsChannel();
    const again = () => { if (document.visibilityState === 'visible' && token) load(token); };
    const heard = (e: MessageEvent) => {
      const fresh = e.data?.stats ? parseStats(JSON.stringify(e.data.stats)) : null;
      if (fresh) setStats(fresh);
      else if (token) load(token);
    };
    ch?.addEventListener('message', heard);
    document.addEventListener('visibilitychange', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      ch?.removeEventListener('message', heard);
    };
  }, [token, load]);

  const connect = (value: string) => {
    const tok = value.trim();
    put(SETTINGS_KEY, { ...get<Settings>(SETTINGS_KEY, {}), token: tok });
    setToken(tok);
  };
  const saveSyncToken = (value: string) => {
    const tok = value.trim();
    put(ACTIONS_KEY, { token: tok });
    setSyncToken(tok);
    setSetup(false);
  };

  const refresh = async () => {
    if (relaySettings()) {
      // Live: straight from Notion through the relay, in a few seconds.
      setNote(null);
      setSyncing(0);
      const started = Date.now();
      const tick = window.setInterval(() => setSyncing(Math.round((Date.now() - started) / 1000)), 500);
      try {
        setStats(await liveRefresh());
      } catch (err) {
        setNote(err instanceof Error ? err.message : 'Could not reach the relay.');
      } finally {
        window.clearInterval(tick);
        setSyncing(null);
      }
      return;
    }
    if (!token) return;
    if (!syncToken) { load(token); return; }
    setNote(null);
    setSyncing(0);
    try {
      const ok = await runSync(syncToken, setSyncing);
      if (!ok) setNote('The sync ran into a problem reading Notion. The last numbers stay up. GitHub → Ey3Three/focus → Actions shows why.');
      await load(token, true);
    } catch (err) {
      setNote(err instanceof StatsError ? err.message : 'Could not start the sync.');
    } finally {
      setSyncing(null);
    }
  };

  const updated = stats
    ? new Date(stats.updated).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' })
    : null;

  const card = (c: Chart): React.ReactNode => {
    if (!stats) return null;
    switch (c) {
      case 'habits':
        return <Card key={c} title="Habits this week">{stats.habits.length ? <Dots rows={stats.habits} unit="done" /> : <Empty>No active habits with a way to log them.</Empty>}</Card>;
      case 'tasks':
        return <Card key={c} title="Tasks done per week">{stats.tasksByWeek.length ? <Weeks weeks={stats.tasksByWeek} /> : <Empty>No finished tasks yet.</Empty>}</Card>;
      case 'projects':
        return <Card key={c} title="Project progress">{stats.projects.length ? <Projects rows={stats.projects} /> : <Empty>No short-term projects in progress.</Empty>}</Card>;
      case 'study':
        return <Card key={c} title="Study by Track">{stats.study.length ? <Dots rows={stats.study} unit="this week" /> : <Empty>No Track domains found.</Empty>}</Card>;
      case 'identity':
        return <Card key={c} title="Who I am becoming">{stats.identities.length ? <Identities rows={stats.identities} /> : <Empty>No active identities found.</Empty>}</Card>;
      case 'inbox':
        return (
          <Card key={c} title="Inbox">
            {stats.inbox ? (
              <div className="flex gap-4">
                <Big value={stats.inbox.tasks} label="tasks to clarify" />
                <Big value={stats.inbox.notes} label="notes to route" />
              </div>
            ) : <Empty>The inbox could not be read.</Empty>}
            {stats.inbox && stats.inbox.tasks + stats.inbox.notes === 0 && <div className="text-sm font-bold mt-2" style={{ color: RED }}>Inbox zero.</div>}
          </Card>
        );
      case 'captures':
        return <Card key={c} title="Captures waiting">{stats.inbox ? <Captures days={stats.captures} total={stats.inbox.notes} /> : <Empty>The notes inbox could not be read.</Empty>}</Card>;
      case 'closes':
        return (
          <Card key={c} title="Closes waiting">
            {stats.closes ? (
              <>
                <div className="flex gap-4">
                  <Big value={stats.closes.waiting} label="people marked for follow up" />
                  {stats.closes.oldest && <Big value={`${-daysUntil(stats.closes.oldest)}d`} label={`since the oldest ask, ${shortDate(stats.closes.oldest)}`} />}
                </div>
                {stats.closes.names.length > 0 && <div className="text-sm text-zinc-300 mt-3">{stats.closes.names.slice(0, 6).join(' · ')}{stats.closes.names.length > 6 ? ` · +${stats.closes.names.length - 6}` : ''}</div>}
              </>
            ) : <Empty>The Ask Ledger could not be read.</Empty>}
          </Card>
        );
      case 'intensive': {
        const i = stats.intensive;
        return (
          <Card key={c} title="March intensive">
            {i ? (
              <>
                <div className="flex gap-4 mb-3">
                  <Big value={i.deposits} label="deposits in" />
                  <Big value={`${i.bedsTaken}/${i.beds}`} label="beds assigned" />
                  {i.start && <Big value={daysUntil(i.start)} label={`days to ${shortDate(i.start)}`} />}
                </div>
                <Bar pct={(100 * i.bedsTaken) / Math.max(1, i.beds)} />
                <div className="num text-xs text-zinc-400 mt-1">{Math.max(0, i.beds - i.bedsTaken)} beds open</div>
              </>
            ) : <Empty>The roster page could not be read.</Empty>}
          </Card>
        );
      }
      case 'money': {
        const m = stats.money;
        return (
          <Card key={c} title="Debt bosses">
            {m ? (
              <>
                <ul className="space-y-3.5">
                  {m.debts.map((d) => (
                    <li key={d.name}>
                      <div className="flex items-baseline justify-between gap-3 mb-1.5">
                        <span className="text-sm font-bold text-zinc-100">{d.name}</span>
                        <span className="num text-sm shrink-0">{Math.round(100 * slain(d))}% slain</span>
                      </div>
                      <Bar pct={100 * slain(d)} />
                      <div className="num text-xs text-zinc-400 mt-1">{dollars(d.balance)} left of {dollars(d.start)}</div>
                    </li>
                  ))}
                </ul>
                {m.bank !== null && (
                  <div className="flex gap-4 mt-4 pt-3 border-t border-white/10">
                    <Big value={dollars(m.bank - (m.committed || 0))} label={`usable after the next 10 days${m.day ? `, from ${shortDate(m.day)}` : ''}`} />
                  </div>
                )}
              </>
            ) : <Empty>The Financial Dashboard could not be read.</Empty>}
          </Card>
        );
      }
      case 'week': {
        const thisWeek = stats.tasksByWeek[stats.tasksByWeek.length - 1]?.done ?? 0;
        const lastWeek = stats.tasksByWeek[stats.tasksByWeek.length - 2]?.done ?? 0;
        const met = stats.habits.filter((h) => h.target && h.done >= h.target).length;
        const studied = stats.study.reduce((a, s) => a + s.done, 0);
        const studyTarget = stats.study.reduce((a, s) => a + (s.target || 0), 0);
        return (
          <Card key={c} title="This week">
            <div className="grid grid-cols-2 gap-4">
              <Big value={thisWeek} label={`tasks done (last week ${lastWeek})`} />
              <Big value={`${met}/${stats.habits.length}`} label="habits at target" />
              <Big value={studyTarget ? `${studied}/${studyTarget}` : studied} label="study sessions" />
              {stats.inbox && <Big value={stats.inbox.tasks + stats.inbox.notes} label="in the inbox" />}
            </div>
          </Card>
        );
      }
      default:
        return null;
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-white p-3">
      <div className={`grid gap-3 ${show.length > 1 ? 'sm:grid-cols-2' : ''}`}>{show.map(card)}</div>
      <div className="text-xs text-zinc-500 mt-2 flex flex-wrap gap-x-3 gap-y-1 items-center">
        {updated && <span>From Notion · {updated}</span>}
        {syncing !== null ? (
          <span className="text-white">Syncing from Notion… {syncing}s</span>
        ) : loading ? (
          <span>Checking for new numbers…</span>
        ) : token || relaySettings() ? (
          <button type="button" onClick={refresh} className="underline cursor-pointer hover:text-white text-zinc-300">Refresh</button>
        ) : null}
        {token && !syncToken && !relaySettings() && !setup && (
          <button type="button" onClick={() => setSetup(true)} className="underline cursor-pointer hover:text-white">Set up Refresh to sync Notion</button>
        )}
      </div>
      {stats && stats.missing.length > 0 && (
        <div className="text-xs text-zinc-500 mt-1">Not read on the last sync: {stats.missing.map((m) => m.split(':')[0]).join(', ')}.</div>
      )}
      {note && <div className="text-sm text-zinc-300 mt-2">{note}</div>}
      {setup && (
        <form className="text-xs text-zinc-400 mt-2 flex gap-2 items-center flex-wrap" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('a'); if (v) saveSyncToken(String(v)); }}>
          <span>Paste a GitHub token with Actions: Read and write on Ey3Three/focus:</span>
          <input name="a" type="password" autoComplete="off" className="bg-white/10 rounded-lg px-2 py-1 text-white w-40" aria-label="GitHub Actions token" />
          <button type="submit" className="underline text-white cursor-pointer">Save</button>
        </form>
      )}
      {!token && (
        <div className="text-xs text-zinc-400 mt-2">
          {found ? (
            <>To show your Extended Brain numbers,{' '}
              <button type="button" onClick={() => connect(found)} className="underline text-white cursor-pointer">use the GitHub token saved on this device</button>.</>
          ) : (
            <form className="flex gap-2 items-center flex-wrap" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('t'); if (v) connect(String(v)); }}>
              <span>To show your Extended Brain numbers, paste a GitHub token (gist only):</span>
              <input name="t" type="password" autoComplete="off" className="bg-white/10 rounded-lg px-2 py-1 text-white w-40" aria-label="GitHub token" />
              <button type="submit" className="underline text-white cursor-pointer">Save</button>
            </form>
          )}
        </div>
      )}
    </div>
  );
};
