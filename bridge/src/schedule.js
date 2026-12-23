// Project scheduling: how long each part of a project takes to print, and a
// suggested timetable across the printers that finishes it as soon as
// possible, or spread out to a chosen number of days. Prints may run
// overnight, but each one starts only inside the hours someone is around to
// clear the plate.
import { sameMachine } from './threemfRead.js';

const DENSITY = { PLA: 1.24, 'PLA+': 1.24, 'PLA Silk': 1.24, 'PLA-CF': 1.3, PETG: 1.27, 'PETG-CF': 1.3, ABS: 1.04, ASA: 1.07, TPU: 1.21, 'PA-CF': 1.2, PC: 1.2 };

// Volume of a closed mesh in mm³ (flat triangle list, 9 numbers each).
export function meshVolume(tris) {
  let v = 0;
  for (let i = 0; i + 8 < tris.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = tris.subarray ? tris.subarray(i, i + 9) : tris.slice(i, i + 9);
    v += ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx);
  }
  return Math.abs(v) / 6;
}

// Rough time and filament for a model nobody has sliced yet: walls plus
// infill make up about 30-60% of the solid volume, and a typical printer lays
// down around 12 g an hour at 0.2 mm. Good enough to plan with; a slice
// replaces it with the real number.
export function roughEstimate(volumeMm3, settings = {}) {
  const scale = (settings.scalePct ?? 100) / 100;
  const cm3 = (volumeMm3 * scale ** 3) / 1000;
  const fill = 0.28 + 0.6 * ((settings.infillPct ?? 15) / 100);
  const grams = cm3 * fill * (DENSITY[settings.material] ?? 1.24);
  const layerFactor = 0.2 / Math.max(0.08, settings.layerHeight ?? 0.2);
  const support = settings.supports && settings.supports !== 'none' ? 1.2 : 1;
  const seconds = Math.max(600, (grams / 12) * 3600 * layerFactor * support + 300);
  return { seconds: Math.round(seconds), grams: Math.round(grams * 10) / 10 };
}

// One entry per model: its best time per printer, and where that came from.
//   jobs: the slicer's jobs, newest first.
//   volumeOf(model): mm³ or null.
export function projectParts(project, jobs, printers, volumeOf) {
  return (project.models || []).map((m) => {
    const done = jobs.filter((j) => j.modelId === m.id && j.state === 'done' && j.summary?.seconds);
    const presliced = done.find((j) => j.presliced);
    const per = {};
    for (const p of printers) {
      if (presliced) {
        // A plate sliced elsewhere only suits that kind of printer.
        if (p.brand === presliced.brand && sameMachine(p, presliced.printerModel)) per[p.id] = { seconds: presliced.summary.seconds, grams: presliced.summary.grams ?? null, sliceId: presliced.id, source: 'file' };
        continue;
      }
      const own = done.find((j) => j.printerId === p.id);
      if (own) { per[p.id] = { seconds: own.summary.seconds, grams: own.summary.grams ?? null, sliceId: own.id, source: 'slice' }; continue; }
      const other = done.find((j) => j.brand === p.brand) || done[0];
      if (other) { per[p.id] = { seconds: other.summary.seconds, grams: other.summary.grams ?? null, sliceId: null, source: 'similar' }; continue; }
    }
    let rough = null;
    if (!presliced && printers.some((p) => !per[p.id])) {
      const vol = volumeOf(m);
      if (vol) rough = roughEstimate(vol, m.settings);
    }
    for (const p of printers) if (!per[p.id] && rough) per[p.id] = { ...rough, sliceId: null, source: 'estimate' };
    const known = Object.values(per);
    const best = known.sort((a, b) => rank(a.source) - rank(b.source))[0] || null;
    return {
      modelId: m.id,
      name: m.name.replace(/\.(gcode\.)?(stl|3mf)$/i, ''),
      copies: m.settings?.copies ?? 1,
      presliced: !!presliced,
      seconds: best?.seconds ?? null,
      grams: best?.grams ?? null,
      source: best?.source ?? null,
      printers: per,
    };
  });
}
const rank = (s) => ({ file: 0, slice: 1, similar: 2, estimate: 3 }[s] ?? 9);

const DAY = 86_400_000;
const pad = (n) => String(n).padStart(2, '0');
export const localDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };

// The first moment at or after t inside the daily window [startHour, endHour).
function nextAwake(t, startHour, endHour) {
  const d = new Date(t);
  const h = d.getHours() + d.getMinutes() / 60;
  if (h >= startHour && h < endHour) return t;
  const s = new Date(d);
  s.setHours(Math.floor(startHour), Math.round((startHour % 1) * 60), 0, 0);
  if (h >= endHour) s.setDate(s.getDate() + 1);
  return s.getTime();
}
function nextDayStart(t, startHour) {
  const s = new Date(t);
  s.setDate(s.getDate() + 1);
  s.setHours(Math.floor(startHour), Math.round((startHour % 1) * 60), 0, 0);
  return s.getTime();
}
const roundUp = (t, min) => Math.ceil(t / (min * 60_000)) * min * 60_000;

// Suggests when and where each copy prints.
//   parts: from projectParts, each with `copies` and `printers`.
//   printers: [{ id, name, busyUntil? }] the ones to use.
//   pace: { days } spreads it out over that many days; leave days out for
//   as soon as possible.
//   startHour/endHour: when prints may start (24 h clock, local time).
//   gapMin: time to clear the plate between prints.
export function suggestSchedule({ parts, printers, now = Date.now(), pace = {}, startHour = 8, endHour = 22, gapMin = 15 }) {
  if (!(endHour > startHour)) throw Object.assign(new Error('Pick a start hour before the end hour'), { status: 400 });
  const units = [];
  const skipped = [];
  for (const part of parts) {
    const copies = Math.max(0, Math.min(99, Math.round(part.copies ?? 1)));
    const usable = printers.filter((p) => part.printers?.[p.id]?.seconds);
    if (!copies) continue;
    if (!usable.length) { skipped.push({ modelId: part.modelId, name: part.name, reason: part.presliced ? 'This file was sliced for a different printer.' : 'No print time yet. Slice it once to get one.' }); continue; }
    for (let c = 1; c <= copies; c++) units.push({ part, copy: c, copies, usable });
  }
  // Longest first, then fewest printers that fit: packs the timetable tightest.
  units.sort((a, b) => (b.part.seconds ?? 0) - (a.part.seconds ?? 0) || a.usable.length - b.usable.length);

  const free = Object.fromEntries(printers.map((p) => [p.id, roundUp(Math.max(now, p.busyUntil || 0) + (p.busyUntil > now ? gapMin * 60_000 : 0), 5)]));
  const startsPerDay = {};
  const nPrinters = Math.max(1, new Set(units.flatMap((u) => u.usable.map((p) => p.id))).size);
  const days = pace.days ? Math.max(1, Math.min(365, Math.round(pace.days))) : null;
  // Spread out: at most this many prints start on one printer each day.
  const cap = days ? Math.max(1, Math.ceil(units.length / (days * nPrinters))) : Infinity;

  const items = [];
  for (const u of units) {
    let best = null;
    for (const p of u.usable) {
      const est = u.part.printers[p.id];
      let start = nextAwake(free[p.id], startHour, endHour);
      for (let guard = 0; guard < 400 && (startsPerDay[`${p.id}|${localDay(start)}`] || 0) >= cap; guard++) start = nextDayStart(start, startHour);
      const end = start + est.seconds * 1000;
      if (!best || end < best.end) best = { p, est, start, end };
    }
    const { p, est, start, end } = best;
    free[p.id] = end + gapMin * 60_000;
    const key = `${p.id}|${localDay(start)}`;
    startsPerDay[key] = (startsPerDay[key] || 0) + 1;
    items.push({
      modelId: u.part.modelId,
      name: u.copies > 1 ? `${u.part.name} (${u.copy} of ${u.copies})` : u.part.name,
      printerId: p.id, printerName: p.name,
      start: new Date(start).toISOString(), end: new Date(end).toISOString(),
      seconds: est.seconds, grams: est.grams ?? null, sliceId: est.sliceId ?? null, source: est.source,
    });
  }
  items.sort((a, b) => a.start.localeCompare(b.start) || a.printerName.localeCompare(b.printerName));
  const finish = items.length ? items.reduce((m, it) => (it.end > m ? it.end : m), items[0].end) : null;
  const deadline = days ? new Date(nextDayStart(now + (days - 1) * DAY, 0)).toISOString() : null;
  return {
    items,
    skipped,
    finish,
    deadline,
    fits: !deadline || !finish || finish <= deadline,
    printSeconds: items.reduce((s, it) => s + it.seconds, 0),
    estimated: items.some((it) => it.source === 'estimate' || it.source === 'similar'),
  };
}
