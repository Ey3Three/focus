import { describe, expect, it, vi } from 'vitest';
import { dayName, emptyStats, IDS, mergeSections, Notion, NotionError, todayLog } from '../src/eb';

describe('daily log names', () => {
  it('match the existing logs', () => {
    expect(dayName('2026-11-16')).toBe('November 16, 2026');
  });
});

describe("today's daily log", () => {
  it('returns the existing log', async () => {
    const n: Notion = vi.fn(async () => ({ results: [{ id: 'a' }] }));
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
