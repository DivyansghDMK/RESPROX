import { test } from 'node:test';
import assert from 'node:assert/strict';
import { modeOf, problems, setField, stepField, groupPatch, isReported, summary, waveform, clampField } from './therapyModes.js';

test('modeOf reads every name the server and old screens use', () => {
  assert.equal(modeOf('CPAP').group, 'CPAP');
  assert.equal(modeOf('AUTO CPAP').group, 'AUTO');
  assert.equal(modeOf('AUTO').group, 'AUTO');
  assert.equal(modeOf('S').group, 'S');
  assert.equal(modeOf('st').group, 'ST');
  assert.equal(modeOf('BiPAP T').group, 'T');
  assert.equal(modeOf('VAPS').group, 'VAPS');
  assert.equal(modeOf(null), null);
  assert.equal(modeOf('BiPAP'), null);
});

test('values stay inside the device limits and on the step grid', () => {
  assert.equal(clampField('ipap', 31), 30);
  assert.equal(clampField('epap', 2), 4);
  assert.equal(clampField('riseTimeMs', 372), 350);
  assert.equal(clampField('ipap', 14.04), 14);
});

test('broken pairs are flagged on the value the user moved, never corrected', () => {
  const dev = { ipap: 14, epap: 6, startEpap: 4, tMin: 0.8, tMax: 1.6, sensitivity: 3, riseTimeMs: 350 };
  assert.deepEqual(setField(dev, 'epap', 15), { ...dev, epap: 15 });
  assert.deepEqual(problems('S', { ...dev, epap: 15 }, dev), { epap: 'IPAP must be greater than EPAP (IPAP 14.0)' });
  assert.deepEqual(problems('S', { ...dev, ipap: 6 }, dev), { ipap: 'IPAP must be greater than EPAP (IPAP 6.0)' });
  assert.deepEqual(problems('S', { ...dev, tMin: 1.8 }, dev), { tMin: 'Must be ≤ Ti max (1.6 s)' });
  assert.deepEqual(problems('S', dev, dev), {});
  assert.equal(problems('S', { ...dev, epap: 14 }, dev).epap, 'IPAP must be greater than EPAP (IPAP 14.0)');
  const vaps = { maxIpap: 20, minIpap: 6, epap: 6, respiRate: 14, tMin: 0.8, tMax: 1.6, sensitivity: 3, riseTimeMs: 350, heightCm: 170, tidalVolumeMl: 500 };
  assert.deepEqual(problems('VAPS', { ...vaps, minIpap: 22 }, vaps), { minIpap: 'Min IPAP must be ≤ Max IPAP (20.0)' });
  assert.deepEqual(problems('AUTO', { minPressure: 13, maxPressure: 12 }, { minPressure: 5, maxPressure: 12 }), { minPressure: 'Min must be ≤ Max (12.0)' });
});

test('steppers move pressures by half a cmH2O and snap to the grid', () => {
  assert.equal(stepField({ ipap: 6.3 }, 'ipap', 1).ipap, 6.5);
  assert.equal(stepField({ ipap: 6.3 }, 'ipap', -1).ipap, 6);
  assert.equal(stepField({ backupRate: 12 }, 'backupRate', 1).backupRate, 13);
  assert.equal(stepField({ riseTimeMs: 650 }, 'riseTimeMs', 1).riseTimeMs, 650);
});

test('a mode switch sends the whole group; an edit sends only what changed', () => {
  const s = { ipap: 14, epap: 6, startEpap: 4, tMin: 0.8, tMax: 1.6, sensitivity: 3, riseTimeMs: 350 };
  assert.deepEqual(groupPatch('S', s, null, true).patch, s);
  assert.deepEqual(groupPatch('S', { ...s, ipap: 15 }, s, false).patch, { ipap: 15 });
  assert.deepEqual(groupPatch('S', s, s, false).patch, {});
  assert.deepEqual(groupPatch('S', { ...s, tMax: null }, s, true).missing, ['tMax']);
});

test('a group counts as reported only when every field came from the device', () => {
  assert.equal(isReported('T', null), false);
  assert.equal(isReported('T', { ipap: 14, epap: 6, startEpap: 4, respiRate: 14, tMin: 1 }), false);
  assert.equal(isReported('T', { ipap: 14, epap: 6, startEpap: 4, respiRate: 14, tMin: 1, riseTimeMs: 300 }), true);
});

test('summary and waveform describe the settings', () => {
  assert.equal(summary('S', { ipap: 14, epap: 6 }), 'IPAP 14.0 / EPAP 6.0 cmH₂O · patient-triggered');
  assert.equal(summary('CPAP', { pressure: 12 }), 'Steady 12.0 cmH₂O all night');
  const w = waveform('S', { ipap: 14, epap: 6, tMax: 1.6, riseTimeMs: 350 });
  assert.ok(w.levels[0].y < w.levels[1].y, 'IPAP is drawn above EPAP');
  assert.match(w.d, /^M0 /);
  assert.equal(waveform('CPAP', { pressure: 12 }).levels.length, 1);
});

test('BiPAP machines are told apart from CPAP machines', async () => {
  const { isBipapDevice } = await import('./therapyModes.js');
  assert.equal(isBipapDevice({ device_type: 'BIPAP', serial: 'X1' }), true);
  assert.equal(isBipapDevice({ device_type: 'bipap' }), true);
  assert.equal(isBipapDevice({ device_type: 'CPAP', serial: 'CVT3000001', settings: { therapy_mode: 'CPAP' } }), false);
  assert.equal(isBipapDevice({ device_type: '', settings: { therapy_mode: 'ST' } }), true);
  assert.equal(isBipapDevice({ serial: 'BVT0000001' }), true);
  assert.equal(isBipapDevice({ serial: 'BV123456789' }), true);
  assert.equal(isBipapDevice({ serial: 'CVT3000001' }), false);
  assert.equal(isBipapDevice(null), false);
});
