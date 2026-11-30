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
  assert.match(v.text, /clears 60% of tickets and 5% of those are duplicates; nothing bounds that/);
  assert.match(v.text, /On the same tickets Hedge clears 79\.5% of tickets and 1\.8% of those are duplicates/);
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
  assert.match(baselineView(b, 0.03).text, /sure clears no tickets;/);
});

test('malformed baseline data shows nothing instead of breaking the page', () => {
  const bad = [
    { ...measured, rows: [null, { alpha: 0.03, agent: {} }] },
    { ...measured, rows: [{ alpha: 0.03, hedge: { coverage: [0.8], error: [null] }, agent: measured.rows[0].agent }] },
    { ...measured, tickets: undefined },
    { ...measured, model: null },
    { ...measured, rows: [{ agent: measured.rows[0].agent }] },
  ];
  for (const b of bad) assert.equal(baselineView(b, 0.03), null);
  assert.equal(baselineView(measured, undefined), null);
});

test('budgets match with a float tolerance, and a Hedge row that clears nothing says so', () => {
  assert.notEqual(baselineView(measured, 0.1 + 0.2 - 0.27), null);  // 0.030000000000000027
  const b = { ...measured, rows: [{ alpha: 0.03, hedge: { coverage: [0, 0, 0], error: [null] }, agent: measured.rows[0].agent }] };
  assert.match(baselineView(b, 0.03).text, /Hedge clears no tickets\./);
});

test('unreadable replies are named', () => {
  assert.match(baselineView({ ...measured, unreadable: 4 }, 0.03).text, /4 replies could not be read and count as asking/);
});

test('one unreadable reply is singular, and wrong links are reported when measured', () => {
  assert.match(baselineView({ ...measured, unreadable: 1 }, 0.03).text, /One reply could not be read and counts as asking/);
  const b = { ...measured, rows: [{ ...measured.rows[0], agentLinks: { coverage: [0.094], error: [0.959] } }] };
  assert.match(baselineView(b, 0.03).text, /wrong 95\.9% of the time; Hedge never links on its own/);
  assert.doesNotMatch(baselineView(measured, 0.03).text, /never links/);
});
