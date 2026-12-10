import { describe, expect, it } from 'vitest';
import { emptyStore, merge, parse } from '../src/store';

const s = (id: string, pageId: string | null = null) => ({ id, block: 'Study', start: '2026-12-09T20:00:00.000Z', end: '2026-12-09T20:25:00.000Z', minutes: 25, pageId });

describe('focus store', () => {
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
  it('drops malformed entries', () => {
    expect(Object.keys(parse('{"sessions":{"a":{"id":"a"}}}')!.sessions)).toEqual([]);
    expect(parse('not json')).toBeNull();
  });
});
