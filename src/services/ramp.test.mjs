import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatRamp, stepRamp } from './ramp.js';

test('ramp steps go Off → Auto → 5 … 45 and back', () => {
  assert.equal(stepRamp(0, 1), 1);
  assert.equal(stepRamp(1, 1), 5);
  assert.equal(stepRamp(5, 1), 10);
  assert.equal(stepRamp(45, 1), 45);
  assert.equal(stepRamp(5, -1), 1);
  assert.equal(stepRamp(1, -1), 0);
  assert.equal(stepRamp(0, -1), 0);
  assert.equal(stepRamp(null, 1), 1);
});

test('a ramp between steps moves to the nearest step that way', () => {
  assert.equal(stepRamp(7, 1), 10);
  assert.equal(stepRamp(7, -1), 5);
  assert.equal(stepRamp(3, -1), 1);
});

test('ramp labels', () => {
  assert.equal(formatRamp(0), 'Off');
  assert.equal(formatRamp(1), 'Auto');
  assert.equal(formatRamp(30), '30 min');
  assert.equal(formatRamp(null), '—');
});
