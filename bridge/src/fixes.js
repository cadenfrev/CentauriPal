// "Fix it from your phone": after a failed print, suggest setting changes
// that usually help, apply the ones you pick, and slice again.
//
// The suggestions are well-known slicer fixes, not a diagnosis: the app says
// so, and every change can be seen and undone in the model's settings.

export const PROBLEMS = [
  { id: 'adhesion', label: "Didn't stick to the bed" },
  { id: 'warping', label: 'Corners lifted (warping)' },
  { id: 'spaghetti', label: 'Spaghetti, or the model fell over' },
  { id: 'stringing', label: 'Stringing or blobs' },
  { id: 'overhangs', label: 'Droopy overhangs' },
  { id: 'layershift', label: 'Layers shifted sideways' },
  { id: 'underextrusion', label: 'Gaps, or thin weak layers' },
  { id: 'elephant', label: 'First layer squished outward' },
  { id: 'jam', label: 'Filament ran out or jammed' },
];

const HOT = ['ABS', 'ASA', 'PC', 'PA-CF'];

// Suggestions for one problem. `current` is the model's settings, and
// `defaults` the printer profile's own values for the extra settings.
export function suggestFixes(problem, settings = {}, defaults = {}) {
  const adv = settings.advanced || {};
  const cur = (k, dflt) => {
    const v = adv[k] ?? defaults[k];
    const n = Number(v);
    return v == null || v === '' ? dflt : Number.isFinite(n) ? n : v;
  };
  const material = String(settings.material || 'PLA').toUpperCase();
  const out = [];
  const add = (id, title, why, patch = null) => out.push({ id, title, why, patch });
  const pct = (k, f, dflt, lo = 1) => Math.max(lo, Math.round(cur(k, dflt) * f));

  switch (problem) {
    case 'adhesion':
      add('brim', 'Add a 5 mm brim', 'A brim gives the first layer more to hold on to.', { advanced: { brim_type: 'outer_only', brim_width: Math.max(5, cur('brim_width', 0)) } });
      add('slowfirst', `Slower first layer (${pct('initial_layer_speed', 0.7, 50)} mm/s)`, 'A slower first layer presses into the plate better.', { advanced: { initial_layer_speed: pct('initial_layer_speed', 0.7, 50, 10) } });
      add('bedhot', `Bed 5 °C warmer (${cur('textured_plate_temp', 60) + 5} °C)`, 'A warmer bed helps the first layer stick.', { advanced: { textured_plate_temp: cur('textured_plate_temp', 60) + 5, textured_plate_temp_initial_layer: cur('textured_plate_temp_initial_layer', cur('textured_plate_temp', 60)) + 5 } });
      add('clean', 'Wash the plate', 'Fingerprints stop prints sticking. Wash it with dish soap and warm water, then dry it. No setting changes.');
      break;
    case 'warping':
      add('brim', 'Add an 8 mm brim', 'A wide brim holds the corners down while the part cools.', { advanced: { brim_type: 'outer_only', brim_width: Math.max(8, cur('brim_width', 0)) } });
      add('bedhot', `Bed 5 °C warmer (${cur('textured_plate_temp', 60) + 5} °C)`, 'Keeps the bottom layers warm so they shrink less.', { advanced: { textured_plate_temp: cur('textured_plate_temp', 60) + 5, textured_plate_temp_initial_layer: cur('textured_plate_temp_initial_layer', cur('textured_plate_temp', 60)) + 5 } });
      add('fan', `Less cooling (fan at most ${HOT.includes(material) ? 30 : Math.max(40, cur('fan_max_speed', 100) - 30)}%)`, 'Cooling too fast pulls corners up, above all with ABS and ASA.', { advanced: { fan_max_speed: HOT.includes(material) ? 30 : Math.max(40, cur('fan_max_speed', 100) - 30) } });
      add('draft', 'Keep drafts away', 'Close the printer\'s door or lid, and keep it away from fans and open windows. No setting changes.');
      break;
    case 'spaghetti':
      if (!settings.supports || settings.supports === 'none') add('supports', 'Turn on supports', 'Parts printed in mid-air fall and turn into spaghetti without supports.', { supports: 'bed' });
      add('brim', 'Add a 5 mm brim', 'Tall or thin models are less likely to get knocked over.', { advanced: { brim_type: 'outer_only', brim_width: Math.max(5, cur('brim_width', 0)) } });
      add('slower', `Slower outer walls (${pct('outer_wall_speed', 0.75, 200, 10)} mm/s)`, 'Slower printing shakes tall models less.', { advanced: { outer_wall_speed: pct('outer_wall_speed', 0.75, 200, 10), inner_wall_speed: pct('inner_wall_speed', 0.8, 300, 10) } });
      add('clean', 'Check the plate is clean', 'Most spaghetti starts with a print coming loose. No setting changes.');
      break;
    case 'stringing': {
      const r = Math.round((cur('filament_retraction_length', 0.8) + 0.4) * 10) / 10;
      add('retract', `More retraction (${r} mm)`, 'Pulls the filament back more before travel moves, so it oozes less.', { advanced: { filament_retraction_length: r } });
      add('cooler', `Nozzle 5 °C cooler (${cur('nozzle_temperature', 220) - 5} °C)`, 'Hotter filament runs and strings more.', { advanced: { nozzle_temperature: cur('nozzle_temperature', 220) - 5 } });
      add('dry', 'Dry the filament', 'Damp filament strings and pops. Dry it (about 50 °C for 6 hours for PLA) before the next print. No setting changes.');
      break;
    }
    case 'overhangs':
      if (!settings.supports || settings.supports === 'none') add('supports', 'Turn on supports', 'Overhangs steeper than about 45° need something underneath.', { supports: 'bed' });
      add('fan', 'Full cooling (fan at 100%)', 'Cooling sets overhangs before they droop.', { advanced: { fan_max_speed: HOT.includes(material) ? Math.max(cur('fan_max_speed', 30), 50) : 100 } });
      add('slower', `Slower outer walls (${pct('outer_wall_speed', 0.7, 200, 10)} mm/s)`, 'Gives each layer time to cool.', { advanced: { outer_wall_speed: pct('outer_wall_speed', 0.7, 200, 10) } });
      break;
    case 'layershift':
      add('slower', 'Print 20% slower', 'Layer shifts happen when the head moves too fast or hits a curled-up part.', { advanced: { outer_wall_speed: pct('outer_wall_speed', 0.8, 200, 10), inner_wall_speed: pct('inner_wall_speed', 0.8, 300, 10), sparse_infill_speed: pct('sparse_infill_speed', 0.8, 270, 10), travel_speed: pct('travel_speed', 0.8, 500, 50) } });
      add('belts', 'Check the belts and that nothing blocks the head', 'Loose belts or a cable catching cause shifts. No setting changes.');
      break;
    case 'underextrusion':
      add('hotter', `Nozzle 5 °C hotter (${cur('nozzle_temperature', 220) + 5} °C)`, 'Melts filament faster, so it keeps up.', { advanced: { nozzle_temperature: cur('nozzle_temperature', 220) + 5 } });
      add('slower', `Slower infill (${pct('sparse_infill_speed', 0.75, 270, 10)} mm/s)`, 'Fast infill can ask for more plastic than the nozzle can melt.', { advanced: { sparse_infill_speed: pct('sparse_infill_speed', 0.75, 270, 10), inner_wall_speed: pct('inner_wall_speed', 0.85, 300, 10) } });
      add('nozzle', 'Check for a partial clog', 'If it keeps happening, clean or swap the nozzle. No setting changes.');
      break;
    case 'elephant':
      add('efc', 'Elephant foot fix (0.15 mm)', 'Shrinks the first layer a little so it doesn\'t bulge.', { advanced: { elefant_foot_compensation: Math.max(0.15, cur('elefant_foot_compensation', 0)) } });
      add('bedcool', `Bed 5 °C cooler (${Math.max(0, cur('textured_plate_temp', 60) - 5)} °C)`, 'A very hot bed keeps the bottom layers soft.', { advanced: { textured_plate_temp: Math.max(0, cur('textured_plate_temp', 60) - 5) } });
      break;
    case 'jam':
      add('spool', 'Check the spool', 'Make sure the filament isn\'t tangled or out, and set its weight in Filament so Spoolink warns you next time. No setting changes.');
      add('path', 'Check the filament path', 'Look for a kinked or worn PTFE tube and a dusty feeder. No setting changes.');
      add('dry', 'Dry the filament', 'Damp, brittle filament snaps in the tube. No setting changes.');
      break;
    default:
      break;
  }
  return out;
}

// A guess at the problem from an alert, so the app can open on it.
export function problemFromAlert(e) {
  if (!e) return null;
  if (e.kind === 'failure' || e.kind === 'paused') return 'spaghetti';
  const text = `${e.title || ''} ${e.message || ''}`.toLowerCase();
  if (/run ?out|filament|feed|extruder|tangle|ams|ptfe|jam|clog/.test(text)) return 'jam';
  if (/layer shift|step loss|motor|collision|homing/.test(text)) return 'layershift';
  if (/spaghetti|detach|loose|wrapped|clump|blob/.test(text)) return 'spaghetti';
  if (/adhes|first layer|plate/.test(text)) return 'adhesion';
  return null;
}

// Several fixes' patches merged into one settings patch.
export function mergePatches(fixes) {
  const out = {};
  for (const f of fixes) {
    if (!f?.patch) continue;
    const { advanced, ...rest } = f.patch;
    Object.assign(out, rest);
    if (advanced) out.advanced = { ...(out.advanced || {}), ...advanced };
  }
  return out;
}
