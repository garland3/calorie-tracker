// The Trends page: calorie metrics and charts over time. Charts are plain SVG, drawn at the
// container's real pixel width so text never scales, and redrawn on resize.
import { parse, shift, ymd } from './dates.js';
import { dailySeries, firstDay, rollingAverage, streak, summarize, topFoods, weekdayAverages, weeklyBuckets } from './stats.js';

const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const num = x => (x == null ? '–' : Math.round(x).toLocaleString());
const fmtDay = (d, opts = { weekday: 'short', month: 'short', day: 'numeric' }) => parse(d).toLocaleDateString(undefined, opts);

export const RANGES = [
  { id: '7', label: '7D', days: 7 },
  { id: '30', label: '30D', days: 30 },
  { id: '90', label: '90D', days: 90 },
  { id: '365', label: '1Y', days: 365 },
  { id: 'all', label: 'All', days: null },
];
const RANGE_KEY = 'cal.trendsRange.v1';
const WEEKLY_OVER = 120; // longer ranges are shown as weekly averages

let range = (() => { try { return localStorage.getItem(RANGE_KEY) || '30'; } catch { return '30'; } })();
if (!RANGES.some(r => r.id === range)) range = '30';

let getData = () => null;
let onOpenDay = () => {};

// ---------- SVG bar chart ----------
function niceStep(raw) {
  const pow = 10 ** Math.floor(Math.log10(raw));
  return [1, 2, 2.5, 5, 10].map(m => m * pow).find(s => s >= raw) || 10 * pow;
}

// A bar with 4px rounded top corners, anchored flat on the baseline.
function barPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}

/**
 * Draws a bar chart into `el`.
 * points: [{ value, label (x-axis), tip (tooltip html), over?, key? }]
 * opts: { goal, line: number|null per point, labelEvery, height }
 */
function barChart(el, points, { goal = 0, line = null, height = 180, xLabels = null, onPick = null } = {}) {
  const W = Math.max(240, el.clientWidth || 320);
  const H = height;
  const padL = 40, padR = 6, padT = 10, padB = 22;
  const innerW = W - padL - padR;
  const innerH = H - padT - padB;
  const n = points.length;
  const vals = points.map(p => p.value || 0);
  const lineVals = line ? line.filter(v => v != null) : [];
  const max = Math.max(1, goal, ...vals, ...lineVals);
  const step = niceStep(max / 4);
  const top = Math.ceil(max / step) * step;
  const y = v => padT + innerH - (v / top) * innerH;
  const slot = innerW / n;
  const gap = slot >= 8 ? 2 : slot >= 3 ? 1 : 0;
  const bw = Math.max(0.5, slot - gap);
  const cx = i => padL + i * slot + slot / 2;

  let svg = `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-hidden="true">`;
  // Recessive grid + y labels.
  for (let v = 0; v <= top + 1e-9; v += step) {
    svg += `<line class="grid${v === 0 ? ' base' : ''}" x1="${padL}" x2="${W - padR}" y1="${y(v)}" y2="${y(v)}"/>` +
      `<text class="ylab" x="${padL - 6}" y="${y(v) + 4}" text-anchor="end">${v >= 10000 ? Math.round(v / 1000) + 'k' : v.toLocaleString()}</text>`;
  }
  // Bars.
  points.forEach((p, i) => {
    if (!p.value) return;
    const h = Math.max(1, innerH * (p.value / top));
    svg += `<path class="bar${p.over ? ' over' : ''}" data-i="${i}" d="${barPath(padL + i * slot + gap / 2, padT + innerH - h, bw, h)}"/>`;
  });
  // Goal line.
  if (goal) svg += `<line class="goal" x1="${padL}" x2="${W - padR}" y1="${y(goal)}" y2="${y(goal)}"/>`;
  // Trend line (gaps where there's no data).
  if (line) {
    let d = '';
    let pen = false;
    line.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${cx(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    if (d) svg += `<path class="trend" d="${d}"/>`;
  }
  // X labels.
  const idx = xLabels || [0, n - 1];
  for (const i of [...new Set(idx)]) {
    const anchor = n > 1 && i === 0 ? 'start' : n > 1 && i === n - 1 ? 'end' : 'middle';
    const x = anchor === 'start' ? padL + i * slot : anchor === 'end' ? padL + (i + 1) * slot : cx(i);
    svg += `<text class="xlab" x="${x}" y="${H - 6}" text-anchor="${anchor}">${esc(points[i].label)}</text>`;
  }
  svg += `<line class="cursor" x1="0" x2="0" y1="${padT}" y2="${padT + innerH}" visibility="hidden"/>`;
  svg += '</svg><div class="tip" hidden></div>';
  el.innerHTML = svg;

  // Hover / touch: the whole column is the hit target, not just the bar.
  const svgEl = el.firstElementChild;
  const tip = el.querySelector('.tip');
  const cursor = svgEl.querySelector('.cursor');
  let active = -1;
  const show = ev => {
    const rect = svgEl.getBoundingClientRect();
    const px = ((ev.clientX - rect.left) / rect.width) * W;
    const i = Math.floor((px - padL) / slot);
    if (i < 0 || i >= n) { hide(); return; }
    if (i !== active) {
      svgEl.querySelector('.bar.active')?.classList.remove('active');
      svgEl.querySelector(`.bar[data-i="${i}"]`)?.classList.add('active');
      cursor.setAttribute('x1', cx(i));
      cursor.setAttribute('x2', cx(i));
      cursor.setAttribute('visibility', 'visible');
      tip.innerHTML = points[i].tip;
      tip.hidden = false;
      active = i;
    }
    const left = (cx(i) / W) * rect.width;
    const tw = tip.offsetWidth;
    tip.style.left = Math.max(0, Math.min(rect.width - tw, left - tw / 2)) + 'px';
  };
  const hide = () => {
    active = -1;
    tip.hidden = true;
    cursor.setAttribute('visibility', 'hidden');
    svgEl.querySelector('.bar.active')?.classList.remove('active');
  };
  // With a mouse, leaving the chart hides the popup after a short delay, so you can move onto it and click the date.
  let hideTimer = null;
  const keep = () => clearTimeout(hideTimer);
  const hideSoon = ev => { if (ev.pointerType === 'mouse') { keep(); hideTimer = setTimeout(hide, 300); } };
  svgEl.addEventListener('pointermove', ev => { keep(); show(ev); });
  svgEl.addEventListener('pointerdown', ev => { keep(); show(ev); });
  svgEl.addEventListener('pointerleave', hideSoon);
  tip.addEventListener('pointerenter', keep);
  tip.addEventListener('pointerleave', hideSoon);
  if (onPick) {
    svgEl.addEventListener('dblclick', () => { if (active >= 0) onPick(active); });
    tip.addEventListener('click', () => { if (active >= 0) onPick(active); });
  }
}

// Spread ~5 x labels evenly across n points.
const spread = (n, count = 5) =>
  n <= count ? Array.from({ length: n }, (_, i) => i) : Array.from({ length: count }, (_, k) => Math.round((k * (n - 1)) / (count - 1)));

// ---------- page ----------
function tile(label, value, sub = '') {
  return `<div class="tile"><div class="tl">${label}</div><div class="tv">${value}</div>${sub ? `<div class="ts">${sub}</div>` : ''}</div>`;
}

export function renderTrends() {
  if ($('trends').hidden) return;
  const data = getData();
  const today = ymd(new Date());
  const goal = Number(data.settings.goal) || 0;
  const r = RANGES.find(x => x.id === range);
  const first = firstDay(data);

  for (const b of $('rangeBar').children) b.setAttribute('aria-pressed', String(b.dataset.range === range));

  if (!first) {
    $('trendsBody').innerHTML = '<p class="empty">Log some food and your trends will show up here.</p>';
    return;
  }

  const from = r.days ? shift(today, -(r.days - 1)) : first < today ? first : today;
  const series = dailySeries(data, from, today);
  const s = summarize(series, goal);
  const n = series.length;

  // Compare with the same length of time just before, for fixed ranges.
  let delta = '';
  if (r.days && s.avgKcal != null) {
    const prev = summarize(dailySeries(data, shift(from, -n), shift(from, -1)));
    if (prev.avgKcal != null) {
      const d = Math.round(s.avgKcal - prev.avgKcal);
      delta = `${d > 0 ? '▲' : d < 0 ? '▼' : ''} ${num(Math.abs(d))} vs previous ${n}d`;
    }
  }

  const tiles = [
    tile('Avg per day', s.avgKcal == null ? '–' : `${num(s.avgKcal)}<small> kcal</small>`, delta || (goal ? `goal ${num(goal)}` : '')),
    tile('Days logged', `${s.loggedDays}<small> / ${n}</small>`, `streak ${streak(data, today)} day${streak(data, today) === 1 ? '' : 's'}`),
    goal ? tile('At or under goal', `${s.onGoal}<small> day${s.onGoal === 1 ? '' : 's'}</small>`,
      s.loggedDays ? `${Math.round((s.onGoal / s.loggedDays) * 100)}% of logged days` : '') : '',
    s.avgProtein != null ? tile('Avg protein', `${num(s.avgProtein)}<small> g</small>`, 'on days with protein logged') : '',
    s.max ? tile('Highest day', `${num(s.max.kcal)}`, fmtDay(s.max.day)) : '',
    s.min ? tile('Lowest day', `${num(s.min.kcal)}`, fmtDay(s.min.day)) : '',
  ].join('');

  const weekly = n > WEEKLY_OVER;
  const pts = weekly ? weeklyBuckets(series) : series;
  const anyProtein = series.some(x => x.hasProtein);
  const wd = weekdayAverages(series);
  const foods = topFoods(data, from, today);
  const foodMax = Math.max(1, ...foods.map(f => f.kcal));

  $('trendsBody').innerHTML =
    `<div class="tiles">${tiles}</div>` +
    `<section><h2>${weekly ? 'Calories · weekly average' : 'Daily calories'}</h2>` +
    '<div class="legend">' +
      `<span><i class="sw bar"></i>${weekly ? 'Avg kcal per logged day' : 'kcal'}</span>` +
      (weekly ? '' : '<span><i class="sw trend"></i>7-day average</span>') +
      (goal ? '<span><i class="sw goal"></i>Goal</span>' : '') +
      (goal ? '<span><i class="sw over"></i>Over goal</span>' : '') +
    '</div><div class="chart" id="chartKcal"></div>' +
    (weekly ? '' : '<p class="hint">Tap a bar for details, then tap the date to open that day.</p>') + '</section>' +
    (anyProtein ? `<section><h2>${weekly ? 'Protein · weekly average' : 'Daily protein'}</h2><div class="chart" id="chartProt"></div></section>` : '') +
    (s.loggedDays >= 7 ? '<section><h2>Average by weekday</h2><div class="chart" id="chartWd"></div></section>' : '') +
    (foods.length ? '<section><h2>Top foods by calories</h2><table class="foods"><tbody>' +
      foods.map(f => `<tr><td class="fn">${esc(f.name)}<span class="fc">×${f.count}</span>` +
        `<div class="fbar"><div style="width:${(f.kcal / foodMax) * 100}%"></div></div></td>` +
        `<td class="fk">${num(f.kcal)}</td><td class="fp">${s.totalKcal ? Math.round((f.kcal / s.totalKcal) * 100) : 0}%</td></tr>`).join('') +
      '</tbody></table></section>' : '') +
    '<section><details class="table"><summary>Show daily numbers</summary><table><thead><tr><th>Day</th><th>kcal</th><th>Protein</th><th>Items</th></tr></thead><tbody>' +
      series.filter(x => x.logged).reverse().map(x =>
        `<tr data-day="${x.day}"><td><button type="button" class="daylink">${fmtDay(x.day)}</button></td><td>${num(x.kcal)}</td><td>${x.hasProtein ? x.protein + ' g' : '–'}</td><td>${x.count}</td></tr>`).join('') +
    '</tbody></table></details></section>';

  const xl = i => (weekly || n > 14 ? fmtDay(pts[i].day, { month: 'short', day: 'numeric' }) : fmtDay(pts[i].day, { weekday: 'narrow' }));
  const labelIdx = n <= 14 ? null : spread(pts.length);
  // Start 6 days early so each day's 7-day average includes the days just before the range.
  const avg = weekly ? null : rollingAverage(dailySeries(data, shift(from, -6), today), 7).slice(6);
  const dayTip = (p, i, extra) => weekly
    ? `<b>${fmtDay(p.day, { month: 'short', day: 'numeric' })} – ${fmtDay(p.to, { month: 'short', day: 'numeric' })}</b>` +
      (p.logged ? `<br>${extra(p)} avg/day · ${p.loggedDays} day${p.loggedDays === 1 ? '' : 's'} logged` : '<br>Nothing logged')
    : `<b><u>${fmtDay(p.day)}</u></b>` + (p.logged ? `<br>${extra(p)}` : '<br>Nothing logged') +
      (avg && avg[i] != null ? `<br><span class="m">7-day avg ${num(avg[i])} kcal</span>` : '');
  const open = i => { if (!weekly) onOpenDay(pts[i].day); };

  barChart($('chartKcal'), pts.map((p, i) => ({
    value: p.kcal,
    label: xl(i),
    over: goal && p.kcal > goal,
    tip: dayTip(p, i, x => `${num(x.kcal)} kcal` + (goal ? ` <span class="m">(${x.kcal > goal ? '+' : ''}${num(x.kcal - goal)})</span>` : '')),
  })), { goal, line: avg, xLabels: labelIdx || pts.map((_, i) => i), onPick: open });

  if (anyProtein) {
    barChart($('chartProt'), pts.map((p, i) => ({
      value: p.protein,
      label: xl(i),
      tip: dayTip(p, i, x => (x.hasProtein ? `${num(x.protein)} g protein` : 'No protein logged')),
    })), { height: 140, xLabels: labelIdx || pts.map((_, i) => i), onPick: open });
  }

  if ($('chartWd')) {
    const names = Array.from({ length: 7 }, (_, i) => new Date(2024, 0, 1 + i)); // Mon Jan 1 2024 .. Sun
    barChart($('chartWd'), wd.map((w, i) => ({
      value: w.avg ? Math.round(w.avg) : 0,
      label: names[i].toLocaleDateString(undefined, { weekday: 'short' }),
      over: goal && w.avg > goal,
      tip: `<b>${names[i].toLocaleDateString(undefined, { weekday: 'long' })}</b><br>` +
        (w.n ? `${num(w.avg)} kcal avg · ${w.n} day${w.n === 1 ? '' : 's'}` : 'No data'),
    })), { goal, height: 140, xLabels: wd.map((_, i) => i) });
  }
}

export function showTrends(show) {
  $('trends').hidden = !show;
  $('top').hidden = show;
  $('main').hidden = show;
  if (show) { $('trends').scrollTop = 0; renderTrends(); }
}

export function initTrends({ data, openDay }) {
  getData = data;
  onOpenDay = openDay;
  $('rangeBar').innerHTML = RANGES.map(x => `<button type="button" data-range="${x.id}">${x.label}</button>`).join('');
  $('rangeBar').onclick = ev => {
    const b = ev.target.closest('[data-range]');
    if (!b) return;
    range = b.dataset.range;
    try { localStorage.setItem(RANGE_KEY, range); } catch { /* storage unavailable */ }
    renderTrends();
  };
  $('trendsBody').addEventListener('click', ev => {
    const row = ev.target.closest('tr[data-day]');
    if (row) onOpenDay(row.dataset.day);
  });
  let t = null;
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(renderTrends, 150); });
}
