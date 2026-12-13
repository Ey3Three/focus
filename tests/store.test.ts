import { afterEach, describe, expect, it, vi } from 'vitest';
import { emptyStore, GIST_FILE, merge, parse, readGist, SyncError, syncStore, writeGist } from '../src/store';

const s = (id: string, pageId: string | null = null) => ({ id, block: 'Study', start: '2026-12-09T20:00:00.000Z', end: '2026-12-09T20:25:00.000Z', minutes: 25, pageId });

const jsonResponse = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status,
  headers: { 'Content-Type': 'application/json' },
});

describe('focus store', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('keeps every session from both copies', () => {
    const a = emptyStore(); a.sessions.x = s('x');
    const b = emptyStore(); b.sessions.y = s('y');
    expect(Object.keys(merge(a, b).sessions).sort()).toEqual(['x', 'y']);
  });
  it('keeps the Notion link from either side', () => {
    const a = emptyStore(); a.sessions.x = s('x');
    const b = emptyStore(); b.sessions.x = s('x', 'abc');
    expect(merge(a, b).sessions.x.pageId).toBe('abc');
    expect(merge(b, a).sessions.x.pageId).toBe('abc');
  });
  it('drops malformed entries and validates fields defensively', () => {
    expect(Object.keys(parse('{"sessions":{"a":{"id":"a"}}}')!.sessions)).toEqual([]);
    expect(parse('not json')).toBeNull();
    expect(parse('null')).toBeNull();
    expect(parse('{}')).toBeNull();
    expect(parse('{"sessions":null}')).toBeNull();

    const parsed = parse(JSON.stringify({
      sessions: {
        badNeg: { id: 'badNeg', start: '2026-12-09T20:00:00.000Z', minutes: -5 },
        proto: { id: '__proto__', start: '2026-12-09T20:00:00.000Z', minutes: 25 },
        ctor: { id: 'constructor', start: '2026-12-09T20:00:00.000Z', minutes: 25 },
        nullFields: { id: 'ok', block: null, start: '2026-12-09T20:00:00.000Z', end: null, minutes: 25, pageId: 42 },
      },
    }))!;
    expect(Object.keys(parsed.sessions)).toEqual(['ok']);
    expect(parsed.sessions.ok).toEqual({
      id: 'ok',
      block: 'Deep Work',
      start: '2026-12-09T20:00:00.000Z',
      end: '2026-12-09T20:00:00.000Z',
      minutes: 25,
      pageId: null,
    });
    expect(({} as any).polluted).toBeUndefined();
  });

  it('throws SyncError when readGist sees corrupt JSON or a failed truncated raw_url fetch', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => jsonResponse({
      files: { [GIST_FILE]: { truncated: false, content: '{corrupt json' } },
    })));
    await expect(readGist('tok', 'gid')).rejects.toThrow(SyncError);

    const fetchMock = vi.fn()
      .mockResolvedValueOnce(jsonResponse({
        files: { [GIST_FILE]: { truncated: true, raw_url: 'https://gist.githubusercontent.com/raw/file' } },
      }))
      .mockResolvedValueOnce(new Response('server error', { status: 500 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(readGist('tok', 'gid')).rejects.toThrow(SyncError);
  });

  it('never overwrites a populated remote gist when readGist fails on corrupt content', async () => {
    const fetchMock = vi.fn(async (_url: RequestInfo | URL, _init?: RequestInit) => jsonResponse({
      files: { [GIST_FILE]: { truncated: false, content: 'not valid json' } },
    }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(syncStore('tok', 'gid', emptyStore())).rejects.toThrow(SyncError);
    // Only the initial GET was attempted; no PATCH or POST wipe occurred.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0]?.[1]?.method).toBeUndefined();
  });

  it('throws SyncError when writeGist receives 404 on PATCH or POST', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('Not Found', { status: 404 })));
    await expect(writeGist('tok', 'gid', emptyStore())).rejects.toThrow(SyncError);
    await expect(writeGist('tok', undefined, emptyStore())).rejects.toThrow(SyncError);
  });
});
