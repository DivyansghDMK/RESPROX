// src/services/ramp.js
//
// The shared CPAP/Auto ramp (FULL_SYNC byte 7) is sent and read as a raw
// number: 0 is Off, 1 is Auto, and 5–45 are minutes.

export const RAMP_OFF = 0;
export const RAMP_AUTO = 1;
export const RAMP_STEPS = [0, 1, 5, 10, 15, 20, 25, 30, 35, 40, 45];

/** The next step up (+1) or down (−1); a value between steps moves to the nearest one that way. */
export function stepRamp(value, dir) {
  const v = Number.isFinite(value) ? value : RAMP_OFF;
  if (dir > 0) return RAMP_STEPS.find((s) => s > v) ?? RAMP_STEPS[RAMP_STEPS.length - 1];
  return [...RAMP_STEPS].reverse().find((s) => s < v) ?? RAMP_STEPS[0];
}

/** "Off", "Auto", "10 min" or "—". */
export function formatRamp(value) {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (n === RAMP_OFF) return 'Off';
  if (n === RAMP_AUTO) return 'Auto';
  return `${n} min`;
}
