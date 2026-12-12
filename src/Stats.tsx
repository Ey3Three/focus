import React, { useCallback, useEffect, useState } from 'react';
import { findStatsGist, parseStats, ProjectBar, Ratio, readStats, Stats, StatsError, TZ, WeekCount } from './stats';
import { savedToken } from './token';

// The Extended Brain charts: habits this week, tasks done per week, project
// progress and study by Track. Numbers come from the private gist the stats
// sync writes every hour. ?show=habits,tasks picks which charts a page shows.

const SETTINGS_KEY = 'focus.sync.v1';
const CACHE_KEY = 'focus.stats.v1';
const RED = '#D82900';
export const CHARTS = ['habits', 'tasks', 'projects', 'study'] as const;
export type Chart = (typeof CHARTS)[number];

interface Settings { token?: string; gistId?: string; statsGistId?: string }

function get<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function put(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

const shortDate = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const daysUntil = (day: string) => {
  const today = new Date().toLocaleDateString('en-CA', { timeZone: TZ });
  return Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86400000);
};

const Card: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="bg-white/[0.04] border border-white/10 rounded-2xl p-4">
    <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400 mb-3">{title}</h2>
    {children}
  </section>
);

const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-sm text-zinc-400">{children}</p>;

/** One row per habit or Track: a dot for each time it counts toward the weekly target. */
const Dots: React.FC<{ rows: Ratio[]; unit: string }> = ({ rows, unit }) => (
  <ul className="space-y-2.5">
    {rows.map((r) => {
      const target = r.target || 0;
      const met = target > 0 && r.done >= target;
      return (
        <li key={r.name} className="flex items-center gap-3">
          <span className="flex-1 min-w-0 text-sm text-zinc-200 truncate" title={r.name}>{r.name}</span>
          {target > 0 ? (
            <span className="flex gap-1 shrink-0" aria-hidden>
              {Array.from({ length: target }, (_, i) => (
                <span key={i} className="w-3 h-3 rounded-full" style={i < r.done ? { background: RED } : { border: '1.5px solid rgba(255,255,255,0.25)' }} />
              ))}
            </span>
          ) : null}
          <span className={`num text-sm w-14 text-right shrink-0 ${met ? 'text-white font-bold' : 'text-zinc-400'}`}>
            {target > 0 ? `${r.done}/${target}` : `${r.done} ${unit}`}
          </span>
        </li>
      );
    })}
  </ul>
);

const Weeks: React.FC<{ weeks: WeekCount[] }> = ({ weeks }) => {
  const max = Math.max(1, ...weeks.map((w) => w.done));
  return (
    <div>
      <div className="flex items-end gap-1.5 h-32" role="img" aria-label={weeks.map((w) => `Week of ${shortDate(w.week)}: ${w.done}`).join(', ')}>
        {weeks.map((w, i) => {
          const now = i === weeks.length - 1;
          return (
            <div key={w.week} className="flex-1 h-full flex flex-col justify-end items-center gap-1">
              <span className={`num text-xs ${now ? 'text-white font-bold' : 'text-zinc-400'}`}>{w.done}</span>
              <div className="w-full rounded-t-md" style={{ height: `${Math.max(2, (100 * w.done) / max)}%`, background: now ? RED : 'rgba(255,255,255,0.22)' }} />
            </div>
          );
        })}
      </div>
      <div className="flex gap-1.5 mt-1.5">
        {weeks.map((w, i) => (
          <span key={w.week} className={`flex-1 text-center text-[10px] num ${i === weeks.length - 1 ? 'text-white' : 'text-zinc-500'}`}>
            {i === weeks.length - 1 ? 'This wk' : shortDate(w.week)}
          </span>
        ))}
      </div>
    </div>
  );
};

const Projects: React.FC<{ rows: ProjectBar[] }> = ({ rows }) => (
  <ul className="space-y-3.5">
    {rows.map((p) => {
      const pct = p.live ? Math.round((100 * p.done) / p.live) : 0;
      const left = p.due ? daysUntil(p.due) : null;
      return (
        <li key={p.name}>
          <div className="flex items-baseline justify-between gap-3">
            <span className="text-sm text-zinc-200 truncate" title={p.name}>{p.name}</span>
            <span className="num text-sm font-bold shrink-0">{pct}%</span>
          </div>
          <div className="h-2 mt-1.5 bg-white/10 rounded-full overflow-hidden">
            <div className="h-full rounded-full" style={{ width: `${pct}%`, background: RED }} />
          </div>
          <div className="num text-xs text-zinc-400 mt-1">
            {p.done} of {p.live} tasks done
            {p.due && left !== null ? ` · due ${shortDate(p.due)} · ${left >= 0 ? `${left} days left` : `${-left} days past`}` : ''}
          </div>
        </li>
      );
    })}
  </ul>
);

export const StatsView: React.FC<{ show: Chart[] }> = ({ show }) => {
  const [stats, setStats] = useState<Stats | null>(() => { try { return parseStats(localStorage.getItem(CACHE_KEY)); } catch { return null; } });
  const [token, setToken] = useState<string | undefined>(() => get<Settings>(SETTINGS_KEY, {}).token);
  const [found, setFound] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async (tok: string) => {
    setLoading(true);
    try {
      const settings = get<Settings>(SETTINGS_KEY, {});
      let id = settings.statsGistId;
      let fresh = id ? await readStats(tok, id) : null;
      if (!fresh) {
        id = await findStatsGist(tok);
        fresh = id ? await readStats(tok, id) : null;
      }
      if (fresh && id) {
        setStats(fresh);
        try { localStorage.setItem(CACHE_KEY, JSON.stringify(fresh)); } catch { /* storage unavailable */ }
        put(SETTINGS_KEY, { ...get<Settings>(SETTINGS_KEY, {}), statsGistId: id });
        setNote(null);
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

  // Fresh numbers when the page comes back to the screen.
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible' && token) load(token); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [token, load]);

  const connect = (value: string) => {
    const tok = value.trim();
    put(SETTINGS_KEY, { ...get<Settings>(SETTINGS_KEY, {}), token: tok });
    setToken(tok);
  };

  const updated = stats
    ? new Date(stats.updated).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' })
    : null;

  const cards: Record<Chart, React.ReactNode> = {
    habits: (
      <Card key="habits" title="Habits this week">
        {stats?.habits.length ? <Dots rows={stats.habits} unit="done" /> : <Empty>No active habits with a way to log them.</Empty>}
      </Card>
    ),
    tasks: (
      <Card key="tasks" title="Tasks done per week">
        {stats?.tasksByWeek.length ? <Weeks weeks={stats.tasksByWeek} /> : <Empty>No finished tasks yet.</Empty>}
      </Card>
    ),
    projects: (
      <Card key="projects" title="Project progress">
        {stats?.projects.length ? <Projects rows={stats.projects} /> : <Empty>No short-term projects in progress.</Empty>}
      </Card>
    ),
    study: (
      <Card key="study" title="Study by Track">
        {stats?.study.length ? <Dots rows={stats.study} unit="this week" /> : <Empty>No Track domains found.</Empty>}
      </Card>
    ),
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-white p-3">
      <div className={`grid gap-3 ${show.length > 1 ? 'sm:grid-cols-2' : ''}`}>
        {stats ? show.map((c) => cards[c]) : null}
      </div>
      <div className="text-xs text-zinc-500 mt-2 flex gap-3 items-center">
        {updated && <span>From Notion · {updated}</span>}
        {loading && <span>Checking for new numbers…</span>}
        {token && !loading && (
          <button type="button" onClick={() => load(token)} className="underline cursor-pointer hover:text-white">Refresh</button>
        )}
      </div>
      {note && <div className="text-sm text-zinc-300 mt-2">{note}</div>}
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
