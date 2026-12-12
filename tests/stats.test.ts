import { describe, expect, it } from 'vitest';
import { countByDay, countByWeek, mondayOf, nyDay, parseStats, readRatio, rosterCounts, shortTrack, slain } from '../src/stats';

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
      ['Main House Bedroom 1', 'private queen', '$1,600', 'Nathaniel Daly', '✅ $300', '$1,300'],
      ['Sunroom', 'twin', '$1,000', 'open', '', ''],
      ['Sunroom', 'twin', '$1,000', 'Tori Sparks', '✅ $300', '$700']];
    const recon = [['Who', 'Deposit', 'Intake form', 'Bed', 'What is needed'],
      ['Nathaniel Daly', '✅ in', '✅ Sep 19', 'x', 'y'],
      ['Danny Vega', '❌ not in', '✅ Sep 30', '', ''],
      ['Liv', '✅ in by Dec 12', '✅ in', '', '']];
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
});
