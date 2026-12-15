import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ACTIONS_KEY, countByDay, countByWeek, MONEY_FILE, mondayOf, nyDay, parseStats, readActionsToken, readRatio, readStats,
  rosterCounts, runSync, saveActionsToken, SHARED_ACTIONS_KEY, shortTrack, slain,
  STATS_FILE, Stats, StatsError, stripMoney, writeMoneyStats, writeStats,
} from '../src/stats';

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

describe('stats', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('reads the done/target ratio from the Notion formulas', () => {
    expect(readRatio('●●○○○  2/5')).toEqual({ done: 2, target: 5 });
    expect(readRatio('▰▰▰▱  3/4')).toEqual({ done: 3, target: 4 });
    expect(readRatio('●●●●●●●  9/7')).toEqual({ done: 9, target: 7 });
    expect(readRatio('●●●  3/3 ✅')).toEqual({ done: 3, target: 3 });
    expect(readRatio('●●○○○  2/5   ')).toEqual({ done: 2, target: 5 });
    expect(readRatio('▰▱▱  1 / 3 🔥 streak')).toEqual({ done: 1, target: 3 });
    expect(readRatio('●●○○○  2/5 this week')).toEqual({ done: 2, target: 5 });
    expect(readRatio('4 this week (set a target)')).toEqual({ done: 4, target: null });
    expect(readRatio('')).toEqual({ done: 0, target: null });
    expect(readRatio(null)).toEqual({ done: 0, target: null });
    expect(readRatio(undefined)).toEqual({ done: 0, target: null });
  });
  it('shortens Track names', () => {
    expect(shortTrack('Track 1 · The Head — Anatomy, Biomechanics + Sequencing (Jason Crandell)')).toBe('Track 1 · The Head');
    expect(shortTrack('Track 2 · The Heart · Personal Development + NS Self-Regulation (ET)')).toBe('Track 2 · The Heart');
  });
  it('puts days in Monday weeks, New York time', () => {
    expect(mondayOf('2026-12-12')).toBe('2026-12-07');
    expect(mondayOf('2026-12-07')).toBe('2026-12-07');
    expect(mondayOf('2026-12-13')).toBe('2026-12-07');
    expect(nyDay('2026-12-13T03:00:00.000Z')).toBe('2026-12-12');
    expect(nyDay('2026-12-12')).toBe('2026-12-12');
  });
  it('counts done tasks into the last eight weeks', () => {
    const weeks = countByWeek(['2026-12-12', '2026-12-08', '2026-12-01', '2026-01-01', '2027-01-05'], '2026-12-12');
    expect(weeks).toHaveLength(8);
    expect(weeks[7]).toEqual({ week: '2026-12-07', done: 2 });
    expect(weeks[6]).toEqual({ week: '2026-11-30', done: 1 });
    expect(weeks[0].week).toBe('2026-10-19');
    expect(weeks.reduce((a, w) => a + w.done, 0)).toBe(3);
  });
  it('rejects malformed numbers and validates nested fields defensively', () => {
    expect(parseStats('not json')).toBeNull();
    expect(parseStats('{"version":2}')).toBeNull();
    expect(parseStats('{"version":1,"updated":"x","habits":"nope"}')!.habits).toEqual([]);

    const parsed = parseStats(JSON.stringify({
      version: 1,
      updated: '2026-12-12T12:00:00.000Z',
      habits: [{ name: 'Read', done: 3, target: 5 }, { name: 'Bad', done: 'nope' }],
      money: {
        debts: [{ name: 'Card', balance: 500, start: 1000 }, { name: 'Broken', balance: 'x', start: 100 }],
        bank: 'not-a-number',
        committed: 200,
        day: 123,
      },
      missing: ['Habits: 404', 42, null, 'Money: 500'],
      inbox: { tasks: 2, notes: 'bad' },
    }))!;
    expect(parsed.habits).toEqual([{ name: 'Read', done: 3, target: 5 }]);
    expect(parsed.money).toEqual({
      debts: [{ name: 'Card', balance: 500, start: 1000 }],
      bank: null,
      committed: 200,
      day: null,
    });
    expect(parsed.missing).toEqual(['Habits: 404', 'Money: 500']);
    expect(parsed.inbox).toBeNull();
  });
  it('counts unrouted captures by day for two weeks', () => {
    const days = countByDay(['2026-12-12', '2026-12-12', '2026-11-29', '2026-11-28'], '2026-12-12');
    expect(days).toHaveLength(14);
    expect(days[13]).toEqual({ day: '2026-12-12', count: 2 });
    expect(days[0]).toEqual({ day: '2026-11-29', count: 1 });
  });
  it('works out % slain the way the Debts formula does', () => {
    expect(slain({ name: 'a', balance: 750, start: 1000 })).toBe(0.25);
    expect(slain({ name: 'b', balance: 1200, start: 1000 })).toBe(0);
    expect(slain({ name: 'c', balance: 0, start: 0 })).toBe(0);
  });
  it('counts deposits and beds from the roster tables', () => {
    const board = [['Room', 'Bed', 'Price', 'Who', 'Deposit', 'Balance due Feb 25'],
      ['Main House Bedroom 1', 'private queen', '$1,600', 'Alex Rivera', '✅ $300', '$1,300'],
      ['Sunroom', 'twin', '$1,000', 'open', '', ''],
      ['Sunroom', 'twin', '$1,000', 'Sam Lee', '✅ $300', '$700']];
    const recon = [['Who', 'Deposit', 'Intake form', 'Bed', 'What is needed'],
      ['Alex Rivera', '✅ in', '✅ Sep 19', 'x', 'y'],
      ['Jordan Kim', '❌ not in', '✅ Sep 30', '', ''],
      ['Taylor Chen', '✅ in by Dec 12', '✅ in', '', '']];
    expect(rosterCounts([[['Point', 'x']], board, recon])).toEqual({ deposits: 2, bedsTaken: 2, beds: 3 });
    expect(rosterCounts([board])).toBeNull();
  });
  it('fills new sections with safe defaults in old numbers', () => {
    const s = parseStats('{"version":1,"updated":"x"}')!;
    expect(s.identities).toEqual([]);
    expect(s.inbox).toBeNull();
    expect(s.money).toBeNull();
    expect(s.missing).toEqual([]);
  });

  it('throws StatsError on corrupt readStats or non-ok truncated raw_url fetch', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      files: { [STATS_FILE]: { truncated: false, content: '{bad' } },
    })));
    await expect(readStats('tok', 'gid')).rejects.toThrow(StatsError);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        files: { [STATS_FILE]: { truncated: true, raw_url: 'https://gist.githubusercontent.com/raw/stats' } },
      }))
      .mockResolvedValueOnce(new Response('bad gateway', { status: 502 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(readStats('tok', 'gid')).rejects.toThrow(StatsError);
  });

  it('throws StatsError when writeStats receives 404 on PATCH or POST', async () => {
    const sample = parseStats('{"version":1,"updated":"2026-12-12T12:00:00.000Z"}')!;
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })));
    await expect(writeStats('tok', 'gid', sample)).rejects.toThrow(StatsError);
    await expect(writeStats('tok', undefined, sample)).rejects.toThrow(StatsError);
  });

  it('matches newly dispatched run by run ID rather than client clock', async () => {
    const fetchMock = vi.fn()
      // Pre-dispatch query: latest existing run is id=100 (even with a far-future created_at simulating clock skew)
      .mockResolvedValueOnce(jsonResponse({ workflow_runs: [{ id: 100, status: 'completed', conclusion: 'failure', created_at: '2099-01-01T00:00:00Z' }] }))
      // Dispatch POST
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      // First poll: only old run id=100 present -> must keep polling
      .mockResolvedValueOnce(jsonResponse({ workflow_runs: [{ id: 100, status: 'completed', conclusion: 'failure', created_at: '2099-01-01T00:00:00Z' }] }))
      // Second poll: new run id=101 in progress
      .mockResolvedValueOnce(jsonResponse({ workflow_runs: [{ id: 101, status: 'in_progress', conclusion: null, created_at: '2020-01-01T00:00:00Z' }, { id: 100, status: 'completed', conclusion: 'failure' }] }))
      // Third poll: new run id=101 completed successfully
      .mockResolvedValueOnce(jsonResponse({ workflow_runs: [{ id: 101, status: 'completed', conclusion: 'success', created_at: '2020-01-01T00:00:00Z' }] }));
    vi.stubGlobal('fetch', fetchMock);

    const ticks: number[] = [];
    const ok = await runSync('tok', (s) => ticks.push(s), 60, undefined, 5);
    expect(ok).toBe(true);
    expect(ticks).toHaveLength(3);
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('strips money without mutating input while preserving every other section', () => {
    const full: Stats = {
      version: 1,
      updated: '2026-12-13T15:00:00.000Z',
      habits: [{ name: 'Meditate', done: 4, target: 5 }],
      tasksByWeek: [{ week: '2026-12-07', done: 12 }],
      projects: [{ name: 'Focus', done: 3, live: 5, due: '2026-12-31' }],
      study: [{ name: 'Track 1 · The Head', done: 2, target: 3 }],
      identities: [{ name: 'Builder', tasksDone: 3, tasksLive: 5, habitXp: 400, study7d: 2 }],
      inbox: { tasks: 1, notes: 2 },
      captures: [{ day: '2026-12-13', count: 2 }],
      closes: { waiting: 1, oldest: '2026-12-01', names: ['Alex'] },
      intensive: { deposits: 2, bedsTaken: 2, beds: 3, start: '2027-03-01' },
      money: {
        debts: [{ name: 'Card', balance: 450, start: 1000 }],
        bank: 3200,
        committed: 900,
        day: '2026-12-13',
      },
      missing: ['None'],
    };
    const snapshot = structuredClone(full);
    const stripped = stripMoney(full);

    expect(stripped).not.toBe(full);
    expect(stripped.money).toBeNull();
    expect(stripped).toEqual({ ...snapshot, money: null });
    expect(full).toEqual(snapshot);
    expect(full.money).toEqual(snapshot.money);
  });

  it('writes isolated financial stats to a dedicated gist via writeMoneyStats', async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => jsonResponse({ id: 'money-gid' }));
    vi.stubGlobal('fetch', fetchMock);
    const money: Stats['money'] = {
      debts: [{ name: 'Card', balance: 250, start: 1000 }],
      bank: 1500,
      committed: 400,
      day: '2026-12-13',
    };

    await writeMoneyStats('tok', 'money-gid', money, '2026-12-13T15:00:00.000Z');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.github.com/gists/money-gid');
    expect(init?.method).toBe('PATCH');
    const body = JSON.parse(String(init?.body));
    expect(JSON.parse(body.files[MONEY_FILE].content)).toEqual({
      version: 1,
      updated: '2026-12-13T15:00:00.000Z',
      money,
    });

    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })));
    await expect(writeMoneyStats('tok', 'money-gid', money, '2026-12-13T15:00:00.000Z')).rejects.toThrow(StatsError);
  });

  it('aborts runSync immediately when AbortSignal fires', async () => {
    const controller = new AbortController();
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({ workflow_runs: [{ id: 50 }] }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }));
    vi.stubGlobal('fetch', fetchMock);

    const promise = runSync('tok', () => {}, 60, controller.signal, 5000);
    setTimeout(() => controller.abort(), 10);
    await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('reads and writes shared GitHub Actions token across focus.actions.v1 and ey3three.actions.v1', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => { store.set(k, v); },
      removeItem: (k: string) => { store.delete(k); },
    });

    expect(readActionsToken()).toBeUndefined();

    // Reads from shared key when focus key is absent
    store.set(SHARED_ACTIONS_KEY, JSON.stringify({ token: 'shared-tok' }));
    expect(readActionsToken()).toBe('shared-tok');

    // Saves to both keys
    saveActionsToken('  new-tok  ');
    expect(JSON.parse(store.get(ACTIONS_KEY)!)).toEqual({ token: 'new-tok' });
    expect(JSON.parse(store.get(SHARED_ACTIONS_KEY)!)).toEqual({ token: 'new-tok' });
    expect(readActionsToken()).toBe('new-tok');
  });
});
