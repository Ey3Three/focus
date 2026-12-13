import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { LogField, LogState, Section, TodayTask } from './eb';
import { liveRefresh, relay, relaySettings, saveRelay } from './live';

// The capture embed: tap to log into the Extended Brain. Each tap writes to
// Notion through the live relay, Notion's formulas and rollups recount, and the
// chart embeds on the page redraw. ?show=habits,shutdown,capture,today picks
// the parts a page shows.

const RED = '#D82900';
export const PARTS = ['habits', 'checkin', 'shutdown', 'capture', 'today'] as const;
export type Part = (typeof PARTS)[number];

const HABITS: { field: LogField; label: string }[] = [
  { field: 'studyBlock', label: 'Study Block' },
  { field: 'rehearsal', label: 'Rehearsal' },
  { field: 'shutdown', label: 'Daily Shutdown' },
  { field: 'weeklyReview', label: 'Weekly Review' },
];
const MOODS = ['inspired', 'energized', 'happy', 'calm', 'uncertain', 'anxious', 'frustrated', 'tired', 'hopeless', 'angry', 'distracted'];
const VALUES: { field: LogField; label: string }[] = [
  { field: 'growth', label: 'Personal growth' },
  { field: 'freedom', label: 'Freedom' },
  { field: 'discipline', label: 'Discipline' },
  { field: 'nonattachment', label: 'Non-attachment' },
];
// Which chart sections each kind of change moves, so only those are read again.
const MOVES: Record<string, Section[]> = {
  habit: ['habits', 'identities'],
  task: ['tasks', 'projects', 'inbox', 'identities'],
  note: ['inbox'],
};

interface Today { day: string; log: LogState | null; tasks: TodayTask[] }

const Panel: React.FC<{ title: string; children: React.ReactNode }> = ({ title, children }) => (
  <section className="bg-white/[0.04] border border-white/10 rounded-2xl p-4">
    <h2 className="text-xs font-bold uppercase tracking-[0.14em] text-zinc-400 mb-3">{title}</h2>
    {children}
  </section>
);

const Pill: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode; wide?: boolean; label?: string }> = ({ on, onClick, children, wide, label }) => (
  <button
    type="button"
    aria-pressed={on}
    aria-label={label}
    onClick={onClick}
    className={`min-h-[44px] ${wide ? 'px-4' : 'px-3'} rounded-xl text-sm font-semibold cursor-pointer transition-colors ${on ? 'text-white' : 'bg-white/[0.07] text-zinc-300 hover:bg-white/[0.12]'}`}
    style={on ? { background: RED } : undefined}
  >
    {children}
  </button>
);

/** A text field that saves when you leave it or press Enter. */
const SaveField: React.FC<{ value: string; placeholder: string; onSave: (v: string) => void }> = ({ value, placeholder, onSave }) => {
  const [v, setV] = useState(value);
  useEffect(() => setV(value), [value]);
  const commit = () => { if (v.trim() !== value.trim()) onSave(v.trim()); };
  return (
    <input
      value={v}
      placeholder={placeholder}
      onChange={(e) => setV(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
      className="w-full bg-white/[0.07] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 outline-none focus:ring-2 focus:ring-white/30"
    />
  );
};

export const Capture: React.FC<{ show: Part[] }> = ({ show }) => {
  const [ready, setReady] = useState(() => !!relaySettings());
  const [today, setToday] = useState<Today | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const pending = useRef(0);
  const savedTimer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    try { setToday(await relay<Today>('/today')); setNote(null); } catch (err) {
      setNote(err instanceof Error ? err.message : 'Could not reach the relay.');
    }
  }, []);
  useEffect(() => { if (ready) load(); }, [ready, load]);
  useEffect(() => {
    const again = () => { if (document.visibilityState === 'visible' && ready && pending.current === 0) load(); };
    document.addEventListener('visibilitychange', again);
    return () => document.removeEventListener('visibilitychange', again);
  }, [ready, load]);

  const flash = (msg: string) => {
    setSaved(msg);
    window.clearTimeout(savedTimer.current);
    savedTimer.current = window.setTimeout(() => setSaved(null), 1800);
  };

  /** Runs a write; on failure, puts the screen back the way Notion has it. */
  const write = async (fn: () => Promise<void>, moves: Section[], msg = 'Saved to Notion') => {
    pending.current++;
    try {
      await fn();
      flash(msg);
      setNote(null);
      liveRefresh(moves).catch(() => { /* the hourly sync catches the charts up */ });
    } catch (err) {
      setNote(err instanceof Error ? err.message : 'That did not save.');
      await load();
    } finally {
      pending.current--;
    }
  };

  const setField = (field: LogField, value: unknown, moves: Section[] = []) => {
    setToday((t) => (t ? { ...t, log: { ...(t.log || blankLog(t.day)), [field]: value } as LogState } : t));
    return write(async () => {
      const log = await relay<LogState>('/log', { field, value });
      setToday((t) => (t ? { ...t, log } : t));
    }, moves);
  };

  const capture = (kind: 'task' | 'note') => {
    const name = draft.trim();
    if (!name) return;
    setDraft('');
    write(async () => { await relay(`/${kind}`, { name }); }, MOVES[kind], kind === 'task' ? 'Task added to the Task Inbox' : 'Note added to the Notes Inbox');
  };

  const tick = (task: TodayTask) => {
    const done = !task.done;
    setToday((t) => (t ? { ...t, tasks: t.tasks.map((x) => (x.id === task.id ? { ...x, done } : x)) } : t));
    write(async () => { await relay('/task/done', { id: task.id, done }); }, MOVES.task, done ? 'Done' : 'Back on the list');
  };

  if (!ready) {
    return (
      <div className="min-h-screen bg-zinc-950 text-white p-3">
        <Panel title="Connect the live relay">
          <form className="space-y-2" onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const url = String(f.get('url') || '');
            const key = String(f.get('key') || '');
            if (url && key) { saveRelay(url, key); setReady(true); }
          }}>
            <input name="url" placeholder="Relay address, e.g. eb-relay.yourname.workers.dev" autoComplete="off" className="w-full bg-white/[0.07] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500" />
            <input name="key" type="password" placeholder="Capture key" autoComplete="off" className="w-full bg-white/[0.07] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500" />
            <button type="submit" className="min-h-[44px] px-4 rounded-xl font-bold text-white cursor-pointer" style={{ background: RED }}>Connect</button>
            <p className="text-xs text-zinc-500">Saved on this device only. Every embed on this site uses it.</p>
          </form>
        </Panel>
      </div>
    );
  }

  const log = today?.log || (today ? blankLog(today.day) : null);
  const dayLabel = today ? new Date(`${today.day}T12:00:00Z`).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'long', month: 'short', day: 'numeric' }) : '';
  const parts: Record<Part, React.ReactNode> = {
    habits: log && (
      <Panel key="habits" title={`Habits · ${dayLabel}`}>
        <div className="grid grid-cols-2 gap-2">
          {HABITS.map((h) => (
            <Pill key={h.field} wide on={log[h.field] as boolean} onClick={() => setField(h.field, !log[h.field], MOVES.habit)}>
              {log[h.field] ? '✓ ' : ''}{h.label}
            </Pill>
          ))}
        </div>
        <p className="text-xs text-zinc-500 mt-2">Home Practice and class audits count on their own from Yoga Journey and the Class Log.</p>
      </Panel>
    ),
    checkin: log && (
      <Panel key="checkin" title="Energy and mood">
        <div className="flex gap-2 mb-3" role="group" aria-label="Energy 1 to 5">
          {['1', '2', '3', '4', '5'].map((e) => (
            <Pill key={e} on={log.energy === e} label={`Energy ${e}`} onClick={() => setField('energy', log.energy === e ? null : e)}>{e}</Pill>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {MOODS.map((m) => {
            const on = log.mood.includes(m);
            return <Pill key={m} on={on} onClick={() => setField('mood', on ? log.mood.filter((x) => x !== m) : [...log.mood, m])}>{m}</Pill>;
          })}
        </div>
      </Panel>
    ),
    shutdown: log && (
      <Panel key="shutdown" title="Shutdown">
        <div className="flex items-center gap-2 mb-3">
          <span className="text-sm text-zinc-300 flex-1">Did you do today&apos;s MVP?</span>
          {['Yes', 'No'].map((v) => <Pill key={v} on={log.mvp === v} onClick={() => setField('mvp', log.mvp === v ? null : v)}>{v}</Pill>)}
        </div>
        <div className="space-y-2 mb-4">
          <SaveField value={log.thankful} placeholder="One thing you are thankful for today" onSave={(v) => setField('thankful', v)} />
          <SaveField value={log.tomorrow} placeholder="How are you going to make tomorrow count?" onSave={(v) => setField('tomorrow', v)} />
        </div>
        <div className="space-y-3">
          {VALUES.map((v) => (
            <div key={v.field}>
              <div className="text-xs text-zinc-400 mb-1">{v.label}</div>
              <div className="grid grid-cols-10 gap-1" role="group" aria-label={`${v.label}, 1 to 10`}>
                {Array.from({ length: 10 }, (_, i) => i + 1).map((s) => {
                  const on = log[v.field] === s;
                  return (
                    <button key={s} type="button" aria-pressed={on} onClick={() => setField(v.field, on ? null : s)}
                      className={`min-h-[36px] rounded-lg text-xs font-bold num cursor-pointer ${on ? 'text-white' : 'bg-white/[0.07] text-zinc-400 hover:bg-white/[0.12]'}`}
                      style={on ? { background: RED } : undefined}>{s}</button>
                  );
                })}
              </div>
            </div>
          ))}
          <SaveField value={log.valuesAction} placeholder="One action for tomorrow for any value that scored low" onSave={(v) => setField('valuesAction', v)} />
        </div>
      </Panel>
    ),
    capture: (
      <Panel key="capture" title="Capture">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') capture('task'); }}
          placeholder="What just came up?"
          className="w-full bg-white/[0.07] rounded-xl px-3 py-2.5 text-sm text-white placeholder:text-zinc-500 outline-none focus:ring-2 focus:ring-white/30"
        />
        <div className="flex gap-2 mt-2">
          <button type="button" onClick={() => capture('task')} disabled={!draft.trim()} className="flex-1 min-h-[44px] rounded-xl font-bold text-white cursor-pointer disabled:opacity-40" style={{ background: RED }}>Task</button>
          <button type="button" onClick={() => capture('note')} disabled={!draft.trim()} className="flex-1 min-h-[44px] rounded-xl font-bold bg-white/[0.1] cursor-pointer disabled:opacity-40">Note</button>
        </div>
        <p className="text-xs text-zinc-500 mt-2">Tasks land in the Task Inbox, notes in the Notes Inbox, ready to clarify.</p>
      </Panel>
    ),
    today: today && (
      <Panel key="today" title="Today's tasks">
        {today.tasks.length ? (
          <ul className="space-y-1">
            {today.tasks.map((t) => (
              <li key={t.id}>
                <button type="button" onClick={() => tick(t)} aria-pressed={t.done} className="w-full flex items-center gap-3 min-h-[44px] text-left cursor-pointer rounded-lg hover:bg-white/[0.04] px-1">
                  <span className="w-5 h-5 rounded-md shrink-0 flex items-center justify-center text-xs font-bold" style={t.done ? { background: RED } : { border: '1.5px solid rgba(255,255,255,0.35)' }}>{t.done ? '✓' : ''}</span>
                  <span className={`flex-1 text-sm ${t.done ? 'line-through text-zinc-500' : 'text-zinc-200'}`}>{t.name}</span>
                  {t.mvp && <span className="text-[10px] font-bold tracking-wider" style={{ color: RED }}>MVP</span>}
                </button>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-zinc-400">Today&apos;s list is clear.</p>}
      </Panel>
    ),
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-white p-3">
      <div className={`grid gap-3 ${show.length > 1 ? 'sm:grid-cols-2' : ''}`}>{today ? show.map((p) => parts[p]) : null}</div>
      <div className="text-xs mt-2 flex gap-3 items-center min-h-[18px]">
        {!today && !note && <span className="text-zinc-500">Loading today from Notion…</span>}
        {saved && <span className="text-white">{saved}</span>}
        {today && <button type="button" onClick={load} className="underline text-zinc-500 hover:text-white cursor-pointer">Reload from Notion</button>}
      </div>
      {note && <div className="text-sm text-zinc-300 mt-1">{note}</div>}
    </div>
  );
};

function blankLog(day: string): LogState {
  return {
    id: '', day, studyBlock: false, rehearsal: false, shutdown: false, weeklyReview: false, energy: null, mood: [], mvp: null,
    thankful: '', tomorrow: '', growth: null, freedom: null, discipline: null, nonattachment: null, valuesAction: '',
  };
}

