import { describe, expect, it } from 'vitest';
import { dailySeries, dayRange, firstDay, rollingAverage, streak, summarize, topFoods, weekdayAverages, weeklyBuckets } from '../src/stats.js';

let n = 0;
const e = (date, kcal, over = {}) => ({ id: 'e' + n++, date, name: 'Apple', kcal, protein: null, created: n, updated: n, ...over });
const doc = entries => ({ entries: Object.fromEntries(entries.map(x => [x.id, x])), settings: { goal: 2000, updated: 0 } });

describe('dayRange', () => {
  it('includes both ends and crosses months', () => {
    expect(dayRange('2026-01-30', '2026-02-02')).toEqual(['2026-01-30', '2026-01-31', '2026-02-01', '2026-02-02']);
  });
});

describe('dailySeries', () => {
  it('totals each day, marks empty days, and ignores deleted entries and other dates', () => {
    const data = doc([
      e('2026-03-01', 500, { protein: 20 }), e('2026-03-01', 300, { protein: 10.4 }),
      e('2026-03-03', 900), e('2026-03-03', 100, { deleted: true }), e('2026-02-28', 999),
    ]);
    expect(dailySeries(data, '2026-03-01', '2026-03-03')).toEqual([
      { day: '2026-03-01', kcal: 800, protein: 30, hasProtein: true, count: 2, logged: true },
      { day: '2026-03-02', kcal: 0, protein: 0, hasProtein: false, count: 0, logged: false },
      { day: '2026-03-03', kcal: 900, protein: 0, hasProtein: false, count: 1, logged: true },
    ]);
    expect(firstDay(data)).toBe('2026-02-28');
  });
});

describe('summarize', () => {
  const data = doc([e('2026-03-01', 1800, { protein: 100 }), e('2026-03-02', 2400), e('2026-03-04', 1500, { protein: 80 })]);
  const series = dailySeries(data, '2026-03-01', '2026-03-04');
  it('averages over logged days only', () => {
    const s = summarize(series, 2000);
    expect(s.loggedDays).toBe(3);
    expect(s.days).toBe(4);
    expect(s.avgKcal).toBe(1900);
    expect(s.avgProtein).toBe(90);
    expect(s.onGoal).toBe(2);
    expect(s.max.day).toBe('2026-03-02');
    expect(s.min.day).toBe('2026-03-04');
  });
  it('handles no goal and no data', () => {
    expect(summarize(series).onGoal).toBeNull();
    const empty = summarize(dailySeries(doc([]), '2026-03-01', '2026-03-02'));
    expect(empty.avgKcal).toBeNull();
    expect(empty.max).toBeNull();
  });
  it('counts a recorded 0 g protein day in the protein average, but not days with protein unrecorded', () => {
    const d = doc([e('2026-03-01', 500, { protein: 0 }), e('2026-03-02', 500, { protein: 100 }), e('2026-03-03', 500)]);
    const s2 = dailySeries(d, '2026-03-01', '2026-03-03');
    expect(summarize(s2).avgProtein).toBe(50);
    expect(weeklyBuckets(s2)[0].protein).toBe(50);
  });
  it('rolling average skips empty days', () => {
    expect(rollingAverage(series, 2)).toEqual([1800, 2100, 2400, 1500]);
  });
});

describe('streak', () => {
  const data = doc([e('2026-03-01', 1), e('2026-03-02', 1), e('2026-03-03', 1)]);
  it('counts back from today, or from yesterday if today is still empty', () => {
    expect(streak(data, '2026-03-03')).toBe(3);
    expect(streak(data, '2026-03-04')).toBe(3);
    expect(streak(data, '2026-03-05')).toBe(0);
  });
});

describe('weekdayAverages', () => {
  it('buckets Monday first', () => {
    // 2026-03-02 is a Monday, 2026-03-08 a Sunday.
    const s = dailySeries(doc([e('2026-03-02', 1000), e('2026-03-09', 2000), e('2026-03-08', 500)]), '2026-03-02', '2026-03-09');
    const wd = weekdayAverages(s);
    expect(wd[0]).toEqual({ avg: 1500, n: 2 });
    expect(wd[6]).toEqual({ avg: 500, n: 1 });
    expect(wd[1]).toEqual({ avg: null, n: 0 });
  });
});

describe('weeklyBuckets', () => {
  it('ends the last bucket on the last day and averages logged days', () => {
    const s = dailySeries(doc([e('2026-03-01', 1000), e('2026-03-09', 2000), e('2026-03-10', 1000)]), '2026-03-01', '2026-03-10');
    const w = weeklyBuckets(s);
    expect(w.map(b => [b.day, b.to, b.kcal, b.loggedDays])).toEqual([
      ['2026-03-01', '2026-03-03', 1000, 1],
      ['2026-03-04', '2026-03-10', 1500, 2],
    ]);
  });
});

describe('topFoods', () => {
  it('ranks foods by calories, case-insensitive, with quick adds grouped', () => {
    const data = doc([
      e('2026-03-01', 300, { name: 'Pizza' }), e('2026-03-02', 300, { name: 'pizza' }),
      e('2026-03-01', 100, { name: '' }), e('2026-03-01', 400, { name: 'Burger' }), e('2026-01-01', 9999, { name: 'Old' }),
    ]);
    expect(topFoods(data, '2026-03-01', '2026-03-31')).toEqual([
      { name: 'Pizza', kcal: 600, count: 2 },
      { name: 'Burger', kcal: 400, count: 1 },
      { name: 'Quick add', kcal: 100, count: 1 },
    ]);
  });
});
