import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GADGET_TEXT, checkGadgetProject, gadgetConfig, gadgetState, gadgetView } from '../src/gadget.js';

const now = Date.parse('2026-12-02T12:00:00Z');
const queue = {
  projectKey: 'DEMO',
  more: false,
  tickets: [
    { key: 'DEMO-3', summary: 'Login fails', created: '2026-11-29T12:00:00Z' },
    { key: 'DEMO-8', summary: '', created: null },
  ],
};
const open = { open: true, alpha: 0.03 };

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
  assert.equal(paged.moreNote, '2 more wait here, and more after them.');
});

test('an empty queue says so', () => {
  const v = gadgetView({ queue: { projectKey: 'DEMO', tickets: [], more: false }, state: open }, now);
  assert.equal(v.empty, true);
  assert.equal(v.headline, 'Nothing waits for a person in DEMO');
});

test('a closed gate says only that Hedge asks, and the coarse reason, never the verdict counts', () => {
  const paused = gadgetView({ queue, state: { open: false, why: 'paused' } }, now);
  assert.equal(paused.state.tone, 'ask');
  assert.equal(paused.state.text, 'Hedge asks a person about every ticket: it paused itself after people marked too many of its calls wrong. A site admin can resume it.');
  assert.doesNotMatch(paused.state.text, /\d/);
  assert.match(gadgetView({ queue, state: { open: false, why: 'unreadable' } }, now).state.text, /could not read whether it is paused/);
  assert.equal(gadgetView({ queue, state: {} }, now).state.text, 'Hedge asks a person about every ticket.');
});

test('the gadget state comes from the budget, the policy, the pauses and where Hedge acts', () => {
  const policies = { clear: { calibrated: true, alpha: 0.03 } };
  const at = (p) => ({ ...p, calibrated: true });
  const base = { policies, budgets: { clear: 0.025 }, pauses: { clear: { paused: false } }, autoAct: true, projects: [], projectKey: 'DEMO' };
  assert.deepEqual(gadgetState(base, at), { open: true, alpha: 0.025 });
  assert.deepEqual(gadgetState({ ...base, pauses: { clear: { paused: true, wrong: 4, reviewed: 9 } } }, at), { open: false, why: 'paused' });
  assert.deepEqual(gadgetState({ ...base, pauses: { clear: { paused: true, unreadable: true } } }, at), { open: false, why: 'unreadable' });
  assert.deepEqual(gadgetState({ ...base, pauses: {} }, at), { open: false, why: 'unreadable' });
  assert.deepEqual(gadgetState(base, () => ({ calibrated: false })), { open: false, why: 'uncalibrated' });
  // A fresh install has acting off: nothing is cleared, whatever the budget says.
  assert.deepEqual(gadgetState({ ...base, autoAct: false }, at), { open: false, why: 'off' });
  assert.deepEqual(gadgetState({ ...base, projects: ['OPS'] }, at), { open: false, why: 'elsewhere' });
  assert.deepEqual(gadgetState({ ...base, projects: null }, at), { open: false, why: 'unlisted' });
  assert.deepEqual(gadgetState({ ...base, projects: ['DEMO'] }, at), { open: true, alpha: 0.025 });
  assert.deepEqual(gadgetState(), { open: false, why: 'unreadable' });
});

test('with acting off the gadget says Hedge only reports, not that it asks about every ticket', () => {
  const off = gadgetView({ queue, state: { open: false, why: 'off' } }, now).state.text;
  assert.match(off, /acting on new issues is off/);
  assert.doesNotMatch(off, /every ticket/);
  assert.match(gadgetView({ queue, state: { open: false, why: 'elsewhere' } }, now).state.text, /only in others/);
});

test('the gadget reads only a well-formed project key from its configuration', () => {
  assert.equal(gadgetConfig({ projectKey: ' demo ' }), 'DEMO');
  assert.equal(gadgetConfig({ projectKey: 'DEMO" OR 1=1' }), null);
  assert.equal(gadgetConfig({}), null);
  assert.equal(gadgetConfig(undefined), null);
  assert.match(GADGET_TEXT.unconfigured, /Edit/);
});

test('the edit screen saves a project key only once the viewer can open that project', async () => {
  const asked = [];
  const read = async (key) => {
    asked.push(key);
    return key === 'DEMO' ? { ok: true, status: 200, name: 'Hedge Demo' } : { ok: false, status: 404 };
  };
  assert.deepEqual(await checkGadgetProject(read, { projectKey: ' demo ' }), { ok: true, projectKey: 'DEMO', name: 'Hedge Demo' });
  const missing = await checkGadgetProject(read, { projectKey: 'NOPE' });
  assert.equal(missing.ok, false);
  assert.match(missing.error, /NOPE/);
  assert.deepEqual(asked, ['DEMO', 'NOPE']);
});

test('a malformed key is refused without reading Jira, and a failed read never saves', async () => {
  let reads = 0;
  const never = async () => { reads += 1; return { ok: true, status: 200 }; };
  assert.deepEqual(await checkGadgetProject(never, { projectKey: 'not a key!' }), { ok: false, error: GADGET_TEXT.badKey });
  assert.equal(reads, 0);
  for (const read of [async () => { throw new Error('down'); }, async () => ({ ok: false, status: 503 }), async () => null]) {
    const out = await checkGadgetProject(read, { projectKey: 'DEMO' });
    assert.equal(out.ok, false);
    assert.equal(out.error, GADGET_TEXT.unchecked);
  }
});

test('an unreadable project list is not reported as acting only in other projects', () => {
  const text = gadgetView({ queue, state: { open: false, why: 'unlisted' } }, now).state.text;
  assert.match(text, /could not read which projects/);
  assert.doesNotMatch(text, /only in others/);
});
