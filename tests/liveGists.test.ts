import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_MACRO_TARGETS,
  extractTodayMacros,
  extractTodayStudy,
  extractTodayYoga,
  fetchLiveApps,
  MACROS_FILE,
  STUDY_FILE,
  todayFocusMinutes,
  YOGA_FILE,
} from '../src/liveGists';
import { Store } from '../src/store';

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

describe('extractTodayMacros', () => {
  it('sums entries weighted by servings, falls back to 4/4/9 kcal, uses profile targets, and finds latest weight <= today', () => {
    const raw = {
      profile: { targets: { kcal: 2400, p: 200, c: 230, f: 75 } },
      days: {
        '2026-12-15': {
          entries: [
            { servings: 1.5, per: { kcal: 200, p: 20, c: 10, f: 8 } },
            // Missing per.kcal -> computes 30*4 + 40*4 + 10*9 = 370 * 2 = 740
            { servings: 2, per: { p: 30, c: 40, f: 10 } },
          ],
        },
        '2026-12-14': {
          entries: [{ servings: 1, per: { kcal: 999, p: 50, c: 50, f: 50 } }],
        },
      },
      weights: {
        '2026-12-10': 186.2,
        '2026-12-14': { lb: 184.74 },
        '2026-12-16': 182.0, // future date ignored
      },
    };

    expect(extractTodayMacros(raw, '2026-12-15')).toEqual({
      day: '2026-12-15',
      kcal: 1040,
      p: 90,
      c: 95,
      f: 32,
      targets: { kcal: 2400, p: 200, c: 230, f: 75 },
      meals: 2,
      weight: { day: '2026-12-14', lb: 184.7 },
    });
  });

  it('uses default targets and handles missing day/weights or array weights cleanly', () => {
    const raw = {
      days: {},
      weights: [
        ['2026-12-11', 185],
        ['2026-12-15', { lb: 183.5 }],
      ],
    };
    expect(extractTodayMacros(raw, '2026-12-15')).toEqual({
      day: '2026-12-15',
      kcal: 0,
      p: 0,
      c: 0,
      f: 0,
      targets: DEFAULT_MACRO_TARGETS,
      meals: 0,
      weight: { day: '2026-12-15', lb: 183.5 },
    });

    expect(extractTodayMacros(null, '2026-12-15')).toBeNull();
    expect(extractTodayMacros([], '2026-12-15')).toBeNull();
  });
});

describe('extractTodayYoga', () => {
  it('reads today log status, duration, and Monday-Sunday week count up to today', () => {
    // 2026-12-15 is a Tuesday; Monday of that week is 2026-12-14
    const raw = {
      logs: {
        '2026-12-13': { duration: 45 }, // Sunday of prior week -> excluded
        '2026-12-14': { duration: 30 }, // Monday -> counted
        '2026-12-15': { duration: 60 }, // Tuesday (today) -> counted
        '2026-12-16': { duration: 20 }, // future -> excluded
      },
    };
    expect(extractTodayYoga(raw, '2026-12-15')).toEqual({
      day: '2026-12-15',
      loggedToday: true,
      durationToday: 60,
      weekCount: 2,
    });
  });

  it('handles unlogged today and null duration', () => {
    expect(extractTodayYoga({ logs: { '2026-12-14': { duration: null } } }, '2026-12-15')).toEqual({
      day: '2026-12-15',
      loggedToday: false,
      durationToday: null,
      weekCount: 1,
    });
    expect(extractTodayYoga({ logs: { '2026-12-15': { duration: null } } }, '2026-12-15')).toEqual({
      day: '2026-12-15',
      loggedToday: true,
      durationToday: null,
      weekCount: 1,
    });
    expect(extractTodayYoga(undefined, '2026-12-15')).toBeNull();
  });
});

describe('extractTodayStudy', () => {
  it('counts reviews, dumps on today (NY time), and distinct active study days in the last 7 days', () => {
    // 2026-12-16T03:30:00.000Z is 2026-12-15 22:30 EST in New York!
    const lateTodayNy = Date.parse('2026-12-16T03:30:00.000Z');
    const middayTodayNy = Date.parse('2026-12-15T15:00:00.000Z');
    const twoDaysAgo = Date.parse('2026-12-13T16:00:00.000Z');
    const sixDaysAgo = Date.parse('2026-12-09T16:00:00.000Z'); // inside 7d window (Dec 9..Dec 15)
    const sevenDaysAgo = Date.parse('2026-12-08T16:00:00.000Z'); // outside 7d window

    const raw = {
      events: [
        { id: 'r1', ts: middayTodayNy, grade: 3 },
        { id: 'r2', ts: lateTodayNy, grade: 4 },
        { id: 'd1', kind: 'note', note: 'dump', ts: middayTodayNy },
        { id: 'h1', kind: 'note', note: 'hook', ts: middayTodayNy }, // not a dump or review
        { id: 'm1', kind: 'mark', ts: Date.parse('2026-12-11T16:00:00.000Z') }, // mark does not count as studied day
        { id: 'r3', ts: twoDaysAgo, grade: 3 },
        { id: 'd2', kind: 'note', note: 'dump', ts: sixDaysAgo },
        { id: 'r4', ts: sevenDaysAgo, grade: 3 },
      ],
    };

    expect(extractTodayStudy(raw, '2026-12-15')).toEqual({
      day: '2026-12-15',
      reviewsToday: 2,
      dumpsToday: 1,
      activeDays7d: 3, // Dec 15, Dec 13, Dec 9
    });
  });

  it('handles empty or malformed input gracefully', () => {
    expect(extractTodayStudy({ events: [] }, '2026-12-15')).toEqual({
      day: '2026-12-15',
      reviewsToday: 0,
      dumpsToday: 0,
      activeDays7d: 0,
    });
    expect(extractTodayStudy(null, '2026-12-15')).toBeNull();
  });
});

describe('todayFocusMinutes', () => {
  it('sums minutes across all blocks on today in NY time', () => {
    const store: Store = {
      version: 1,
      sessions: {
        s1: { id: 's1', block: 'Deep Work', start: '2026-12-15T14:00:00.000Z', end: '2026-12-15T14:25:00.000Z', minutes: 25, pageId: null },
        s2: { id: 's2', block: 'Study', start: '2026-12-16T02:00:00.000Z', end: '2026-12-16T02:25:00.000Z', minutes: 25, pageId: null }, // Dec 15 21:00 NY
        s3: { id: 's3', block: 'Deep Work', start: '2026-12-14T14:00:00.000Z', end: '2026-12-14T14:25:00.000Z', minutes: 25, pageId: null },
      },
    };
    expect(todayFocusMinutes(store, '2026-12-15')).toBe(50);
    expect(todayFocusMinutes(null, '2026-12-15')).toBe(0);
  });
});

describe('fetchLiveApps', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('discovers all uncached gist IDs in a single paginated /gists scan and fetches them in parallel', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/gists?per_page=100&page=1')) {
        return jsonResponse([
          { id: 'gid-macros', files: { [MACROS_FILE]: {} } },
          { id: 'gid-yoga', files: { [YOGA_FILE]: {} } },
          { id: 'gid-study', files: { [STUDY_FILE]: {} } },
        ]);
      }
      if (url.endsWith('/gists/gid-macros')) {
        return jsonResponse({
          files: {
            [MACROS_FILE]: {
              content: JSON.stringify({
                days: { '2026-12-15': { entries: [{ servings: 1, per: { kcal: 500, p: 40, c: 50, f: 15 } }] } },
              }),
            },
          },
        });
      }
      if (url.endsWith('/gists/gid-yoga')) {
        return jsonResponse({
          files: {
            [YOGA_FILE]: {
              content: JSON.stringify({
                logs: { '2026-12-15': { duration: 45 } },
              }),
            },
          },
        });
      }
      if (url.endsWith('/gists/gid-study')) {
        return jsonResponse({
          files: {
            [STUDY_FILE]: {
              content: JSON.stringify({
                events: [{ ts: Date.parse('2026-12-15T15:00:00.000Z') }],
              }),
            },
          },
        });
      }
      return new Response('Not Found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchLiveApps('tok', {}, '2026-12-15');
    expect(res.ids).toEqual({
      macrosGistId: 'gid-macros',
      yogaGistId: 'gid-yoga',
      studyGistId: 'gid-study',
    });
    expect(res.live.macros?.kcal).toBe(500);
    expect(res.live.yoga?.durationToday).toBe(45);
    expect(res.live.study?.reviewsToday).toBe(1);

    // Exactly 1 /gists list scan + 3 gist reads
    const listCalls = fetchMock.mock.calls.filter(([u]) => String(u).includes('/gists?per_page=100'));
    expect(listCalls).toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('gracefully returns null for missing gists and evicts stale 404 gist IDs', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('/gists?per_page=100')) return jsonResponse([]);
      if (url.endsWith('/gists/stale-macros')) return new Response('Not Found', { status: 404 });
      return new Response('Not Found', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const res = await fetchLiveApps('tok', { macrosGistId: 'stale-macros' }, '2026-12-15');
    expect(res.live).toEqual({ macros: null, yoga: null, study: null });
    expect(res.ids.macrosGistId).toBeUndefined();
  });
});
