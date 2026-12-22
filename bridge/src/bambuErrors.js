// Plain-language text for Bambu printer errors, the same messages Bambu
// Studio and the printer screen show. The list is bundled (data/), so it
// works without internet.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

let db = null;
function load() {
  if (db) return db;
  try {
    const file = fileURLToPath(new URL('./data/bambu-errors.json.gz', import.meta.url));
    db = JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString('utf8'));
  } catch {
    db = { error: {}, hms: {}, wiki: {} };
  }
  return db;
}

// "Bambu Lab A1 mini" -> "A1MINI", the model names the list uses.
export function bambuModelKey(model) {
  const m = String(model || '').toUpperCase().replace(/BAMBU\s*LAB/g, '').replace(/[^A-Z0-9]/g, '');
  for (const k of ['A1MINI', 'H2DPRO', 'H2D', 'H2S', 'H2C', 'P2S', 'P1S', 'P1P', 'X1E', 'X1C', 'X2D', 'A1']) if (m.includes(k)) return k;
  return m;
}

function pick(entries, model) {
  if (!entries) return null;
  const key = bambuModelKey(model);
  return (entries.find(([, ms]) => ms.includes(key)) || entries.find(([, ms]) => !ms.length) || entries[0])[0];
}

const hex8 = (n) => (Number(n) >>> 0).toString(16).toUpperCase().padStart(8, '0');

// print_error (a number) -> { code: "1200_8006", text }
export function printErrorInfo(code, model) {
  if (!code) return null;
  const h = hex8(code);
  return { code: `${h.slice(0, 4)}_${h.slice(4)}`, text: pick(load().error[h], model) };
}

// HMS code "AAAA_AAAA_CCCC_CCCC" -> { code, text, url }
export function hmsInfo(code, model) {
  const h = String(code).replace(/_/g, '').toUpperCase();
  const path = pick(load().wiki[h], model);
  return { code, text: pick(load().hms[h], model), url: path ? `https://wiki.bambulab.com${path}` : null };
}

// Why the printer paused, from its stage number (stg_cur).
const STAGE = {
  6: 'Paused: the filament ran out.',
  16: 'Paused from the printer or the app.',
  17: 'Paused: the front cover fell off.',
  20: 'Paused: the nozzle temperature is not right.',
  21: 'Paused: the heatbed temperature is not right.',
  23: 'Paused: a motor skipped steps.',
  26: 'Paused: the AMS lost its connection.',
  27: 'Paused: the hotend fan is too slow.',
  28: 'Paused: chamber temperature problem.',
  30: 'Paused by the G-code (a planned pause in the file).',
  32: 'Paused: filament may be covering the nozzle.',
  33: 'Paused: the filament cutter had a problem.',
  34: 'Paused: the first layer check found a problem.',
  35: 'Paused: the nozzle may be clogged.',
};
export function stageText(stage) { return STAGE[Number(stage)] || null; }
