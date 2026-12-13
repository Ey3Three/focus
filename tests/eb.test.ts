import { afterEach, describe, expect, it, vi } from 'vitest';
import { dayName, emptyStats, fieldValue, IDS, mergeSections, Notion, NotionError, todayLog } from '../src/eb';
import { handle } from '../worker/index';

describe('capture fields', () => {
  it('maps each field to its Notion property', () => {
    expect(fieldValue('studyBlock', true)).toEqual({ prop: 'Study Block', value: { checkbox: true } });
    expect(fieldValue('energy', '4')).toEqual({ prop: 'Energy (1–5)', value: { select: { name: '4' } } });
    expect(fieldValue('mood', ['calm', 'tired'])).toEqual({ prop: 'Mood', value: { multi_select: [{ name: 'calm' }, { name: 'tired' }] } });
    expect(fieldValue('mvp', 'Yes')).toEqual({ prop: 'MVP', value: { multi_select: [{ name: 'Yes' }] } });
    expect(fieldValue('growth', 7)).toEqual({ prop: 'Personal growth (1 to 10)', value: { number: 7 } });
    expect(fieldValue('tomorrow', '')).toEqual({ prop: 'Tomorrow', value: { rich_text: [] } });
  });
  it('refuses values that do not fit', () => {
    expect(typeof fieldValue('energy', '9')).toBe('string');
    expect(typeof fieldValue('mood', ['sleepy'])).toBe('string');
    expect(typeof fieldValue('growth', 11)).toBe('string');
    expect(typeof fieldValue('mvp', 'Maybe')).toBe('string');
  });
  it('names daily logs the way the existing ones are named', () => {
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

describe('relay', () => {
  afterEach(() => vi.unstubAllGlobals());
  const env = { NOTION_TOKEN: 'secret_x', CAPTURE_KEY: 'k3y-long-enough' };
  const req = (path: string, init: RequestInit = {}, key: string | null = env.CAPTURE_KEY) => new Request(`https://eb-relay.test${path}`, {
    ...init, headers: { Origin: 'https://ey3three.github.io', ...(key ? { 'X-Capture-Key': key } : {}), ...(init.headers || {}) },
  });

  it('answers the browser preflight', async () => {
    const res = await handle(req('/today', { method: 'OPTIONS' }, null), env);
    expect(res.status).toBe(204);
    expect(res.headers.get('Access-Control-Allow-Origin')).toBe('https://ey3three.github.io');
  });
  it('refuses a wrong key without calling Notion', async () => {
    const f = vi.fn();
    vi.stubGlobal('fetch', f);
    expect((await handle(req('/today', {}, 'wrong'), env)).status).toBe(401);
    expect(f).not.toHaveBeenCalled();
  });
  it('ticks a habit box on the existing daily log', async () => {
    const calls: any[] = [];
    vi.stubGlobal('fetch', async (url: string, init: any) => {
      calls.push({ url, method: init.method, body: init.body && JSON.parse(init.body) });
      const json = url.includes('/query') ? { results: [{ id: 'log1' }] } : { id: 'log1', properties: { 'Study Block': { checkbox: true } } };
      return new Response(JSON.stringify(json), { status: 200 });
    });
    const res = await handle(req('/log', { method: 'POST', body: JSON.stringify({ field: 'studyBlock', value: true }) }), env);
    expect(res.status).toBe(200);
    expect((await res.json() as any).studyBlock).toBe(true);
    expect(calls[1]).toMatchObject({ url: 'https://api.notion.com/v1/pages/log1', method: 'PATCH', body: { properties: { 'Study Block': { checkbox: true } } } });
  });
  it('turns away an empty capture', async () => {
    vi.stubGlobal('fetch', vi.fn());
    expect((await handle(req('/task', { method: 'POST', body: JSON.stringify({ name: '   ' }) }), env)).status).toBe(400);
  });
});
