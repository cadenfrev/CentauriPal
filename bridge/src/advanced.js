// The extra OrcaSlicer settings the app can change, beyond the basics on
// the model screen. Each one is checked here before it reaches OrcaSlicer,
// so the app can only send known keys with sensible values.
//
// target: which profile the key lives in. Filament keys hold arrays of
// strings in OrcaSlicer's files ("220" for one extruder).

const enumOf = (pairs) => pairs.map(([value, label]) => ({ value, label }));

export const ADVANCED = [
  // Strength
  { key: 'wall_loops', group: 'Strength', label: 'Walls', type: 'int', min: 1, max: 20, unit: '', target: 'process' },
  { key: 'top_shell_layers', group: 'Strength', label: 'Top layers', type: 'int', min: 0, max: 50, target: 'process' },
  { key: 'bottom_shell_layers', group: 'Strength', label: 'Bottom layers', type: 'int', min: 0, max: 50, target: 'process' },
  {
    key: 'sparse_infill_pattern', group: 'Strength', label: 'Infill pattern', type: 'enum', target: 'process',
    options: enumOf([['grid', 'Grid'], ['gyroid', 'Gyroid'], ['cubic', 'Cubic'], ['zig-zag', 'Rectilinear'], ['alignedrectilinear', 'Aligned rectilinear'], ['triangles', 'Triangles'], ['honeycomb', 'Honeycomb'], ['3dhoneycomb', '3D honeycomb'], ['adaptivecubic', 'Adaptive cubic'], ['lightning', 'Lightning'], ['crosshatch', 'Cross hatch'], ['line', 'Line'], ['concentric', 'Concentric']]),
  },
  {
    key: 'top_surface_pattern', group: 'Strength', label: 'Top surface pattern', type: 'enum', target: 'process',
    options: enumOf([['monotonicline', 'Monotonic line'], ['monotonic', 'Monotonic'], ['zig-zag', 'Rectilinear'], ['concentric', 'Concentric'], ['alignedrectilinear', 'Aligned rectilinear'], ['hilbertcurve', 'Hilbert curve'], ['archimedeanchords', 'Archimedean chords'], ['octagramspiral', 'Octagram spiral']]),
  },
  { key: 'only_one_wall_top', group: 'Strength', label: 'Only one wall on top', type: 'bool', target: 'process' },
  { key: 'detect_thin_wall', group: 'Strength', label: 'Detect thin walls', type: 'bool', target: 'process' },

  // Quality
  {
    key: 'seam_position', group: 'Quality', label: 'Seam position', type: 'enum', target: 'process',
    options: enumOf([['aligned', 'Aligned'], ['nearest', 'Nearest'], ['back', 'Back'], ['random', 'Random']]),
  },
  {
    key: 'wall_generator', group: 'Quality', label: 'Wall generator', type: 'enum', target: 'process',
    options: enumOf([['classic', 'Classic'], ['arachne', 'Arachne']]),
  },
  {
    key: 'ironing_type', group: 'Quality', label: 'Ironing', type: 'enum', target: 'process',
    options: enumOf([['no ironing', 'Off'], ['top', 'Top surfaces'], ['topmost', 'Topmost surface'], ['solid', 'All solid layers']]),
  },
  {
    key: 'fuzzy_skin', group: 'Quality', label: 'Fuzzy skin', type: 'enum', target: 'process',
    options: enumOf([['none', 'Off'], ['external', 'Outside walls'], ['all', 'All walls']]),
  },
  { key: 'initial_layer_print_height', group: 'Quality', label: 'First layer height', type: 'float', min: 0.05, max: 0.6, step: 0.02, unit: 'mm', target: 'process' },
  { key: 'elefant_foot_compensation', group: 'Quality', label: 'Elephant foot fix', type: 'float', min: 0, max: 1, step: 0.05, unit: 'mm', target: 'process' },
  { key: 'spiral_mode', group: 'Quality', label: 'Vase mode', type: 'bool', target: 'process' },

  // Supports
  {
    key: 'support_type', group: 'Supports', label: 'Support type', type: 'enum', target: 'process',
    options: enumOf([['tree(auto)', 'Tree, automatic'], ['normal(auto)', 'Normal, automatic'], ['tree(manual)', 'Tree, painted only'], ['normal(manual)', 'Normal, painted only']]),
  },
  {
    key: 'support_style', group: 'Supports', label: 'Support style', type: 'enum', target: 'process',
    options: enumOf([['default', 'Default'], ['grid', 'Grid'], ['snug', 'Snug'], ['tree_slim', 'Tree slim'], ['tree_hybrid', 'Tree hybrid'], ['organic', 'Organic']]),
  },
  { key: 'support_threshold_angle', group: 'Supports', label: 'Overhang angle', type: 'int', min: 0, max: 90, unit: '°', target: 'process' },
  { key: 'support_top_z_distance', group: 'Supports', label: 'Top gap', type: 'float', min: 0, max: 1, step: 0.02, unit: 'mm', target: 'process' },
  { key: 'support_interface_top_layers', group: 'Supports', label: 'Interface layers', type: 'int', min: 0, max: 10, target: 'process' },

  // Bed adhesion
  {
    key: 'brim_type', group: 'Bed adhesion', label: 'Brim', type: 'enum', target: 'process',
    options: enumOf([['auto_brim', 'Auto'], ['no_brim', 'None'], ['outer_only', 'Outside'], ['inner_only', 'Inside'], ['outer_and_inner', 'Inside and outside'], ['brim_ears', 'Mouse ears']]),
  },
  { key: 'brim_width', group: 'Bed adhesion', label: 'Brim width', type: 'float', min: 0, max: 30, step: 1, unit: 'mm', target: 'process' },
  { key: 'skirt_loops', group: 'Bed adhesion', label: 'Skirt loops', type: 'int', min: 0, max: 10, target: 'process' },

  // Speed
  { key: 'outer_wall_speed', group: 'Speed', label: 'Outer wall', type: 'int', min: 10, max: 600, unit: 'mm/s', target: 'process' },
  { key: 'inner_wall_speed', group: 'Speed', label: 'Inner wall', type: 'int', min: 10, max: 600, unit: 'mm/s', target: 'process' },
  { key: 'sparse_infill_speed', group: 'Speed', label: 'Infill', type: 'int', min: 10, max: 600, unit: 'mm/s', target: 'process' },
  { key: 'top_surface_speed', group: 'Speed', label: 'Top surface', type: 'int', min: 10, max: 600, unit: 'mm/s', target: 'process' },
  { key: 'initial_layer_speed', group: 'Speed', label: 'First layer', type: 'int', min: 5, max: 300, unit: 'mm/s', target: 'process' },
  { key: 'travel_speed', group: 'Speed', label: 'Travel', type: 'int', min: 50, max: 1000, unit: 'mm/s', target: 'process' },

  // Temperature and cooling
  { key: 'nozzle_temperature', group: 'Temperature', label: 'Nozzle', type: 'int', min: 150, max: 320, unit: '°C', target: 'filament' },
  { key: 'nozzle_temperature_initial_layer', group: 'Temperature', label: 'Nozzle, first layer', type: 'int', min: 150, max: 320, unit: '°C', target: 'filament' },
  { key: 'textured_plate_temp', group: 'Temperature', label: 'Bed', type: 'int', min: 0, max: 120, unit: '°C', target: 'filament', also: ['hot_plate_temp'] },
  { key: 'textured_plate_temp_initial_layer', group: 'Temperature', label: 'Bed, first layer', type: 'int', min: 0, max: 120, unit: '°C', target: 'filament', also: ['hot_plate_temp_initial_layer'] },
  { key: 'fan_max_speed', group: 'Temperature', label: 'Fan, most', type: 'int', min: 0, max: 100, unit: '%', target: 'filament' },
  { key: 'fan_min_speed', group: 'Temperature', label: 'Fan, least', type: 'int', min: 0, max: 100, unit: '%', target: 'filament' },
  { key: 'filament_flow_ratio', group: 'Temperature', label: 'Flow ratio', type: 'float', min: 0.5, max: 1.5, step: 0.01, target: 'filament' },
  { key: 'filament_retraction_length', group: 'Temperature', label: 'Retraction', type: 'float', min: 0, max: 10, step: 0.1, unit: 'mm', target: 'filament' },
];

const BY_KEY = new Map(ADVANCED.map((a) => [a.key, a]));

// Keeps only known keys with values in range. null removes a key (back to
// the profile's own value).
export function cleanAdvanced(prev = {}, patch = {}) {
  const out = { ...(prev && typeof prev === 'object' ? prev : {}) };
  for (const [k, v] of Object.entries(patch || {})) {
    const spec = BY_KEY.get(k);
    if (!spec) continue;
    if (v === null || v === '') { delete out[k]; continue; }
    if (spec.type === 'bool') out[k] = !!v;
    else if (spec.type === 'enum') { if (spec.options.some((o) => o.value === v)) out[k] = v; }
    else {
      const n = Number(v);
      if (!Number.isFinite(n)) continue;
      const c = Math.min(spec.max, Math.max(spec.min, n));
      out[k] = spec.type === 'int' ? Math.round(c) : Math.round(c * 1000) / 1000;
    }
  }
  return out;
}

const asOrca = (spec, v) => (spec.type === 'bool' ? (v ? '1' : '0') : String(v));

// Writes the chosen values into the flattened profiles.
export function applyAdvanced(profiles, advanced = {}) {
  for (const [k, v] of Object.entries(advanced || {})) {
    const spec = BY_KEY.get(k);
    if (!spec) continue;
    const target = profiles[spec.target];
    for (const key of [k, ...(spec.also || [])]) {
      if (spec.target === 'filament') {
        const prev = Array.isArray(target[key]) ? target[key] : [target[key]];
        target[key] = prev.map(() => asOrca(spec, v));
        if (!target[key].length) target[key] = [asOrca(spec, v)];
      } else {
        target[key] = asOrca(spec, v);
      }
    }
  }
  // Vase mode needs one wall, no top layers and no infill to make sense.
  if (advanced.spiral_mode) {
    profiles.process.wall_loops = '1';
    profiles.process.top_shell_layers = '0';
    profiles.process.sparse_infill_density = '0%';
  }
}

// The profile's own value for each key, shown as the default in the app.
export function advancedDefaults(profiles) {
  const out = {};
  for (const spec of ADVANCED) {
    let v = profiles[spec.target]?.[spec.key];
    if (Array.isArray(v)) v = v[0];
    if (v === undefined || v === null || v === '') continue;
    if (spec.type === 'bool') out[spec.key] = v === '1' || v === 1 || v === true;
    else if (spec.type === 'enum') out[spec.key] = String(v);
    else {
      const n = parseFloat(String(v));
      if (Number.isFinite(n)) out[spec.key] = n;
    }
  }
  return out;
}
