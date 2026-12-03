// Numbers for the Trends page. Pure functions over the data object (no DOM), so they can be unit tested.
import { liveEntries } from './data.js';
import { parse, shift } from './dates.js';

/** Every day from `from` to `to` (inclusive, 'YYYY-MM-DD'), oldest first. */
export function dayRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = shift(d, 1)) out.push(d);
  return out;
}

/** Earliest day with a logged entry, or null if nothing has been logged. */
export function firstDay(data) {
  let first = null;
  for (const e of liveEntries(data)) if (!first || e.date < first) first = e.date;
  return first;
}

/**
 * One row per day in [from, to]: { day, kcal, protein, hasProtein, count, logged }.
 * `logged` is false for days with nothing entered; those are left out of averages,
 * since an empty day usually means "forgot to log", not "ate nothing".
 * `hasProtein` is true when any entry recorded protein (even 0 g); only those days count toward protein averages.
 */
export function dailySeries(data, from, to) {
  const byDay = new Map();
  for (const e of liveEntries(data)) {
    if (e.date < from || e.date > to) continue;
    const d = byDay.get(e.date) || { kcal: 0, protein: 0, hasProtein: false, count: 0 };
    d.kcal += e.kcal || 0;
    d.protein += e.protein || 0;
    if (e.protein != null) d.hasProtein = true;
    d.count++;
    byDay.set(e.date, d);
  }
  return dayRange(from, to).map(day => {
    const d = byDay.get(day);
    return { day, kcal: d?.kcal || 0, protein: Math.round(d?.protein || 0), hasProtein: !!d?.hasProtein, count: d?.count || 0, logged: !!d };
  });
}

const mean = xs => (xs.length ? xs.reduce((t, x) => t + x, 0) / xs.length : null);

/** Trailing average over the last `window` days, counting only days that were logged. Null where there's no data. */
export function rollingAverage(series, window = 7) {
  return series.map((_, i) => {
    const vals = series.slice(Math.max(0, i - window + 1), i + 1).filter(s => s.logged).map(s => s.kcal);
    return vals.length ? mean(vals) : null;
  });
}

/** Consecutive logged days ending today (or yesterday, if today has nothing yet). */
export function streak(data, today) {
  const days = new Set(liveEntries(data).map(e => e.date));
  let d = days.has(today) ? today : shift(today, -1);
  let n = 0;
  while (days.has(d)) { n++; d = shift(d, -1); }
  return n;
}

/** Headline numbers for a series. `goal` 0 means no goal is set. */
export function summarize(series, goal = 0) {
  const logged = series.filter(s => s.logged);
  const withProtein = logged.filter(s => s.hasProtein);
  return {
    days: series.length,
    loggedDays: logged.length,
    avgKcal: mean(logged.map(s => s.kcal)),
    avgProtein: mean(withProtein.map(s => s.protein)),
    totalKcal: logged.reduce((t, s) => t + s.kcal, 0),
    onGoal: goal ? logged.filter(s => s.kcal <= goal).length : null,
    max: logged.reduce((m, s) => (!m || s.kcal > m.kcal ? s : m), null),
    min: logged.reduce((m, s) => (!m || s.kcal < m.kcal ? s : m), null),
  };
}

/** Average calories by weekday (Mon..Sun), over logged days only. */
export function weekdayAverages(series) {
  const buckets = Array.from({ length: 7 }, () => []);
  for (const s of series) if (s.logged) buckets[(parse(s.day).getDay() + 6) % 7].push(s.kcal);
  return buckets.map(b => ({ avg: mean(b), n: b.length }));
}

/** Foods that contributed the most calories in [from, to], largest first. Quick adds are grouped together. */
export function topFoods(data, from, to, limit = 8) {
  const map = new Map();
  for (const e of liveEntries(data)) {
    if (e.date < from || e.date > to) continue;
    const name = (e.name || '').trim();
    const key = name.toLowerCase();
    const f = map.get(key) || { name: name || 'Quick add', kcal: 0, count: 0 };
    f.kcal += e.kcal || 0;
    f.count++;
    map.set(key, f);
  }
  return [...map.values()].sort((a, b) => b.kcal - a.kcal || b.count - a.count).slice(0, limit);
}

/**
 * Groups a long series into 7-day buckets (the last bucket ends on the last day), so a year still reads
 * as a chart. Each bucket: { day (first day), to, kcal (avg per logged day), protein, hasProtein, logged, loggedDays }.
 */
export function weeklyBuckets(series) {
  const out = [];
  for (let end = series.length; end > 0; end -= 7) {
    const chunk = series.slice(Math.max(0, end - 7), end);
    const logged = chunk.filter(s => s.logged);
    const withProtein = logged.filter(s => s.hasProtein);
    out.unshift({
      day: chunk[0].day,
      to: chunk[chunk.length - 1].day,
      kcal: logged.length ? Math.round(mean(logged.map(s => s.kcal))) : 0,
      protein: withProtein.length ? Math.round(mean(withProtein.map(s => s.protein))) : 0,
      hasProtein: withProtein.length > 0,
      logged: logged.length > 0,
      loggedDays: logged.length,
    });
  }
  return out;
}
