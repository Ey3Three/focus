import { describe, expect, it, vi } from 'vitest';
import { findStudyBlockCheckbox, hasStudyReviewsOnDay } from '../scripts/notion-sync';
import {
  dayName, emptyStats, ensureTodayLog, exact, IDS, mergeSections, Notion, notionClient, NotionError, readSection, todayLog,
} from '../src/eb';

describe('daily log names', () => {
  it('match the existing logs', () => {
    expect(dayName('2026-11-16')).toBe('November 16, 2026');
  });
});

describe("today's daily log", () => {
  it('returns the existing log and skips trashed or archived rows', async () => {
    const n: Notion = vi.fn(async () => ({
      results: [
        { id: 'trashed', in_trash: true },
        { id: 'archived', archived: true },
        { id: 'a' },
      ],
    }));
    expect(await todayLog(n, '2026-12-12')).toEqual({ id: 'a' });
  });
  it('makes it from the @Today template with the habit links', async () => {
    const calls: any[] = [];
    const n: Notion = async (path, method, body) => { calls.push({ path, method, body }); return path.includes('/query') ? { results: [] } : { id: 'new' }; };
    expect(await todayLog(n, '2026-12-12')).toEqual({ id: 'new' });
    const create = calls[1].body;
    expect(create.template.template_id).toBe(IDS.todayTemplate);
    expect(create.properties.Name.title[0].text.content).toBe('December 12, 2026');
    expect(create.properties['Habit days'].relation).toHaveLength(4);
  });
  it('falls back to a plain page when the template is refused', async () => {
    let posts = 0;
    const n: Notion = async (path, method, body: any) => {
      if (path.includes('/query')) return { results: [] };
      posts++;
      if (body.template) throw new NotionError(400, 'no templates');
      return { id: 'plain' };
    };
    expect(await todayLog(n, '2026-12-12')).toEqual({ id: 'plain' });
    expect(posts).toBe(2);
  });
  it('makes nothing when asked only to look', async () => {
    const n: Notion = vi.fn(async () => ({ results: [] }));
    expect(await todayLog(n, '2026-12-12', false)).toBeNull();
    expect(n).toHaveBeenCalledTimes(1);
  });
  it('ensureTodayLog queries only once whether creating or reusing', async () => {
    const nExisting: Notion = vi.fn(async () => ({ results: [{ id: 'a' }] }));
    expect(await ensureTodayLog(nExisting, '2026-12-12')).toEqual({ page: { id: 'a' }, created: false });
    expect(nExisting).toHaveBeenCalledTimes(1);

    const nCreate: Notion = vi.fn(async (path) => (path.includes('/query') ? { results: [] } : { id: 'new' }));
    expect(await ensureTodayLog(nCreate, '2026-12-12')).toEqual({ page: { id: 'new' }, created: true });
    expect(nCreate).toHaveBeenCalledTimes(2);
  });
});

describe('merging sections', () => {
  it('keeps the last numbers for a section that failed and names it', () => {
    const before = { ...emptyStats(), habits: [{ name: 'Rehearsal', done: 1, target: 3 }] };
    const out = mergeSections(before, [{ section: 'habits', error: '404: nope' }, { section: 'study', data: { study: [] } }]);
    expect(out.habits).toEqual(before.habits);
    expect(out.missing).toEqual(['Habits: 404: nope']);
  });
  it('clears a section from missing once it reads', () => {
    const before = { ...emptyStats(), missing: ['Habits: 404'] };
    expect(mergeSections(before, [{ section: 'habits', data: { habits: [] } }]).missing).toEqual([]);
  });
});

describe('eb section readers and client', () => {
  it('excludes trashed tasks from tasksByWeek', async () => {
    const n: Notion = async () => ({
      results: [
        { id: 't1', properties: { done: { checkbox: true }, Status: { status: { name: '✅' } }, Calendar: { date: { start: '2026-12-12' } } } },
        { id: 't2', properties: { done: { checkbox: true }, Status: { status: { name: '🗑️' } }, Calendar: { date: { start: '2026-12-12' } } } },
      ],
      has_more: false,
    });
    const res = await readSection(n, 'tasks', '2026-12-12');
    const lastWeek = res.tasksByWeek![res.tasksByWeek!.length - 1];
    expect(lastWeek.done).toBe(1);
  });

  it('normalizes timestamped .date.start values to NY YYYY-MM-DD', async () => {
    const n: Notion = async (path) => {
      if (path.includes(IDS.projects)) {
        return {
          results: [{ id: 'p1', properties: { Name: { title: [{ plain_text: 'Launch' }] }, due: { date: { start: '2026-12-13T03:00:00.000Z' } } } }],
          has_more: false,
        };
      }
      if (path.includes(IDS.tasks)) return { results: [], has_more: false };
      if (path.includes(IDS.ask)) {
        return {
          results: [{ id: 'c1', properties: { Name: { title: [{ plain_text: 'Alex' }] }, 'Date Asked': { date: { start: '2026-12-10T02:30:00.000Z' } } } }],
          has_more: false,
        };
      }
      return { results: [], has_more: false };
    };
    const proj = await readSection(n, 'projects', '2026-12-12');
    expect(proj.projects![0].due).toBe('2026-12-12');

    const cls = await readSection(n, 'closes', '2026-12-12');
    expect(cls.closes!.oldest).toBe('2026-12-09');
  });

  it('skips trashed and archived snapshots in money', async () => {
    const n: Notion = async (path) => {
      if (path.includes(IDS.debts)) return { results: [], has_more: false };
      if (path.includes(IDS.snapshot)) {
        return {
          results: [
            { id: 's1', in_trash: true, created_time: '2026-12-12T15:00:00.000Z', properties: { 'Bank Balance': { number: 9999 } } },
            { id: 's2', archived: true, created_time: '2026-12-11T15:00:00.000Z', properties: { 'Bank Balance': { number: 8888 } } },
            { id: 's3', created_time: '2026-12-10T15:00:00.000Z', properties: { 'Bank Balance': { number: 1200 }, 'Committed Next 10 Days': { number: 300 } } },
          ],
        };
      }
      return { results: [] };
    };
    const res = await readSection(n, 'money', '2026-12-12');
    expect(res.money).toEqual({ debts: [], bank: 1200, committed: 300, day: '2026-12-10' });
  });

  it('URL-encodes pagination cursors in exact()', async () => {
    const paths: string[] = [];
    const n: Notion = async (path) => {
      paths.push(path);
      if (paths.length === 1) return { object: 'list', has_more: true, next_cursor: 'abc+def/1=2', property_item: { type: 'rollup', rollup: { number: 1 } } };
      return { object: 'list', has_more: false, property_item: { type: 'rollup', rollup: { number: 5 } } };
    };
    const val = await exact(n, { id: 'p1', properties: { Score: { id: 'prop%id' } } }, 'Score');
    expect(val).toBe(5);
    expect(paths[1]).toContain('start_cursor=abc%2Bdef%2F1%3D2');
  });

  it('retries transient network errors in notionClient and throws after final attempt', async () => {
    let calls = 0;
    const flakyFetch = (async () => {
      calls++;
      if (calls < 3) throw new TypeError('network down');
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as unknown as typeof fetch;
    const n = notionClient('tok', flakyFetch, 1);
    expect(await n('/test')).toEqual({ ok: true });
    expect(calls).toBe(3);

    const alwaysDown = vi.fn(async () => { throw new TypeError('still down'); }) as unknown as typeof fetch;
    const nFail = notionClient('tok', alwaysDown, 1);
    await expect(nFail('/test')).rejects.toThrow(NotionError);
    expect(alwaysDown).toHaveBeenCalledTimes(4);
  });
});

describe('study -> Study Block habit sync helpers', () => {
  it('detects study review events on the target NY day and ignores non-review events', () => {
    const raw = {
      events: [
        { kind: 'note', note: 'dump', ts: Date.parse('2026-12-15T15:00:00.000Z') },
        { kind: 'mark', ts: Date.parse('2026-12-15T16:00:00.000Z') },
        // 2026-12-16T03:30Z is 2026-12-15 22:30 EST in New York
        { id: 'rev-1', ts: Date.parse('2026-12-16T03:30:00.000Z'), grade: 3 },
      ],
    };
    expect(hasStudyReviewsOnDay(raw, '2026-12-15')).toBe(true);
    expect(hasStudyReviewsOnDay(raw, '2026-12-16')).toBe(false);
    expect(hasStudyReviewsOnDay({ events: [{ kind: 'note', note: 'dump', ts: Date.parse('2026-12-15T15:00:00.000Z') }] }, '2026-12-15')).toBe(false);
    expect(hasStudyReviewsOnDay(null, '2026-12-15')).toBe(false);
  });

  it('finds Study Block checkbox case-insensitively with trimming and ignores non-checkbox properties', () => {
    expect(findStudyBlockCheckbox({
      properties: {
        Name: { type: 'title', title: [] },
        '  study block ': { type: 'checkbox', checkbox: false },
      },
    })).toEqual({ name: '  study block ', checked: false });

    expect(findStudyBlockCheckbox({
      properties: {
        'Study Block': { type: 'checkbox', checkbox: true },
      },
    })).toEqual({ name: 'Study Block', checked: true });

    expect(findStudyBlockCheckbox({
      properties: {
        'Study Block': { type: 'rich_text', rich_text: [] },
      },
    })).toBeNull();

    expect(findStudyBlockCheckbox(null)).toBeNull();
  });
});
