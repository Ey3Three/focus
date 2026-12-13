import React, { useCallback, useEffect, useRef, useState } from 'react';
import { nyDay } from './stats';
import { emptyStore, merge, parse, Session, Store, SyncError, syncStore } from './store';
import { savedToken } from './token';

// Pomodoro: 25 minutes of focus, then a 5 minute break. A finished focus
// round is saved, synced to the gist, and becomes a review row on today's
// log in Log Database [EB] at the next Notion sync.

const FOCUS_MIN = 25;
const BREAK_MIN = 5;
const STORE_KEY = 'focus.sessions.v1';
const SETTINGS_KEY = 'focus.sync.v1';
const timerKey = (block: string) => `focus.timer.${block}`;

type Phase = 'focus' | 'break';
interface Timer { phase: Phase; endAt: number | null; left: number; startedAt: string | null }
interface Settings { token?: string; gistId?: string; statsGistId?: string }

const length = (p: Phase) => (p === 'focus' ? FOCUS_MIN : BREAK_MIN) * 60;
const nowIso = () => new Date().toISOString();
const mmss = (secs: number) => {
  const s = Math.max(0, Math.ceil(secs));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function get<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function put(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}
const loadStore = (): Store => { try { return parse(localStorage.getItem(STORE_KEY)) || emptyStore(); } catch { return emptyStore(); } };
const readTimer = (block: string): Timer => {
  const saved = get<Timer>(timerKey(block), { phase: 'focus', endAt: null, left: length('focus'), startedAt: null });
  return saved.endAt ? { ...saved, left: Math.max(0, (saved.endAt - Date.now()) / 1000) } : saved;
};

export const Focus: React.FC<{ block: string }> = ({ block }) => {
  const [t, setT] = useState<Timer>(() => readTimer(block));
  const [todayMin, setTodayMin] = useState(0);
  const [settings, setSettings] = useState<Settings>(() => get<Settings>(SETTINGS_KEY, {}));
  const [found, setFound] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [editingToken, setEditingToken] = useState(false);

  const tRef = useRef<Timer>(t);
  tRef.current = t;
  const audio = useRef<AudioContext | null>(null);
  const finishing = useRef(false);
  const finishTimer = useRef<number | null>(null);
  const syncQueue = useRef<Promise<void>>(Promise.resolve());
  const mounted = useRef(true);
  const running = t.endAt !== null;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (finishTimer.current !== null) {
        window.clearTimeout(finishTimer.current);
        finishTimer.current = null;
      }
      if (audio.current) {
        audio.current.close().catch(() => {});
        audio.current = null;
      }
    };
  }, []);

  const save = useCallback((next: Timer) => {
    tRef.current = next;
    setT(next);
    put(timerKey(block), next);
  }, [block]);

  const refreshToday = useCallback(() => {
    const today = nyDay(nowIso());
    setTodayMin(Object.values(loadStore().sessions)
      .filter((s) => s.block === block && nyDay(s.start) === today)
      .reduce((a, s) => a + s.minutes, 0));
  }, [block]);

  useEffect(() => { refreshToday(); }, [refreshToday]);
  useEffect(() => {
    if (!settings.token) {
      savedToken().then((tok) => { if (mounted.current) setFound(tok); });
    }
  }, [settings.token]);

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') refreshToday(); };
    const onStorage = (e: StorageEvent) => {
      if (e.key === timerKey(block)) {
        const next = readTimer(block);
        tRef.current = next;
        setT(next);
      } else if (e.key === STORE_KEY) {
        refreshToday();
      } else if (e.key === SETTINGS_KEY) {
        setSettings(get<Settings>(SETTINGS_KEY, {}));
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('storage', onStorage);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('storage', onStorage);
    };
  }, [block, refreshToday]);

  const sync = useCallback((override?: Settings) => {
    const task = syncQueue.current.then(async () => {
      const s = override || get<Settings>(SETTINGS_KEY, {});
      if (!s.token) return;
      try {
        const res = await syncStore(s.token, s.gistId, loadStore());
        const merged = merge(loadStore(), res.store);
        put(STORE_KEY, merged);
        const latest = get<Settings>(SETTINGS_KEY, {});
        if (latest.token === s.token) {
          const next: Settings = { ...latest, gistId: res.gistId };
          put(SETTINGS_KEY, next);
          if (mounted.current) setSettings(next);
        }
        if (mounted.current) {
          refreshToday();
          setSyncError(null);
        }
      } catch (err) {
        if (!mounted.current) return;
        setSyncError(err instanceof SyncError
          ? err.message
          : 'Saved on this device. It syncs next time there is a connection.');
      }
    });
    syncQueue.current = task.catch(() => {});
    return task;
  }, [refreshToday]);

  useEffect(() => { sync(); }, [sync]);

  const tone = useCallback((freq: number, at: number, dur: number) => {
    const ctx = audio.current;
    if (!ctx) return;
    try {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      const t0 = ctx.currentTime + at;
      o.frequency.value = freq;
      o.connect(g); g.connect(ctx.destination);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(0.22, t0 + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      o.start(t0); o.stop(t0 + dur + 0.05);
    } catch { /* ignore */ }
  }, []);

  const finish = useCallback(() => {
    const cur = tRef.current;
    if (finishing.current || cur.endAt === null) return;
    finishing.current = true;
    if (cur.phase === 'focus') {
      tone(784, 0, 1.2); tone(659, 0.4, 1.2); tone(523, 0.8, 2);
      const end = cur.endAt ? new Date(cur.endAt).toISOString() : nowIso();
      const start = cur.startedAt || end;
      const id = `focus-${block}-${start}-${end}`;
      const store = loadStore();
      if (!store.sessions[id]) {
        const session: Session = { id, block, start, end, minutes: FOCUS_MIN, pageId: null };
        store.sessions[id] = session;
        put(STORE_KEY, store);
      }
      save({ phase: 'break', endAt: null, left: length('break'), startedAt: null });
      refreshToday();
      setNote(`Logged ${FOCUS_MIN} minutes of ${block}. Take your break.`);
      sync();
    } else {
      tone(523, 0, 0.5); tone(784, 0.2, 0.9);
      save({ phase: 'focus', endAt: null, left: length('focus'), startedAt: null });
      setNote('Break over. Start the next round when you are ready.');
    }
    if (finishTimer.current !== null) window.clearTimeout(finishTimer.current);
    finishTimer.current = window.setTimeout(() => {
      finishing.current = false;
      finishTimer.current = null;
    }, 800);
  }, [block, refreshToday, save, sync, tone]);

  useEffect(() => {
    if (t.endAt === null) return;
    const tick = () => {
      const endAt = tRef.current.endAt;
      if (endAt === null) return;
      const left = (endAt - Date.now()) / 1000;
      if (left <= 0) finish();
      else setT((cur) => (cur.endAt === null ? cur : { ...cur, left }));
    };
    tick();
    const id = window.setInterval(tick, 250);
    document.addEventListener('visibilitychange', tick);
    return () => { window.clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [t.endAt, finish]);

  const start = async () => {
    try {
      if (!audio.current) {
        const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
        if (Ctx) audio.current = new Ctx();
      }
      if (audio.current?.state === 'suspended') await audio.current.resume();
    } catch { audio.current = null; }
    tone(660, 0, 0.2);
    setNote(null);
    save({ ...t, endAt: Date.now() + t.left * 1000, startedAt: t.startedAt || (t.phase === 'focus' ? nowIso() : null) });
  };
  const pause = () => save({ ...t, endAt: null, left: t.endAt ? Math.max(0, (t.endAt - Date.now()) / 1000) : t.left });
  const reset = () => { save({ phase: 'focus', endAt: null, left: length('focus'), startedAt: null }); setNote(null); };

  const connect = (token: string) => {
    const tok = token.trim();
    if (!tok) {
      setSyncError('Paste a GitHub token before saving.');
      return;
    }
    const latest = get<Settings>(SETTINGS_KEY, {});
    const next: Settings = { ...latest, token: tok };
    if (latest.token !== tok) delete next.gistId;
    put(SETTINGS_KEY, next);
    setSettings(next);
    setEditingToken(false);
    setSyncError(null);
    sync(next);
  };

  const disconnect = () => {
    const latest = get<Settings>(SETTINGS_KEY, {});
    const next: Settings = { ...latest };
    delete next.token;
    delete next.gistId;
    put(SETTINGS_KEY, next);
    setSettings(next);
    setEditingToken(false);
    setSyncError(null);
  };

  const pct = Math.max(0, Math.min(100, (100 * (length(t.phase) - t.left)) / length(t.phase)));
  const fresh = !running && t.left >= length(t.phase) - 0.5;
  const accent = t.phase === 'focus' ? '#D82900' : '#2563EB';

  return (
    <div className="min-h-screen bg-zinc-950 text-white flex items-center justify-center p-3">
      <div className="w-full max-w-xl">
        <div
          className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden"
          role="progressbar"
          aria-label={`${block} ${t.phase} progress`}
          aria-valuenow={Math.round(pct)}
          aria-valuemin={0}
          aria-valuemax={100}
        >
          <div className="h-full transition-all" style={{ width: `${pct.toFixed(2)}%`, background: accent }} />
        </div>
        <div className="flex items-center justify-between gap-4 pt-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400">
              {block} · {t.phase === 'focus' ? `Focus ${FOCUS_MIN}` : `Break ${BREAK_MIN}`}
            </div>
            <div
              className="text-5xl sm:text-6xl font-extrabold tracking-tight num"
              role="timer"
              aria-label={`${block} ${t.phase} timer, ${mmss(t.left)} remaining`}
            >
              {mmss(t.left)}
            </div>
            <div className="text-xs text-zinc-400 mt-0.5 num">Today: {todayMin} min of {block}</div>
          </div>
          <div className="flex gap-2 shrink-0">
            {running ? (
              <button type="button" onClick={pause} className="min-h-[48px] px-5 rounded-2xl bg-white text-zinc-950 font-bold cursor-pointer hover:bg-zinc-200">Pause</button>
            ) : (
              <button type="button" onClick={start} className="min-h-[48px] px-5 rounded-2xl font-bold cursor-pointer text-white hover:opacity-90" style={{ background: accent }}>
                {fresh ? (t.phase === 'focus' ? 'Start focus' : 'Start break') : 'Resume'}
              </button>
            )}
            {!fresh && (
              <button type="button" onClick={reset} className="min-h-[48px] px-4 rounded-2xl bg-white/10 font-semibold cursor-pointer hover:bg-white/20">Reset</button>
            )}
          </div>
        </div>
        {note && <div className="text-sm text-zinc-300 mt-2" role="status" aria-live="polite">{note}</div>}
        {syncError && <div className="text-sm text-amber-300 mt-2" role="status" aria-live="polite">{syncError}</div>}
        {settings.token && !editingToken && (
          <div className="text-xs text-zinc-400 mt-2 flex gap-3 items-center">
            <button type="button" onClick={() => setEditingToken(true)} className="underline cursor-pointer hover:text-white">Change token</button>
            <button type="button" onClick={disconnect} className="underline cursor-pointer hover:text-white">Disconnect</button>
          </div>
        )}
        {(!settings.token || editingToken) && (
          <div className="text-xs text-zinc-400 mt-2">
            {!settings.token && found && !editingToken ? (
              <>Sessions save here. To send them to Today&apos;s Log,{' '}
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
                <span>To send sessions to Today&apos;s Log, paste a GitHub token (gist only):</span>
                <input name="t" type="password" autoComplete="off" className="bg-white/10 rounded-lg px-2 py-1 text-white w-40" aria-label="GitHub token" />
                <button type="submit" className="underline text-white cursor-pointer">Save</button>
                {(settings.token || found) && (
                  <button type="button" onClick={() => { setEditingToken(false); setSyncError(null); }} className="underline text-zinc-400 hover:text-white cursor-pointer">Cancel</button>
                )}
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
