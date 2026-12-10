import React, { useCallback, useEffect, useRef, useState } from 'react';
import { emptyStore, parse, Session, Store, syncStore } from './store';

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
interface Settings { token?: string; gistId?: string }

const length = (p: Phase) => (p === 'focus' ? FOCUS_MIN : BREAK_MIN) * 60;
const nowIso = () => new Date().toISOString();
const dayOf = (iso: string) => new Date(iso).toLocaleDateString('en-CA');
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

/** A GitHub token already saved on this device by the Study app or Yoga Journey (same site). */
async function savedToken(): Promise<string | null> {
  const journey = get<{ token?: string }>('yogaJourney.sync.v1', {}).token;
  if (journey) return journey;
  try {
    const dbs = indexedDB.databases ? await indexedDB.databases() : [];
    if (!dbs.some((d) => d.name === 'study')) return null;
    return await new Promise((resolve) => {
      const req = indexedDB.open('study');
      req.onerror = () => resolve(null);
      req.onsuccess = () => {
        const db = req.result;
        try {
          const g = db.transaction('kv', 'readonly').objectStore('kv').get('settings');
          g.onsuccess = () => { db.close(); resolve(g.result?.gistToken || null); };
          g.onerror = () => { db.close(); resolve(null); };
        } catch { db.close(); resolve(null); }
      };
    });
  } catch {
    return null;
  }
}

export const Focus: React.FC<{ block: string }> = ({ block }) => {
  const [t, setT] = useState<Timer>(() => {
    const saved = get<Timer>(timerKey(block), { phase: 'focus', endAt: null, left: length('focus'), startedAt: null });
    return saved.endAt ? { ...saved, left: Math.max(0, (saved.endAt - Date.now()) / 1000) } : saved;
  });
  const [todayMin, setTodayMin] = useState(0);
  const [settings, setSettings] = useState<Settings>(() => get<Settings>(SETTINGS_KEY, {}));
  const [found, setFound] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const audio = useRef<AudioContext | null>(null);
  const finishing = useRef(false);
  const running = t.endAt !== null;

  const save = (next: Timer) => { setT(next); put(timerKey(block), next); };

  const refreshToday = useCallback(() => {
    const today = dayOf(nowIso());
    setTodayMin(Object.values(loadStore().sessions)
      .filter((s) => s.block === block && dayOf(s.start) === today)
      .reduce((a, s) => a + s.minutes, 0));
  }, [block]);

  useEffect(() => { refreshToday(); }, [refreshToday]);
  useEffect(() => { if (!settings.token) savedToken().then(setFound); }, [settings.token]);

  const sync = useCallback(async (s: Settings) => {
    if (!s.token) return;
    try {
      const res = await syncStore(s.token, s.gistId, loadStore());
      put(STORE_KEY, res.store);
      const next = { ...s, gistId: res.gistId };
      put(SETTINGS_KEY, next);
      setSettings(next);
    } catch {
      setNote('Saved on this device. It syncs next time there is a connection.');
    }
  }, []);

  useEffect(() => { sync(get<Settings>(SETTINGS_KEY, {})); }, [sync]);

  const tone = (freq: number, at: number, dur: number) => {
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
  };

  const finish = useCallback(() => {
    if (finishing.current) return;
    finishing.current = true;
    setT((cur) => {
      let next: Timer;
      if (cur.phase === 'focus') {
        tone(784, 0, 1.2); tone(659, 0.4, 1.2); tone(523, 0.8, 2);
        const end = nowIso();
        const session: Session = { id: `focus-${Date.now()}`, block, start: cur.startedAt || end, end, minutes: FOCUS_MIN, pageId: null };
        const store = loadStore();
        store.sessions[session.id] = session;
        put(STORE_KEY, store);
        refreshToday();
        setNote(`Logged ${FOCUS_MIN} minutes of ${block}. Take your break.`);
        sync(get<Settings>(SETTINGS_KEY, {}));
        next = { phase: 'break', endAt: null, left: length('break'), startedAt: null };
      } else {
        tone(523, 0, 0.5); tone(784, 0.2, 0.9);
        setNote('Break over. Start the next round when you are ready.');
        next = { phase: 'focus', endAt: null, left: length('focus'), startedAt: null };
      }
      put(timerKey(block), next);
      return next;
    });
    window.setTimeout(() => { finishing.current = false; }, 800);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block, refreshToday, sync]);

  useEffect(() => {
    if (t.endAt === null) return;
    const tick = () => {
      const left = (t.endAt! - Date.now()) / 1000;
      if (left <= 0) finish();
      else setT((cur) => ({ ...cur, left }));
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
    const next = { ...get<Settings>(SETTINGS_KEY, {}), token: token.trim() };
    put(SETTINGS_KEY, next);
    setSettings(next);
    sync(next);
  };

  const pct = (100 * (length(t.phase) - t.left)) / length(t.phase);
  const fresh = !running && t.left >= length(t.phase) - 0.5;
  const accent = t.phase === 'focus' ? '#D82900' : '#2563EB';

  return (
    <div className="min-h-screen bg-zinc-950 text-white flex items-center justify-center p-3">
      <div className="w-full max-w-xl">
        <div className="h-1.5 w-full bg-white/10 rounded-full overflow-hidden">
          <div className="h-full transition-all" style={{ width: `${pct.toFixed(2)}%`, background: accent }} />
        </div>
        <div className="flex items-center justify-between gap-4 pt-3">
          <div>
            <div className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400">
              {block} · {t.phase === 'focus' ? `Focus ${FOCUS_MIN}` : `Break ${BREAK_MIN}`}
            </div>
            <div className="text-5xl sm:text-6xl font-extrabold tracking-tight num" role="timer">{mmss(t.left)}</div>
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
        {note && <div className="text-sm text-zinc-300 mt-2">{note}</div>}
        {!settings.token && (
          <div className="text-xs text-zinc-400 mt-2">
            {found ? (
              <>Sessions save here. To send them to Today&apos;s Log,{' '}
                <button type="button" onClick={() => connect(found)} className="underline text-white cursor-pointer">use the GitHub token saved on this device</button>.</>
            ) : (
              <form className="flex gap-2 items-center" onSubmit={(e) => { e.preventDefault(); const v = new FormData(e.currentTarget).get('t'); if (v) connect(String(v)); }}>
                <span>To send sessions to Today&apos;s Log, paste a GitHub token (gist only):</span>
                <input name="t" type="password" autoComplete="off" className="bg-white/10 rounded-lg px-2 py-1 text-white w-40" aria-label="GitHub token" />
                <button type="submit" className="underline text-white cursor-pointer">Save</button>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
