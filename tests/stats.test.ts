import { describe, expect, it } from 'vitest';
import { countByWeek, mondayOf, nyDay, parseStats, readRatio, shortTrack } from '../src/stats';

describe('stats', () => {
  it('reads the done/target ratio from the Notion formulas', () => {
    expect(readRatio('●●○○○  2/5')).toEqual({ done: 2, target: 5 });
    expect(readRatio('▰▰▰▱  3/4')).toEqual({ done: 3, target: 4 });
    expect(readRatio('●●●●●●●  9/7')).toEqual({ done: 9, target: 7 });
    expect(readRatio('4 this week (set a target)')).toEqual({ done: 4, target: null });
    expect(readRatio('')).toEqual({ done: 0, target: null });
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
  it('rejects malformed numbers', () => {
    expect(parseStats('not json')).toBeNull();
    expect(parseStats('{"version":2}')).toBeNull();
    expect(parseStats('{"version":1,"updated":"x","habits":"nope"}')!.habits).toEqual([]);
  });
});
