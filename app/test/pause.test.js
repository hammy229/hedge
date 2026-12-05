import { test } from 'node:test';
import assert from 'node:assert/strict';
import { describePolicy } from '../src/gate.js';
import { checkAfterVerdict, checkEvidence, counted, pausesForAdmin, pauseReason, readPauses, recheck, resume, withPauses } from '../src/pause.js';
import policies from '../src/policy.js';
import seed from '../src/seed.js';
import { triage } from '../src/triage.js';

const memory = () => {
  const m = new Map();
  return { get: async (k) => m.get(k), set: async (k, v) => void m.set(k, v), m };
};
let n = 0;
const call = (verdict, over = {}) => ({ issueKey: `DEMO-${(n += 1)}`, decision: 'clear', applied: true, verdict, budget: 0.03, decidedAt: '2026-11-23T10:00:00.000Z', ...over });

test('two wrong clears in a row pause clearing, and a right one later does not lift it', async () => {
  const store = memory();
  assert.equal((await checkEvidence(store, [call('wrong')], 'clear')).paused, false);
  const p = await checkEvidence(store, [call('wrong'), call('wrong')], 'clear', 't');
  assert.deepEqual(p, { paused: true, at: 't', reviewed: 2, wrong: 2, budget: 0.03 });
  const many = [call('wrong'), call('wrong'), ...Array.from({ length: 200 }, () => call('right'))];
  assert.equal((await checkEvidence(store, many, 'clear')).paused, true);
  const now = await readPauses(store);
  assert.equal(now.clear.paused, true);
  assert.equal(now.link.paused, false);
});

test('only calls the trigger carried out, with a known time, count', () => {
  const list = [call('wrong'), call('wrong', { applied: false }), call('wrong', { decision: 'ask' }), call('wrong', { decidedAt: undefined }), null];
  assert.deepEqual(counted(list, 'clear'), [{ wrong: true, budget: 0.03 }]);
  assert.deepEqual(counted(null, 'clear'), []);
});

test('resuming starts the evidence over, even if an old call gets a new verdict', async () => {
  const store = memory();
  await checkEvidence(store, [call('wrong'), call('wrong')], 'clear');
  const after = await resume(store, 'clear', '2026-11-24T00:00:00.000Z');
  assert.equal(after.clear.paused, false);
  assert.equal((await checkEvidence(store, [call('wrong'), call('wrong'), call('wrong')], 'clear')).paused, false);
  const fresh = [1, 2].map(() => call('wrong', { decidedAt: '2026-11-24T09:00:00.000Z' }));
  assert.equal((await checkEvidence(store, fresh, 'clear')).paused, true);
  await assert.rejects(resume(store, 'ask'), /Unknown action/);
});

test('a pause that cannot be read counts as paused', async () => {
  const broken = { get: async () => { throw new Error('down'); } };
  assert.equal((await readPauses(broken)).clear.paused, true);
  const store = memory();
  for (const bad of ['yes', 1, {}, { paused: 'no' }]) {
    store.m.set('pause:clear', bad);
    assert.equal((await readPauses(store)).clear.paused, true);
  }
  assert.match(describePolicy(withPauses(policies, undefined).clear).guarantee, /could not read/);
});

test('a paused action asks about every ticket and says why', () => {
  const issues = seed.issues.slice(0, 120).map((s, i) => ({
    key: `DEMO-${i + 1}`,
    fields: { summary: s.summary, description: s.description, created: new Date(Date.parse('2026-12-01T00:00:00Z') + i * 2000).toISOString().replace('Z', '+0000') },
  }));
  const replay = (p) => issues.map((issue, i) => triage({ issue, window: issues.slice(0, i), projectKeys: ['DEMO'], policies: p }));
  assert.ok(replay(policies).some((r) => r.decision === 'clear'));
  const pauses = { clear: { paused: true, reviewed: 2, wrong: 2, budget: 0.03 }, link: { paused: false } };
  const paused = replay(withPauses(policies, pauses));
  assert.ok(paused.every((r) => r.decision === 'ask'));
  assert.match(paused[119].reason, /Hedge paused itself: people marked 2 of the 2 clear calls they reviewed wrong/);
});

test('mixed budgets are not named in the reason', async () => {
  const store = memory();
  const p = await checkEvidence(store, [call('wrong'), call('wrong', { budget: 0.025 })], 'clear');
  assert.equal(p.paused, true);
  assert.match(pauseReason('clear', p), /too many for its error budget\.$/);
});

test('a storage error is thrown, so the verdict can be retried', async () => {
  const store = { get: async () => undefined, set: async () => { throw new Error('down'); } };
  await assert.rejects(checkEvidence(store, [call('wrong'), call('wrong')], 'clear'), /down/);
});

test('ten people marking one call wrong is one wrong call', async () => {
  const same = Array.from({ length: 10 }, () => call('wrong', { issueKey: 'DEMO-1' }));
  assert.equal((await checkEvidence(memory(), same, 'clear')).paused, false);
});

test('a recheck pauses on verdicts that missed each other, and fails loudly', async () => {
  const store = { ...memory(), list: async () => [call('wrong'), call('wrong')] };
  await recheck(store);
  assert.equal((await readPauses(store)).clear.paused, true);
  await assert.rejects(recheck({ ...store, list: async () => { throw new Error('down'); } }), /down/);
});

test('resuming an action that is not paused keeps its evidence', async () => {
  const store = memory();
  await resume(store, 'clear', '2026-11-24T00:00:00.000Z');
  assert.equal((await checkEvidence(store, [call('wrong'), call('wrong')], 'clear')).paused, true);
});

const cut = () => Object.assign([call('wrong'), call('wrong')], { truncated: true });

test('a verdict whose check could not run is still saved, and says the check did not run', async () => {
  const store = { ...memory(), list: async () => cut() };
  const got = await checkAfterVerdict(store, call('wrong'));
  assert.equal(got.paused, false);
  assert.match(got.unchecked, /too many verdicts/i);
  const fine = { ...memory(), list: async () => [] };
  assert.deepEqual(await checkAfterVerdict(fine, call('wrong', { issueKey: 'X-1' })), { paused: false });
});

test('the admin page learns when the check cannot run, since the trigger then stops acting', async () => {
  const store = { ...memory(), list: async () => cut() };
  const got = await pausesForAdmin(store);
  assert.equal(got.clear.paused, false);
  assert.match(got.checkFailed, /too many verdicts/i);
  const fine = await pausesForAdmin({ ...memory(), list: async () => [] });
  assert.equal('checkFailed' in fine, false);
});

test('with admins only, verdicts from other people are kept but cannot pause Hedge', async () => {
  const store = memory();
  store.m.set('pause:from', 'admins');
  const readers = [call('wrong'), call('wrong'), call('wrong')];
  assert.equal((await checkEvidence(store, readers, 'clear')).paused, false);
  const p = await checkEvidence(store, [...readers, call('wrong', { admin: true }), call('wrong', { admin: true })], 'clear', 't');
  assert.deepEqual(p, { paused: true, at: 't', reviewed: 2, wrong: 2, budget: 0.03, from: 'admins' });
  assert.match(pauseReason('clear', p), /^Hedge paused itself: project admins marked 2 of the 2 clear calls/);
});

test("with admins only, a reader's Wrong does not hide behind an admin's Right on the same issue", () => {
  const right = call('right', { admin: true });
  const wrong = { ...right, verdict: 'wrong', admin: false };
  assert.deepEqual(counted([right, wrong], 'clear', undefined, 'admins'), [{ wrong: false, budget: 0.03 }]);
  assert.deepEqual(counted([right, wrong], 'clear'), [{ wrong: true, budget: 0.03 }]);
});
