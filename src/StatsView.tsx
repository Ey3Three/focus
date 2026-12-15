import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchLiveApps, LiveApps, LiveGistIds, LiveMacros, todayFocusMinutes,
} from './liveGists';
import {
  DayCount, findStatsGist, IdentityBar, nyDay, parseStats, ProjectBar, Ratio, readActionsToken, readStats, runSync,
  saveActionsToken, slain, Stats, StatsError, stripMoney, TZ, WeekCount,
} from './stats';
import { readJson, readRaw, writeJson } from './storage';
import { findGist, merge, parse as parseFocusStore, readGist } from './store';
import { savedToken } from './token';

const CACHE_KEY = 'focus.stats.v1';
const LIVE_CACHE_KEY = 'focus.live.v1';
const STORE_KEY = 'focus.sessions.v1';
const VISIBILITY_COOLDOWN_MS = 30_000;
let channel: BroadcastChannel | null = null;
function statsChannel(): BroadcastChannel | null {
  if (!channel) { try { channel = new BroadcastChannel('eb-stats'); } catch { channel = null; } }
  return channel;
}

// The Extended Brain charts. Numbers come from the private gist the stats sync
// writes every hour, or right away from Refresh. Live cards (macros, today)
// also read app gists directly. ?show=habits,tasks picks the cards a page shows;
// money shows only when a page asks for it.

const SETTINGS_KEY = 'focus.sync.v1';
const RED = '#D82900';
const APP_LINKS = [
  { label: 'Focus', href: 'https://ey3three.github.io/focus/' },
  { label: 'Macros', href: 'https://ey3three.github.io/macros/' },
  { label: 'Yoga', href: 'https://ey3three.github.io/Tracker/' },
  { label: 'Study', href: 'https://ey3three.github.io/study/' },
] as const;
export const CHARTS = ['today', 'macros', 'week', 'habits', 'tasks', 'projects', 'study', 'identity', 'inbox', 'captures', 'closes', 'intensive', 'money'] as const;
export type Chart = (typeof CHARTS)[number];
export const DEFAULT_CHARTS: Chart[] = ['habits', 'tasks', 'projects', 'study'];

interface Settings extends LiveGistIds {
  token?: string;
  gistId?: string;
  statsGistId?: string;
}

interface LiveCache {
  day?: string;
  live?: LiveApps;
}

const EMPTY_LIVE: LiveApps = { macros: null, yoga: null, study: null };

const todayNY = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const shortDate = (day: string) => new Date(`${nyDay(day)}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const daysUntil = (day: string) => Math.round((Date.parse(`${nyDay(day)}T12:00:00Z`) - Date.parse(`${todayNY()}T12:00:00Z`)) / 86400000);
const pluralDays = (n: number) => `${n} ${n === 1 ? 'day' : 'days'}`;
const dollars = (n: number) => {
  const rounded = Math.round(n) || 0;
  return rounded < 0 ? `-$${Math.abs(rounded).toLocaleString('en-US')}` : `$${rounded.toLocaleString('en-US')}`;
};

const Card: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="bg-white/[0.04] border border-white/10 rounded-2xl p-4">
    <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400 mb-3">{title}</h2>
    {children}
  </section>
);
const Empty: React.FC<{ children: React.ReactNode }> = ({ children }) => <p className="text-sm text-zinc-400">{children}</p>;
const Bar: React.FC<{ pct: number; label?: string }> = ({ pct, label }) => {
  const clamped = Math.max(0, Math.min(100, pct));
  return (
    <div
      className="h-2 bg-white/10 rounded-full overflow-hidden"
      role="progressbar"
      aria-label={label}
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="h-full rounded-full" style={{ width: `${clamped}%`, background: RED }} />
    </div>
  );
};
const Big: React.FC<{ value: React.ReactNode; label: string }> = ({ value, label }) => (
  <div className="flex-1 min-w-0">
    <div className="text-3xl font-extrabold tracking-tight num">{value}</div>
    <div className="text-xs text-zinc-400 mt-0.5">{label}</div>
  </div>
);

/** One row per habit or Track: a dot for each time it counts toward the weekly target, or a bar when target > 14. */
const Dots: React.FC<{ rows: Ratio[]; unit: string }> = ({ rows, unit }) => (
  <ul className="space-y-2.5">
    {rows.map((r, idx) => {
      const target = r.target || 0;
      const met = target > 0 && r.done >= target;
      return (
        <li key={`${r.name}-${idx}`} className="flex items-center gap-3">
          <span className="flex-1 min-w-0 text-sm text-zinc-200 truncate" title={r.name}>{r.name}</span>
          {target > 0 && (
            target > 14 ? (
              <div className="w-24 shrink-0">
                <Bar pct={(100 * r.done) / target} label={`${r.name}: ${r.done} of ${target}`} />
              </div>
            ) : (
              <span className="flex gap-1 shrink-0" aria-hidden="true">
                {Array.from({ length: target }, (_, i) => (
                  <span key={i} className="w-3 h-3 rounded-full" style={i < r.done ? { background: RED } : { border: '1.5px solid rgba(255,255,255,0.25)' }} />
                ))}
              </span>
            )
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
          <div key={i} className="flex-1 h-full flex flex-col items-center gap-1">
            <span className={`num text-xs leading-none h-3.5 shrink-0 ${i === last ? 'text-white font-bold' : 'text-zinc-400'}`}>{v || ''}</span>
            <div className="w-full flex-1 flex items-end">
              <div className="w-full rounded-t-md" style={{ height: `${Math.max(2, (100 * v) / max)}%`, background: i === last ? RED : 'rgba(255,255,255,0.22)' }} />
            </div>
          </div>
        ))}
      </div>
      <div className="flex gap-1.5 mt-1.5">
        {labels.map((l, i) => (
          <span key={i} className={`flex-1 text-center text-[10px] num ${i === last ? 'text-white' : 'text-zinc-400'}`}>{l}</span>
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
    <div className="text-xs text-zinc-400 mt-2">Captured in the last two weeks and still unrouted, by day.</div>
  </div>
);

const Projects: React.FC<{ rows: ProjectBar[] }> = ({ rows }) => (
  <ul className="space-y-3.5">
    {rows.map((p, idx) => {
      const pct = p.live ? Math.round((100 * p.done) / p.live) : 0;
      const left = p.due ? daysUntil(p.due) : null;
      const dueText = p.due && left !== null
        ? ` · due ${shortDate(p.due)} · ${left === 0 ? 'due today' : left > 0 ? `${pluralDays(left)} left` : `${pluralDays(-left)} past`}`
        : '';
      return (
        <li key={`${p.name}-${idx}`}>
          <div className="flex items-baseline justify-between gap-3 mb-1.5">
            <span className="text-sm text-zinc-200 truncate" title={p.name}>{p.name}</span>
            <span className="num text-sm font-bold shrink-0">{pct}%</span>
          </div>
          <Bar pct={pct} label={`${p.name}: ${pct}% complete`} />
          <div className="num text-xs text-zinc-400 mt-1">
            {p.done} of {p.live} tasks done{dueText}
          </div>
        </li>
      );
    })}
  </ul>
);

const Identities: React.FC<{ rows: IdentityBar[] }> = ({ rows }) => (
  <ul className="space-y-3.5">
    {rows.map((r, idx) => {
      const pct = r.tasksLive ? Math.round((100 * r.tasksDone) / r.tasksLive) : 0;
      return (
        <li key={`${r.name}-${idx}`}>
          <div className="flex items-baseline justify-between gap-3 mb-1.5">
            <span className="text-sm font-bold text-zinc-100">{r.name}</span>
            <span className="num text-xs text-zinc-400 shrink-0">{r.habitXp.toLocaleString('en-US')} XP</span>
          </div>
          <Bar pct={pct} label={`${r.name}: ${pct}% of project tasks`} />
          <div className="num text-xs text-zinc-400 mt-1">
            {pct}% of project tasks · {r.study7d} study this week
          </div>
        </li>
      );
    })}
  </ul>
);

const MacroCardBody: React.FC<{ macros: LiveMacros }> = ({ macros }) => {
  const diff = macros.targets.kcal - macros.kcal;
  const calStatus = diff >= 0
    ? `${diff.toLocaleString('en-US')} left`
    : `${Math.abs(diff).toLocaleString('en-US')} over`;
  const rows = [
    { name: 'Protein', val: macros.p, target: macros.targets.p },
    { name: 'Carbs', val: macros.c, target: macros.targets.c },
    { name: 'Fat', val: macros.f, target: macros.targets.f },
  ];
  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 mb-3">
        <div className="min-w-0">
          <span className="text-3xl font-extrabold tracking-tight num">{macros.kcal.toLocaleString('en-US')}</span>
          <span className="text-sm text-zinc-400 num"> / {macros.targets.kcal.toLocaleString('en-US')} kcal</span>
        </div>
        <span className={`num text-xs font-semibold shrink-0 ${diff < 0 ? 'text-amber-300' : 'text-zinc-300'}`}>{calStatus}</span>
      </div>
      <ul className="space-y-2.5">
        {rows.map((r) => (
          <li key={r.name}>
            <div className="flex items-baseline justify-between gap-2 mb-1">
              <span className="text-xs text-zinc-300">{r.name}</span>
              <span className="num text-xs text-zinc-300">
                <strong className="text-white">{r.val}g</strong> / {r.target}g
              </span>
            </div>
            <Bar pct={(100 * r.val) / Math.max(1, r.target)} label={`${r.name}: ${r.val}g of ${r.target}g`} />
          </li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-between gap-2 mt-3 pt-2.5 border-t border-white/10 text-xs text-zinc-400">
        <span className="num">
          {macros.meals} {macros.meals === 1 ? 'meal' : 'meals'}
          {macros.weight ? ` · ${macros.weight.lb} lb (${shortDate(macros.weight.day)})` : ''}
        </span>
        <a
          href="https://ey3three.github.io/macros/"
          target="_blank"
          rel="noopener noreferrer"
          className="underline text-zinc-300 hover:text-white"
        >
          Macros ↗
        </a>
      </div>
    </div>
  );
};

export const StatsView: React.FC<{ show: Chart[] }> = ({ show }) => {
  const showMoney = show.includes('money');
  const needsLive = show.includes('macros') || show.includes('today');
  const needsToday = show.includes('today');
  const needsNotion = show.some((c) => c !== 'macros');

  const [stats, setStats] = useState<Stats | null>(() => {
    const cached = parseStats(readRaw(CACHE_KEY));
    if (!cached) return null;
    const safe = stripMoney(cached);
    if (cached.money !== null) writeJson(CACHE_KEY, safe);
    return safe;
  });
  const [live, setLive] = useState<LiveApps>(() => {
    const cached = readJson<LiveCache>(LIVE_CACHE_KEY, {});
    return cached.day === todayNY() && cached.live ? cached.live : EMPTY_LIVE;
  });
  const [liveLoaded, setLiveLoaded] = useState(false);
  const [focusMin, setFocusMin] = useState<number>(() => todayFocusMinutes(parseFocusStore(readRaw(STORE_KEY)), todayNY()));
  const [token, setToken] = useState<string | undefined>(() => readJson<Settings>(SETTINGS_KEY, {}).token);
  const [syncToken, setSyncToken] = useState<string | undefined>(() => readActionsToken());
  const [found, setFound] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [syncing, setSyncing] = useState<number | null>(null);
  const [setup, setSetup] = useState(false);
  const [editingToken, setEditingToken] = useState(false);

  const lastLoadRef = useRef(0);
  const syncAbortRef = useRef<AbortController | null>(null);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      syncAbortRef.current?.abort();
      syncAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!showMoney) setStats((prev) => (prev?.money ? stripMoney(prev) : prev));
  }, [showMoney]);

  useEffect(() => {
    if (!needsToday) return;
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORE_KEY) {
        setFocusMin(todayFocusMinutes(parseFocusStore(readRaw(STORE_KEY)), todayNY()));
      }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [needsToday]);

  const loadLive = useCallback(async (tok: string) => {
    const today = todayNY();
    const settings = readJson<Settings>(SETTINGS_KEY, {});
    const cachedIds: LiveGistIds = {
      macrosGistId: settings.macrosGistId,
      yogaGistId: settings.yogaGistId,
      studyGistId: settings.studyGistId,
    };

    const focusTask = needsToday
      ? (async () => {
          const local = parseFocusStore(readRaw(STORE_KEY));
          try {
            let fid = settings.gistId;
            let remote = fid ? await readGist(tok, fid) : null;
            if (!remote) {
              fid = await findGist(tok);
              remote = fid ? await readGist(tok, fid) : null;
            }
            const merged = local && remote ? merge(local, remote) : (remote || local);
            return { minutes: todayFocusMinutes(merged, today), gistId: fid };
          } catch {
            return { minutes: todayFocusMinutes(local, today), gistId: settings.gistId };
          }
        })()
      : Promise.resolve(null);

    const [appsRes, focusRes] = await Promise.all([
      fetchLiveApps(tok, cachedIds, today),
      focusTask,
    ]);
    if (!mounted.current) return;

    setLive(appsRes.live);
    setLiveLoaded(true);
    writeJson(LIVE_CACHE_KEY, { day: today, live: appsRes.live });

    if (focusRes) setFocusMin(focusRes.minutes);

    const latest = readJson<Settings>(SETTINGS_KEY, {});
    if (latest.token === tok) {
      const next: Settings = { ...latest };
      if (appsRes.ids.macrosGistId) next.macrosGistId = appsRes.ids.macrosGistId;
      else delete next.macrosGistId;
      if (appsRes.ids.yogaGistId) next.yogaGistId = appsRes.ids.yogaGistId;
      else delete next.yogaGistId;
      if (appsRes.ids.studyGistId) next.studyGistId = appsRes.ids.studyGistId;
      else delete next.studyGistId;
      if (focusRes?.gistId) next.gistId = focusRes.gistId;
      writeJson(SETTINGS_KEY, next);
    }
  }, [needsToday]);

  const load = useCallback(async (tok: string, announce = false, preserveNote = false) => {
    lastLoadRef.current = Date.now();
    setLoading(true);
    try {
      const livePromise = needsLive ? loadLive(tok).catch(() => {}) : Promise.resolve();
      if (needsNotion) {
        let id = readJson<Settings>(SETTINGS_KEY, {}).statsGistId;
        let fresh = id ? await readStats(tok, id) : null;
        if (!fresh) {
          id = await findStatsGist(tok);
          fresh = id ? await readStats(tok, id) : null;
        }
        await livePromise;
        if (!mounted.current) return;
        if (fresh && id) {
          const safe = stripMoney(fresh);
          setStats(showMoney ? fresh : safe);
          writeJson(CACHE_KEY, safe);
          const latest = readJson<Settings>(SETTINGS_KEY, {});
          if (latest.token === tok) writeJson(SETTINGS_KEY, { ...latest, statsGistId: id });
          if (!preserveNote) setNote(null);
          if (announce) statsChannel()?.postMessage({ stats: safe }); // the other embeds on this Notion page redraw too
        } else if (!preserveNote) {
          setNote('No chart numbers yet. They show up after the first Notion stats sync runs.');
        }
      } else {
        await livePromise;
        if (!mounted.current) return;
        if (!preserveNote) setNote(null);
      }
    } catch (err) {
      if (!mounted.current) return;
      if (!preserveNote) {
        setNote(err instanceof StatsError ? err.message : 'Could not load the numbers. Showing the last ones saved here.');
      }
    } finally {
      if (mounted.current) setLoading(false);
    }
  }, [showMoney, needsLive, needsNotion, loadLive]);

  useEffect(() => {
    if (token) load(token);
    else savedToken().then((tok) => { if (mounted.current) setFound(tok); });
  }, [token, load]);

  // Fresh numbers when the page comes back to the screen (throttled), and new numbers from another embed on the page.
  useEffect(() => {
    const ch = statsChannel();
    const again = () => {
      if (document.visibilityState === 'visible' && token && Date.now() - lastLoadRef.current >= VISIBILITY_COOLDOWN_MS) {
        load(token);
      }
    };
    const heard = (e: MessageEvent) => {
      const parsed = e.data?.stats ? parseStats(JSON.stringify(e.data.stats)) : null;
      if (parsed) {
        const safe = stripMoney(parsed);
        lastLoadRef.current = Date.now();
        if (showMoney) {
          setStats((prev) => ({ ...safe, money: prev?.money ?? null }));
          if (token) load(token);
        } else {
          setStats(safe);
          if (needsLive && token) void loadLive(token).catch(() => {});
        }
      } else if (token) {
        load(token);
      }
    };
    ch?.addEventListener('message', heard);
    document.addEventListener('visibilitychange', again);
    return () => {
      document.removeEventListener('visibilitychange', again);
      ch?.removeEventListener('message', heard);
    };
  }, [token, load, loadLive, needsLive, showMoney]);

  const connect = (value: string) => {
    const tok = value.trim();
    if (!tok) {
      setNote('Paste a GitHub token before saving.');
      return;
    }
    const latest = readJson<Settings>(SETTINGS_KEY, {});
    const next: Settings = { ...latest, token: tok };
    if (latest.token !== tok) {
      delete next.statsGistId;
      delete next.macrosGistId;
      delete next.yogaGistId;
      delete next.studyGistId;
    }
    writeJson(SETTINGS_KEY, next);
    setToken(tok);
    setEditingToken(false);
    setNote(null);
  };
  const saveSyncToken = (value: string) => {
    const tok = value.trim();
    if (!tok) {
      setNote('Paste a GitHub Actions token before saving.');
      return;
    }
    saveActionsToken(tok);
    setSyncToken(tok);
    setSetup(false);
    setNote(null);
  };

  const refresh = async () => {
    if (!token) return;
    if (!syncToken || !needsNotion) { load(token); return; }
    syncAbortRef.current?.abort();
    const controller = new AbortController();
    syncAbortRef.current = controller;
    setNote(null);
    setSyncing(0);
    if (needsLive) void loadLive(token).catch(() => {});
    try {
      const ok = await runSync(syncToken, (secs) => { if (mounted.current) setSyncing(secs); }, 240, controller.signal);
      if (!mounted.current || controller.signal.aborted) return;
      if (!ok) {
        setNote('The sync ran into a problem reading Notion. The last numbers stay up. GitHub → Ey3Three/focus → Actions shows why.');
        await load(token, true, true);
      } else {
        await load(token, true);
      }
    } catch (err) {
      if (!mounted.current || controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
      setNote(err instanceof StatsError ? err.message : 'Could not start the sync.');
    } finally {
      if (syncAbortRef.current === controller) syncAbortRef.current = null;
      if (mounted.current) setSyncing(null);
    }
  };

  const updated = stats
    ? new Date(stats.updated).toLocaleString('en-US', { timeZone: TZ, weekday: 'short', hour: 'numeric', minute: '2-digit' })
    : null;

  const card = (c: Chart): React.ReactNode => {
    if (c === 'macros') {
      if (!token && !live.macros) return null;
      return (
        <Card key={c} title="Macros today">
          {live.macros ? (
            <MacroCardBody macros={live.macros} />
          ) : liveLoaded ? (
            <div className="flex items-center justify-between gap-2">
              <Empty>No Macro Log gist found yet.</Empty>
              <a
                href="https://ey3three.github.io/macros/"
                target="_blank"
                rel="noopener noreferrer"
                className="text-xs underline text-zinc-300 hover:text-white shrink-0"
              >
                Macros ↗
              </a>
            </div>
          ) : (
            <Empty>Loading live macros…</Empty>
          )}
        </Card>
      );
    }
    if (c === 'today') {
      if (!token && focusMin === 0 && !stats && !live.macros && !live.yoga && !live.study) return null;
      const targeted = stats ? stats.habits.filter((h) => h.target !== null && h.target > 0) : [];
      const met = targeted.filter((h) => h.done >= h.target!).length;
      const rows = [
        {
          label: 'Focus',
          value: `${focusMin} min`,
          active: focusMin > 0,
        },
        {
          label: 'Macros',
          value: live.macros
            ? `${live.macros.kcal.toLocaleString('en-US')}/${live.macros.targets.kcal.toLocaleString('en-US')} kcal · ${live.macros.p}/${live.macros.targets.p}g P`
            : '—',
          active: Boolean(live.macros && live.macros.kcal > 0),
        },
        {
          label: 'Yoga',
          value: live.yoga
            ? `${live.yoga.loggedToday ? (live.yoga.durationToday ? `✓ ${live.yoga.durationToday} min` : '✓ Logged') : 'Not logged'} · ${live.yoga.weekCount}/5 wk`
            : '—',
          active: Boolean(live.yoga?.loggedToday),
        },
        {
          label: 'Study',
          value: live.study
            ? `${live.study.reviewsToday} ${live.study.reviewsToday === 1 ? 'review' : 'reviews'}${live.study.dumpsToday > 0 ? ` · ${live.study.dumpsToday} ${live.study.dumpsToday === 1 ? 'dump' : 'dumps'}` : ''} · ${live.study.activeDays7d}/7d`
            : '—',
          active: Boolean(live.study && (live.study.reviewsToday > 0 || live.study.dumpsToday > 0)),
        },
        {
          label: 'Habits',
          value: stats ? `${met}/${targeted.length} at target this wk` : '—',
          active: Boolean(stats && targeted.length > 0 && met === targeted.length),
        },
      ];
      return (
        <Card key={c} title="Today">
          <ul className="space-y-2.5">
            {rows.map((r) => (
              <li key={r.label} className="flex items-baseline justify-between gap-3">
                <span className="text-sm text-zinc-400 shrink-0">{r.label}</span>
                <span className={`num text-sm text-right truncate ${r.active ? 'text-white font-semibold' : 'text-zinc-300'}`}>{r.value}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap gap-x-3 gap-y-1 mt-3 pt-2.5 border-t border-white/10 text-xs text-zinc-400">
            {APP_LINKS.map((link) => (
              <a
                key={link.label}
                href={link.href}
                target="_blank"
                rel="noopener noreferrer"
                className="underline text-zinc-300 hover:text-white"
              >
                {link.label} ↗
              </a>
            ))}
          </div>
        </Card>
      );
    }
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
                  {stats.closes.oldest && <Big value={`${Math.max(0, -daysUntil(stats.closes.oldest))}d`} label={`since the oldest ask, ${shortDate(stats.closes.oldest)}`} />}
                </div>
                {stats.closes.names.length > 0 && <div className="text-sm text-zinc-300 mt-3">{stats.closes.names.slice(0, 6).join(' · ')}{stats.closes.names.length > 6 ? ` · +${stats.closes.names.length - 6}` : ''}</div>}
              </>
            ) : <Empty>The Ask Ledger could not be read.</Empty>}
          </Card>
        );
      case 'intensive': {
        const i = stats.intensive;
        const startDelta = i?.start ? daysUntil(i.start) : null;
        return (
          <Card key={c} title="March intensive">
            {i ? (
              <>
                <div className="flex gap-4 mb-3">
                  <Big value={i.deposits} label="deposits in" />
                  <Big value={`${i.bedsTaken}/${i.beds}`} label="beds assigned" />
                  {i.start && startDelta !== null && (
                    startDelta > 0
                      ? <Big value={startDelta} label={`${startDelta === 1 ? 'day' : 'days'} to ${shortDate(i.start)}`} />
                      : startDelta === 0
                        ? <Big value="Today" label={`starts ${shortDate(i.start)}`} />
                        : <Big value={`${-startDelta}d`} label={`since ${shortDate(i.start)}`} />
                  )}
                </div>
                <Bar pct={(100 * i.bedsTaken) / Math.max(1, i.beds)} label={`Beds assigned: ${i.bedsTaken} of ${i.beds}`} />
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
                  {m.debts.map((d, idx) => (
                    <li key={`${d.name}-${idx}`}>
                      <div className="flex items-baseline justify-between gap-3 mb-1.5">
                        <span className="text-sm font-bold text-zinc-100">{d.name}</span>
                        <span className="num text-sm shrink-0">{Math.round(100 * slain(d))}% slain</span>
                      </div>
                      <Bar pct={100 * slain(d)} label={`${d.name}: ${Math.round(100 * slain(d))}% slain`} />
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
        const targeted = stats.habits.filter((h) => h.target !== null && h.target > 0);
        const met = targeted.filter((h) => h.done >= h.target!).length;
        const studied = stats.study.reduce((a, s) => a + s.done, 0);
        const studyTarget = stats.study.reduce((a, s) => a + (s.target || 0), 0);
        return (
          <Card key={c} title="This week">
            <div className="grid grid-cols-2 gap-4">
              <Big value={thisWeek} label={`tasks done (last week ${lastWeek})`} />
              <Big value={`${met}/${targeted.length}`} label="habits at target" />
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
      <div className="text-xs text-zinc-400 mt-2 flex flex-wrap gap-x-3 gap-y-1 items-center">
        {needsNotion && updated && <span>From Notion · {updated}</span>}
        {!needsNotion && liveLoaded && <span>Live from GitHub Gist</span>}
        {syncing !== null ? (
          <span className="text-white" role="status" aria-live="polite">Syncing from Notion… {syncing}s</span>
        ) : loading ? (
          <span role="status" aria-live="polite">Checking for new numbers…</span>
        ) : token ? (
          <button type="button" onClick={refresh} className="underline cursor-pointer hover:text-white text-zinc-300">Refresh</button>
        ) : null}
        {needsNotion && token && !syncToken && !setup && (
          <button type="button" onClick={() => setSetup(true)} className="underline cursor-pointer hover:text-white">Set up Refresh to sync Notion</button>
        )}
        {token && !editingToken && note && (
          <button type="button" onClick={() => setEditingToken(true)} className="underline cursor-pointer hover:text-white">Change token</button>
        )}
        {needsNotion && token && syncToken && !setup && note && (
          <button type="button" onClick={() => setSetup(true)} className="underline cursor-pointer hover:text-white">Change sync token</button>
        )}
      </div>
      {needsNotion && stats && stats.missing.length > 0 && (
        <div className="text-xs text-zinc-400 mt-1">Not read on the last sync: {stats.missing.map((m) => m.split(':')[0]).join(', ')}.</div>
      )}
      {note && <div className="text-sm text-zinc-300 mt-2" role="status" aria-live="polite">{note}</div>}
      {setup && (
        <form
          className="text-xs text-zinc-400 mt-2 flex gap-2 items-center flex-wrap"
          onSubmit={(e) => {
            e.preventDefault();
            const v = new FormData(e.currentTarget).get('a');
            saveSyncToken(v ? String(v) : '');
          }}
        >
          <span>Paste a GitHub token with Actions: Read and write on Ey3Three/focus:</span>
          <input name="a" type="password" autoComplete="off" className="bg-white/10 rounded-lg px-2 py-1 text-white w-40" aria-label="GitHub Actions token" />
          <button type="submit" className="underline text-white cursor-pointer">Save</button>
          <button type="button" onClick={() => setSetup(false)} className="underline text-zinc-400 hover:text-white cursor-pointer">Cancel</button>
        </form>
      )}
      {(!token || editingToken) && (
        <div className="text-xs text-zinc-400 mt-2">
          {!token && found && !editingToken ? (
            <>To show your Extended Brain numbers,{' '}
              <button type="button" onClick={() => connect(found)} className="underline text-white cursor-pointer">use the GitHub token saved on this device</button>
              {' '}or{' '}
              <button type="button" onClick={() => setEditingToken(true)} className="underline text-white cursor-pointer">paste a different token</button>.</>
          ) : (
            <form
              className="flex gap-2 items-center flex-wrap"
              onSubmit={(e) => {
                e.preventDefault();
                const v = new FormData(e.currentTarget).get('t');
                connect(v ? String(v) : '');
              }}
            >
              <span>To show your Extended Brain numbers, paste a GitHub token (gist only):</span>
              <input name="t" type="password" autoComplete="off" className="bg-white/10 rounded-lg px-2 py-1 text-white w-40" aria-label="GitHub token" />
              <button type="submit" className="underline text-white cursor-pointer">Save</button>
              {(token || found) && (
                <button type="button" onClick={() => setEditingToken(false)} className="underline text-zinc-400 hover:text-white cursor-pointer">Cancel</button>
              )}
            </form>
          )}
        </div>
      )}
    </div>
  );
};
