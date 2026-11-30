import { test } from 'node:test';
import assert from 'node:assert/strict';
import { baselineView } from '../src/view.js';

const measured = {
  measured: true,
  model: 'Qwen3-4B',
  tickets: 1483,
  duplicates: 283,
  agentCalledDuplicatesNew: 0.25,
  rows: [
    { alpha: 0.03, hedge: { coverage: [0.795, 0.74, 0.84], error: [0.018, 0.013, 0.023] }, agent: { coverage: [0.6, 0.5, 0.7], error: [0.05, 0.04, 0.06] } },
    { alpha: 0.02, hedge: null, agent: { coverage: [0.4, 0.3, 0.5], error: [0.04, 0.03, 0.05] } },
  ],
};

test('nothing is shown before the baseline is measured', () => {
  assert.equal(baselineView({ measured: false }, 0.03), null);
  assert.equal(baselineView(undefined, 0.03), null);
});

test('the baseline compares the agent at its word with Hedge at the chosen budget', () => {
  const v = baselineView(measured, 0.03);
  assert.equal(v.title, "Against the agent's own confidence");
  assert.match(v.text, /at least 97% sure/);
  assert.match(v.text, /clears 60% of tickets and 5% of those are duplicates/);
  assert.match(v.text, /Hedge clears 79\.5% with 1\.8%/);
  assert.match(v.text, /Qwen3-4B/);
  assert.match(v.text, /1483 held-out tickets/);
});

test('a budget Hedge did not certify says so', () => {
  assert.match(baselineView(measured, 0.02).text, /Hedge certified nothing at this budget and asks about every ticket/);
});

test('a budget with no measured row shows nothing', () => {
  assert.equal(baselineView(measured, 0.05), null);
});

test('an agent that clears nothing is said to clear nothing', () => {
  const b = { ...measured, rows: [{ alpha: 0.03, hedge: null, agent: { coverage: [0, 0, 0], error: [null, null, null] } }] };
  assert.match(baselineView(b, 0.03).text, /sure clears no tickets\./);
});
