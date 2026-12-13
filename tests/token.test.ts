import { afterEach, describe, expect, it, vi } from 'vitest';
import { savedToken } from '../src/token';

function makeStorage(initial: Record<string, string> = {}) {
  const map = new Map<string, string>(Object.entries(initial));
  return {
    getItem: vi.fn((k: string) => (map.has(k) ? map.get(k)! : null)),
    setItem: vi.fn((k: string, v: string) => { map.set(k, v); }),
    removeItem: vi.fn((k: string) => { map.delete(k); }),
    clear: vi.fn(() => { map.clear(); }),
    key: vi.fn((i: number) => [...map.keys()][i] ?? null),
    get length() { return map.size; },
  };
}

function makeStudyIndexedDB(mode: 'ok' | 'empty' | 'blocked' | 'error' | 'no-store' | 'no-db' | 'databases-throws', gistToken?: unknown) {
  const close = vi.fn();
  const open = vi.fn(() => {
    const req: {
      result?: unknown;
      onsuccess: (() => void) | null;
      onerror: (() => void) | null;
      onblocked: (() => void) | null;
    } = { onsuccess: null, onerror: null, onblocked: null };

    queueMicrotask(() => {
      if (mode === 'blocked') {
        req.onblocked?.();
        return;
      }
      if (mode === 'error') {
        req.onerror?.();
        return;
      }
      req.result = {
        close,
        transaction: vi.fn(() => {
          if (mode === 'no-store') throw new Error('NotFoundError: kv store missing');
          return {
            objectStore: vi.fn(() => ({
              get: vi.fn(() => {
                const g: {
                  result?: unknown;
                  onsuccess: (() => void) | null;
                  onerror: (() => void) | null;
                } = { onsuccess: null, onerror: null };
                queueMicrotask(() => {
                  g.result = mode === 'ok' ? { gistToken } : {};
                  g.onsuccess?.();
                });
                return g;
              }),
            })),
          };
        }),
      };
      req.onsuccess?.();
    });
    return req;
  });

  const databases = vi.fn(async () => {
    if (mode === 'databases-throws') throw new Error('SecurityError');
    return mode === 'no-db' ? [{ name: 'other' }] : [{ name: 'study' }];
  });

  return { idb: { databases, open }, open, close };
}

describe('savedToken', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('follows priority order: focus timer > yogaJourney > study IndexedDB', async () => {
    const { idb, open } = makeStudyIndexedDB('ok', 'study-tok');
    vi.stubGlobal('indexedDB', idb);

    vi.stubGlobal('localStorage', makeStorage({
      'focus.sync.v1': JSON.stringify({ token: 'timer-tok' }),
      'yogaJourney.sync.v1': JSON.stringify({ token: 'yoga-tok' }),
    }));
    expect(await savedToken()).toBe('timer-tok');
    expect(open).not.toHaveBeenCalled();

    vi.stubGlobal('localStorage', makeStorage({
      'yogaJourney.sync.v1': JSON.stringify({ token: 'yoga-tok' }),
    }));
    expect(await savedToken()).toBe('yoga-tok');
    expect(open).not.toHaveBeenCalled();

    vi.stubGlobal('localStorage', makeStorage());
    expect(await savedToken()).toBe('study-tok');
    expect(open).toHaveBeenCalledWith('study');
  });

  it('handles missing, blocked, errored, or inaccessible IndexedDB cleanly', async () => {
    vi.stubGlobal('localStorage', makeStorage());

    vi.stubGlobal('indexedDB', undefined);
    expect(await savedToken()).toBeNull();

    const noDb = makeStudyIndexedDB('no-db');
    vi.stubGlobal('indexedDB', noDb.idb);
    expect(await savedToken()).toBeNull();
    expect(noDb.open).not.toHaveBeenCalled();

    const blocked = makeStudyIndexedDB('blocked');
    vi.stubGlobal('indexedDB', blocked.idb);
    expect(await savedToken()).toBeNull();

    const errored = makeStudyIndexedDB('error');
    vi.stubGlobal('indexedDB', errored.idb);
    expect(await savedToken()).toBeNull();

    const noStore = makeStudyIndexedDB('no-store');
    vi.stubGlobal('indexedDB', noStore.idb);
    expect(await savedToken()).toBeNull();
    expect(noStore.close).toHaveBeenCalledTimes(1);

    const throwsOnList = makeStudyIndexedDB('databases-throws');
    vi.stubGlobal('indexedDB', throwsOnList.idb);
    expect(await savedToken()).toBeNull();

    const emptySettings = makeStudyIndexedDB('empty');
    vi.stubGlobal('indexedDB', emptySettings.idb);
    expect(await savedToken()).toBeNull();
    expect(emptySettings.close).toHaveBeenCalledTimes(1);
  });

  it('recovers from corrupt JSON, non-object values, and throwing localStorage', async () => {
    vi.stubGlobal('indexedDB', undefined);

    vi.stubGlobal('localStorage', makeStorage({
      'focus.sync.v1': '{corrupt json',
      'yogaJourney.sync.v1': JSON.stringify({ token: 'yoga-fallback' }),
    }));
    expect(await savedToken()).toBe('yoga-fallback');

    vi.stubGlobal('localStorage', makeStorage({
      'focus.sync.v1': 'null',
      'yogaJourney.sync.v1': '123',
    }));
    expect(await savedToken()).toBeNull();

    vi.stubGlobal('localStorage', makeStorage({
      'focus.sync.v1': JSON.stringify({ token: '   ' }),
      'yogaJourney.sync.v1': JSON.stringify({ token: 42 }),
    }));
    expect(await savedToken()).toBeNull();

    vi.stubGlobal('localStorage', {
      getItem: vi.fn(() => { throw new Error('SecurityError'); }),
    });
    expect(await savedToken()).toBeNull();
  });
});
