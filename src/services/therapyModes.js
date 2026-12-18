// The six therapy modes the device knows, with each setting's real limits.
// Limits follow the firmware protocol (device-service modeFieldDefinitions),
// in the units people read: cmH₂O, seconds, milliseconds, breaths a minute.
// The server checks them again; these only keep the controls honest.

export const MODES = [
  { id: 'CPAP',      group: 'CPAP', label: 'CPAP',      hint: 'Fixed pressure' },
  { id: 'AUTO CPAP', group: 'AUTO', label: 'Auto CPAP', hint: 'Adjusts to you' },
  { id: 'S',         group: 'S',    label: 'BiPAP S',   hint: 'Spontaneous' },
  { id: 'ST',        group: 'ST',   label: 'BiPAP ST',  hint: 'Backup rate' },
  { id: 'T',         group: 'T',    label: 'BiPAP T',   hint: 'Timed breaths' },
  { id: 'VAPS',      group: 'VAPS', label: 'VAPS',      hint: 'Volume target' },
];

export const BILEVEL = ['S', 'ST', 'T', 'VAPS'];

// field -> { label, unit, min, max, step, decimals }
export const FIELDS = {
  pressure:      { label: 'Pressure',          unit: 'cmH₂O', min: 4,   max: 20,   step: 0.1, decimals: 1 },
  minPressure:   { label: 'Min pressure',      unit: 'cmH₂O', min: 4,   max: 20,   step: 0.1, decimals: 1 },
  maxPressure:   { label: 'Max pressure',      unit: 'cmH₂O', min: 4,   max: 20,   step: 0.1, decimals: 1 },
  ipap:          { label: 'IPAP',              unit: 'cmH₂O', min: 6,   max: 30,   step: 0.1, decimals: 1 },
  epap:          { label: 'EPAP',              unit: 'cmH₂O', min: 4,   max: 28,   step: 0.1, decimals: 1 },
  startEpap:     { label: 'Start EPAP',        unit: 'cmH₂O', min: 4,   max: 28,   step: 0.1, decimals: 1 },
  maxIpap:       { label: 'Max IPAP',          unit: 'cmH₂O', min: 4,   max: 30,   step: 0.1, decimals: 1 },
  minIpap:       { label: 'Min IPAP',          unit: 'cmH₂O', min: 4,   max: 30,   step: 0.1, decimals: 1 },
  backupRate:    { label: 'Backup rate',       unit: 'BPM',   min: 0,   max: 30,   step: 1,   decimals: 0 },
  respiRate:     { label: 'Respiratory rate',  unit: 'BPM',   min: 4,   max: 40,   step: 1,   decimals: 0 },
  tMin:          { label: 'Ti min',            unit: 's',     min: 0.1, max: 3,    step: 0.1, decimals: 1 },
  tMax:          { label: 'Ti max',            unit: 's',     min: 0.1, max: 3,    step: 0.1, decimals: 1 },
  sensitivity:   { label: 'Sensitivity',       unit: 'of 5',  min: 1,   max: 5,    step: 1,   decimals: 0 },
  riseTimeMs:    { label: 'Rise time',         unit: 'ms',    min: 100, max: 650,  step: 50,  decimals: 0 },
  heightCm:      { label: 'Patient height',    unit: 'cm',    min: 100, max: 250,  step: 1,   decimals: 0 },
  tidalVolumeMl: { label: 'Target tidal volume', unit: 'ml',  min: 150, max: 1800, step: 10,  decimals: 0 },
};

// The fields each wire group carries, in protocol order.
export const GROUP_FIELDS = {
  CPAP: ['pressure', 'ramp', 'aflex'],
  AUTO: ['minPressure', 'maxPressure', 'ramp', 'aflex'],
  S:    ['ipap', 'epap', 'startEpap', 'tMin', 'tMax', 'sensitivity', 'riseTimeMs'],
  ST:   ['ipap', 'epap', 'startEpap', 'backupRate', 'tMin', 'tMax', 'sensitivity', 'riseTimeMs'],
  T:    ['ipap', 'epap', 'startEpap', 'respiRate', 'tMin', 'riseTimeMs'],
  VAPS: ['maxIpap', 'minIpap', 'epap', 'respiRate', 'tMin', 'tMax', 'sensitivity', 'riseTimeMs', 'heightCm', 'tidalVolumeMl'],
};

export function modeOf(therapyMode) {
  const s = String(therapyMode ?? '').trim().toUpperCase();
  if (!s) return null;
  if (s.includes('AUTO')) return MODES[1];
  return MODES.find((m) => m.group === s.replace(/^BI-?PAP\s*/, '')) || null;
}

const round = (v, decimals) => Number(Number(v).toFixed(decimals));

export function clampField(field, value) {
  const f = FIELDS[field];
  if (!f || value == null || !Number.isFinite(Number(value))) return value;
  const stepped = Math.round(Number(value) / f.step) * f.step;
  return round(Math.min(f.max, Math.max(f.min, stepped)), f.decimals);
}

// Pairs that must stay in order, low then high, and how to say it when they
// do not. A value is never moved behind the user's back: the pair is flagged
// on the value the user changed, and Apply waits until it is fixed.
const ORDER = [
  { lo: 'epap', hi: 'ipap', strict: true, msg: (v) => `IPAP must be greater than EPAP (IPAP ${fmt('ipap', v.ipap)})` },
  { lo: 'startEpap', hi: 'epap', msg: (v) => `Start EPAP must be ≤ EPAP (${fmt('epap', v.epap)})` },
  { lo: 'minPressure', hi: 'maxPressure', msg: (v) => `Min must be ≤ Max (${fmt('maxPressure', v.maxPressure)})` },
  { lo: 'minIpap', hi: 'maxIpap', msg: (v) => `Min IPAP must be ≤ Max IPAP (${fmt('maxIpap', v.maxIpap)})` },
  { lo: 'epap', hi: 'minIpap', msg: (v) => `EPAP must be ≤ Min IPAP (${fmt('minIpap', v.minIpap)})` },
  { lo: 'tMin', hi: 'tMax', msg: (v) => `Must be ≤ Ti max (${fmt('tMax', v.tMax)} s)` },
];

const num = (x) => x != null && x !== '' && Number.isFinite(Number(x));

// { field: message } for every broken pair in a group's values. The message
// sits on the side the user moved (the one that differs from the device);
// when both or neither moved, on the low side.
export function problems(group, values = {}, base = {}) {
  const fields = GROUP_FIELDS[group] || [];
  const out = {};
  for (const r of ORDER) {
    if (!fields.includes(r.lo) || !fields.includes(r.hi)) continue;
    const lo = values[r.lo], hi = values[r.hi];
    if (!num(lo) || !num(hi)) continue;
    const bad = r.strict ? Number(lo) >= Number(hi) : Number(lo) > Number(hi);
    if (!bad) continue;
    const hiMoved = num(base?.[r.hi]) && Number(base[r.hi]) !== Number(hi);
    const loMoved = num(base?.[r.lo]) && Number(base[r.lo]) !== Number(lo);
    const at = hiMoved && !loMoved ? r.hi : r.lo;
    if (!out[at]) out[at] = r.msg(values);
  }
  return out;
}

export function setField(values, field, raw) {
  return { ...values, [field]: clampField(field, raw) };
}

export function stepField(values, field, dir) {
  const f = FIELDS[field];
  const step = f.step < 1 && f.unit === 'cmH₂O' ? 0.5 : f.step;
  const cur = Number(values[field] ?? f.min);
  // Snap to the step grid first so 6.3 + 0.5 lands on 6.5, not 6.8.
  const snapped = dir > 0 ? Math.floor(cur / step + 1e-9) * step + step : Math.ceil(cur / step - 1e-9) * step - step;
  return setField(values, field, snapped);
}

export function isReported(group, values) {
  if (!values) return false;
  return GROUP_FIELDS[group].every((k) => values[k] != null && Number.isFinite(Number(values[k])));
}

export function fmt(field, v) {
  if (v == null || !Number.isFinite(Number(v))) return '—';
  return Number(v).toFixed(FIELDS[field]?.decimals ?? 0);
}

// One line under the mode chips, in the words a clinician would say aloud.
export function summary(group, v = {}) {
  const p = (k) => fmt(k, v[k]);
  switch (group) {
    case 'CPAP': return `Steady ${p('pressure')} cmH₂O all night`;
    case 'AUTO': return `Moves between ${p('minPressure')} and ${p('maxPressure')} cmH₂O as needed`;
    case 'S':    return `IPAP ${p('ipap')} / EPAP ${p('epap')} cmH₂O · patient-triggered`;
    case 'ST':   return `IPAP ${p('ipap')} / EPAP ${p('epap')} cmH₂O · backup ${p('backupRate')} BPM`;
    case 'T':    return `IPAP ${p('ipap')} / EPAP ${p('epap')} cmH₂O · ${p('respiRate')} timed breaths a minute`;
    case 'VAPS': return `IPAP ${p('minIpap')}–${p('maxIpap')} cmH₂O · target ${p('tidalVolumeMl')} ml`;
    default:     return '';
  }
}

// What to send for one group: the whole group when the mode changes (the
// device switches to the mode it is sent), otherwise only what changed.
export function groupPatch(group, values, base, switching) {
  const fields = GROUP_FIELDS[group];
  const missing = fields.filter((k) => values?.[k] == null || !Number.isFinite(Number(values[k])));
  if (missing.length) return { missing };
  const all = Object.fromEntries(fields.map((k) => [k, Number(values[k])]));
  if (switching) return { patch: all };
  const patch = Object.fromEntries(Object.entries(all).filter(([k, v]) => Number(base?.[k]) !== v));
  return { patch };
}

// A sketch of airway pressure over three breaths, for the pressure card.
// Returns SVG path data in a box of width w and height h, plus the y of each
// labelled level. It illustrates the settings; it is not a measurement.
export function waveform(group, v = {}, { w = 600, h = 140, pad = 14 } = {}) {
  // Scale to the settings so the breath fills the card: zero at the bottom,
  // a little headroom above the highest pressure.
  const highest = Math.max(...['pressure', 'maxPressure', 'ipap', 'maxIpap', 'epap']
    .map((k) => Number(v[k])).filter(Number.isFinite), 10);
  const top = Math.max(15, Math.ceil((highest + 3) / 5) * 5), bottom = 0;
  const y = (p) => pad + (1 - (Number(p) - bottom) / (top - bottom)) * (h - pad * 2);
  if (group === 'CPAP') {
    const yp = y(v.pressure ?? 10);
    return { d: `M0 ${yp} L${w} ${yp}`, levels: [{ key: 'pressure', y: yp }] };
  }
  if (group === 'AUTO') {
    const lo = y(v.minPressure ?? 5), hi = y(v.maxPressure ?? 12);
    const pts = [];
    for (let x = 0; x <= w; x += 10) pts.push(`${x} ${(lo + (hi - lo) * (0.5 + 0.4 * Math.sin(x / 70) * Math.sin(x / 190))).toFixed(1)}`);
    return { d: `M${pts.join(' L')}`, band: [hi, lo], levels: [{ key: 'maxPressure', y: hi }, { key: 'minPressure', y: lo }] };
  }
  const vaps = group === 'VAPS';
  const ipap = vaps ? ((Number(v.minIpap ?? 6) + Number(v.maxIpap ?? 20)) / 2) : (v.ipap ?? 14);
  const epap = v.epap ?? 6;
  const rate = Number(group === 'ST' ? (v.backupRate || 15) : (v.respiRate || 15)) || 15;
  const cycle = 60 / rate;                              // seconds a breath
  const ti = Math.min(cycle * 0.6, Number(v.tMax ?? v.tMin ?? 1.2));
  const rise = Math.min(ti * 0.8, Number(v.riseTimeMs ?? 300) / 1000);
  const fall = Math.min(0.25, (cycle - ti) / 3);
  const seconds = cycle * 3;
  const sx = (t) => (t / seconds) * w;
  const ye = y(epap), yi = y(ipap);
  let d = `M0 ${ye}`;
  for (let b = 0; b < 3; b++) {
    const t0 = b * cycle + (cycle - ti) / 2;
    d += ` L${sx(t0).toFixed(1)} ${ye} L${sx(t0 + rise).toFixed(1)} ${yi} L${sx(t0 + ti).toFixed(1)} ${yi} L${sx(t0 + ti + fall).toFixed(1)} ${ye}`;
  }
  d += ` L${w} ${ye}`;
  const levels = vaps
    ? [{ key: 'maxIpap', y: y(v.maxIpap ?? 20) }, { key: 'minIpap', y: y(v.minIpap ?? 6) }, { key: 'epap', y: ye }]
    : [{ key: 'ipap', y: yi }, { key: 'epap', y: ye }];
  return { d, band: vaps ? [y(v.maxIpap ?? 20), y(v.minIpap ?? 6)] : null, levels };
}

// BiPAP machines get the six-mode settings; CPAP machines keep CPAP / Auto.
// The machine says what it is in FULL_SYNC byte 2 (the server's device_type);
// a machine already in a BiPAP mode is one too. BiPAP serials will also have
// their own prefix: BVT + 7 digits or BV + 9 (CPAP is CVT / CV), the same
// formats Care's fleet stock accepts.
export const BIPAP_SERIAL = /^(BVT[0-9]{7}|BV[0-9]{9})$/i;

export function isBipapDevice(device) {
  if (!device) return false;
  if (String(device.device_type || '').toUpperCase() === 'BIPAP') return true;
  if (BIPAP_SERIAL && BIPAP_SERIAL.test(String(device.serial || ''))) return true;
  return BILEVEL.includes(modeOf(device.settings?.therapy_mode)?.group);
}
