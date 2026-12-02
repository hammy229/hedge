import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GADGET_TEXT, gadgetConfig, gadgetView } from '../src/gadget.js';

const now = Date.parse('2026-12-02T12:00:00Z');
const queue = {
  projectKey: 'DEMO',
  more: false,
  tickets: [
    { key: 'DEMO-3', summary: 'Login fails', created: '2026-11-29T12:00:00Z' },
    { key: 'DEMO-8', summary: '', created: null },
  ],
};
const open = { clear: { calibrated: true, alpha: 0.03 } };

test('the gadget names the queue, its oldest tickets and the budget Hedge clears at', () => {
  const v = gadgetView({ queue, state: open }, now);
  assert.equal(v.headline, '2 tickets wait for a person in DEMO');
  assert.deepEqual(v.rows.map((r) => [r.key, r.title, r.waited, r.href]), [
    ['DEMO-3', 'Login fails', 'Filed 3 days ago', '/browse/DEMO-3'],
    ['DEMO-8', 'DEMO-8', '', '/browse/DEMO-8'],
  ]);
  assert.equal(v.state.tone, 'clear');
  assert.match(v.state.text, /clears new reports at a 3% error budget/);
  assert.match(v.allHref, /^\/issues\/\?jql=/);
  assert.match(decodeURIComponent(v.allHref), /project = "DEMO" AND labels = hedge-ask/);
});

test('the gadget shows at most five tickets and says how many more there are', () => {
  const many = { ...queue, tickets: Array.from({ length: 7 }, (_, i) => ({ key: `DEMO-${i + 1}`, summary: `T${i}`, created: null })) };
  const v = gadgetView({ queue: many, state: open }, now);
  assert.equal(v.rows.length, 5);
  assert.equal(v.moreNote, '2 more wait.');
  const paged = gadgetView({ queue: { ...many, more: true }, state: open }, now);
  assert.equal(paged.headline, 'At least 7 tickets wait for a person in DEMO');
  assert.equal(paged.moreNote, 'More wait.');
});

test('an empty queue says so', () => {
  const v = gadgetView({ queue: { projectKey: 'DEMO', tickets: [], more: false }, state: open }, now);
  assert.equal(v.empty, true);
  assert.equal(v.headline, 'Nothing waits for a person in DEMO');
});

test('a paused or uncalibrated gate is shown as asking about every ticket', () => {
  const paused = gadgetView({ queue, state: { clear: { calibrated: false, closedBecause: 'Hedge paused itself: too many wrong.' } } }, now);
  assert.equal(paused.state.tone, 'ask');
  assert.match(paused.state.text, /^Hedge asks a person about every ticket\. Hedge paused itself/);
  const none = gadgetView({ queue, state: {} }, now);
  assert.equal(none.state.tone, 'ask');
  assert.equal(none.state.text, 'Hedge asks a person about every ticket.');
});

test('the gadget reads only a well-formed project key from its configuration', () => {
  assert.equal(gadgetConfig({ projectKey: ' demo ' }), 'DEMO');
  assert.equal(gadgetConfig({ projectKey: 'DEMO" OR 1=1' }), null);
  assert.equal(gadgetConfig({}), null);
  assert.equal(gadgetConfig(undefined), null);
  assert.match(GADGET_TEXT.unconfigured, /Edit/);
});
