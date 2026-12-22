import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LABEL, issueFields, pickIssueType, seedStatus, seedStep } from '../src/seeder.js';

const memory = () => {
  const m = new Map();
  // Like Forge storage, refuse null and undefined values.
  const set = async (k, v) => {
    if (v === null || v === undefined) throw new Error('Provided request body is invalid');
    m.set(k, v);
  };
  return { get: async (k) => m.get(k), set, m };
};

const items = Array.from({ length: 5 }, (_, i) => ({ summary: `issue ${i}`, description: `body ${i}`, duplicateOf: [] }));

function fakeJira({ failOn = () => null, projectId = '10000' } = {}) {
  const created = [];
  const jira = async (path, options) => {
    if (path === '/rest/api/2/project/DEMO') {
      return { id: projectId, issueTypes: [{ id: '3', name: 'Task', subtask: false }, { id: '5', name: 'Sub-task', subtask: true }] };
    }
    if (path === '/rest/api/2/issue' && options?.method === 'POST') {
      const { fields } = JSON.parse(options.body);
      const err = failOn(fields, created.length);
      if (err) throw Object.assign(new Error(err.message ?? err), { jiraBody: err.body ?? null });
      created.push(fields);
      return { key: `DEMO-${created.length}` };
    }
    throw new Error(`Jira returned 404 for ${path}`);
  };
  return { jira, created };
}

test('creates every item in order with the label, then reports done', async () => {
  const { jira, created } = fakeJira();
  const store = memory();
  const out = await seedStep({ jira, store, projectKey: 'demo', items });
  assert.deepEqual(out, { projectKey: 'DEMO', created: 5, total: 5, done: true });
  assert.deepEqual(created.map((f) => f.summary), items.map((i) => i.summary));
  assert.ok(created.every((f) => f.project.id === '10000' && f.issuetype.id === '3' && f.labels[0] === LABEL));
  const again = await seedStep({ jira, store, projectKey: 'DEMO', items });
  assert.equal(again.done, true);
  assert.equal(created.length, 5, 'a finished project is never seeded twice');
});

test('stops at the deadline and resumes where it stopped', async () => {
  const { jira, created } = fakeJira();
  const store = memory();
  let clock = 0;
  const slow = async (path, options) => {
    clock += 1;
    return jira(path, options);
  };
  const realNow = Date.now;
  Date.now = () => clock;
  try {
    const first = await seedStep({ jira: slow, store, projectKey: 'DEMO', items, deadline: 3 });
    assert.equal(first.done, false);
    assert.ok(first.created > 0 && first.created < 5);
    const second = await seedStep({ jira: slow, store, projectKey: 'DEMO', items, deadline: Infinity });
    assert.equal(second.done, true);
  } finally {
    Date.now = realNow;
  }
  assert.deepEqual(created.map((f) => f.summary), items.map((i) => i.summary));
});

test('a project without a Labels field is seeded without the label', async () => {
  const labelsRejected = { message: 'Jira returned 400', body: { errors: { labels: "Field 'labels' cannot be set." } } };
  let calls = 0;
  const { jira, created } = fakeJira({ failOn: (f) => (f.labels && ++calls ? labelsRejected : null) });
  const store = memory();
  const out = await seedStep({ jira, store, projectKey: 'DEMO', items });
  assert.equal(out.done, true);
  assert.equal(created.length, 5);
  assert.ok(created.every((f) => !('labels' in f)));
  assert.equal(calls, 1, 'the label is dropped once and the choice is remembered');
});

test('an error that merely mentions labels in its text does not drop the label', async () => {
  const { jira } = fakeJira({ failOn: () => ({ message: 'Jira returned 400: labels are fine, summary is too long', body: { errors: { summary: 'x' } } }) });
  await assert.rejects(seedStep({ jira, store: memory(), projectKey: 'DEMO', items }), /summary is too long/);
});

test('a second caller holding no lease gets busy and creates nothing', async () => {
  const { jira, created } = fakeJira();
  const store = memory();
  await store.set('seed-lease:DEMO', { owner: 'someone-else', until: Date.now() + 60000 });
  const out = await seedStep({ jira, store, projectKey: 'DEMO', items });
  assert.equal(out.busy, true);
  assert.equal(created.length, 0);
  await store.set('seed-lease:DEMO', { owner: 'someone-else', until: Date.now() - 1 });
  assert.equal((await seedStep({ jira, store, projectKey: 'DEMO', items })).done, true, 'an expired lease is taken over');
  assert.equal(store.m.get('seed-lease:DEMO').owner, null, 'the lease is released');
});

test('progress never moves backwards when another writer got further', async () => {
  const { jira } = fakeJira();
  const store = memory();
  const realSet = store.set;
  let bumped = false;
  store.set = async (k, v) => {
    await realSet(k, v);
    if (!bumped && k === 'seed:DEMO' && v.next === 1) {
      bumped = true;
      await realSet(k, { ...v, next: 3 }); // a stray writer that already made three
    }
  };
  const out = await seedStep({ jira, store, projectKey: 'DEMO', items });
  assert.equal(out.done, true);
  assert.equal(store.m.get('seed:DEMO').next, 5);
});

test('a project created again under the same key is seeded from the start', async () => {
  const store = memory();
  await seedStep({ jira: fakeJira().jira, store, projectKey: 'DEMO', items });
  const again = fakeJira({ projectId: '20000' });
  const out = await seedStep({ jira: again.jira, store, projectKey: 'DEMO', items });
  assert.equal(out.done, true);
  assert.equal(again.created.length, 5);
});

test('any other create error stops the step and keeps the progress', async () => {
  const { jira } = fakeJira({ failOn: (f, n) => (n === 2 ? 'Jira returned 403' : null) });
  const store = memory();
  await assert.rejects(seedStep({ jira, store, projectKey: 'DEMO', items }), /403/);
  assert.deepEqual(await seedStatus(store, 'DEMO'), { projectKey: 'DEMO', created: 2, total: 150, done: false });
  assert.equal(store.m.get('seed-lease:DEMO').owner, null, 'a failed step still releases its lease');
});

test('bad project keys and projects without a usable type are refused', async () => {
  const { jira } = fakeJira();
  for (const projectKey of ['', 'D', '1ABC', 'DE MO', 'DEMO/../x', undefined]) {
    await assert.rejects(seedStep({ jira, store: memory(), projectKey, items }), /project key/);
  }
  await assert.rejects(seedStep({ jira, store: memory(), projectKey: 'NOPE', items }), /404/);
  const onlySubtasks = async () => ({ id: '1', issueTypes: [{ id: '5', name: 'Sub-task', subtask: true }] });
  await assert.rejects(seedStep({ jira: onlySubtasks, store: memory(), projectKey: 'DEMO', items }), /no issue type/);
});

test('issue type preference is Bug, then Task, then Story, then any standard type', () => {
  const t = (name, subtask = false) => ({ id: name, name, subtask });
  assert.equal(pickIssueType([t('Story'), t('Task'), t('Bug')]).name, 'Bug');
  assert.equal(pickIssueType([t('Story'), t('Task')]).name, 'Task');
  assert.equal(pickIssueType([t('Epic'), t('Story')]).name, 'Story');
  assert.equal(pickIssueType([t('Sub-task', true), t('Epic')]).name, 'Epic');
  assert.equal(pickIssueType([t('Sub-task', true)]), null);
  assert.equal(pickIssueType(undefined), null);
});

test('fields carry the summary and the plain-text description that v2 scores', () => {
  const f = issueFields({ summary: 's', description: 'd' }, 7, 3);
  assert.deepEqual(f, { project: { id: '7' }, issuetype: { id: '3' }, summary: 's', description: 'd', labels: [LABEL] });
  assert.ok(!('labels' in issueFields({ summary: 's', description: 'd' }, 7, 3, false)));
});

test('seeder errors carry the parsed body and a short single-line message', async () => {
  const { jiraError } = await import('../src/index.js');
  const res = (status, text) => ({ status, text: async () => text });
  const labels = await jiraError(res(400, '{"errors":\n{"labels":"Field \'labels\' cannot be set."}}'));
  assert.equal(labels.message, 'Jira returned 400: {"errors": {"labels":"Field \'labels\' cannot be set."}}');
  assert.deepEqual(labels.jiraBody, { errors: { labels: "Field 'labels' cannot be set." } });
  assert.equal((await jiraError(res(500, 'x'.repeat(1000)))).message.length, 'Jira returned 500: '.length + 200);
  assert.equal((await jiraError(res(404, ''))).message, 'Jira returned 404');
  const gone = await jiraError({ status: 502, text: async () => { throw new Error('gone'); } });
  assert.equal(gone.message, 'Jira returned 502');
  assert.equal(gone.jiraBody, null);
});

test('seeding counts as running only while a lease is held', async () => {
  const { seedingNow } = await import('../src/seeder.js');
  const m = new Map();
  const store = { get: async (k) => m.get(k) };
  assert.equal(await seedingNow(store, 'DEMO', 1000), false);
  m.set('seed-lease:DEMO', { owner: 'a', until: 2000 });
  assert.equal(await seedingNow(store, 'DEMO', 1000), true);
  assert.equal(await seedingNow(store, 'DEMO', 3000), false);
  m.set('seed-lease:DEMO', null);
  assert.equal(await seedingNow(store, 'DEMO', 1000), false);
  assert.equal(await seedingNow({ get: async () => { throw new Error('down'); } }, 'DEMO'), false);
});

test('a project that does not exist or cannot be opened is named in plain words', async () => {
  const store = memory();
  const jira = async () => {
    const e = new Error('Jira returned 404: {"errorMessages":["No project could be found with key \'NOPE\'."],"errors":{}}');
    e.status = 404;
    throw e;
  };
  await assert.rejects(seedStep({ jira, store, projectKey: 'nope', items: [] }), {
    message: 'There is no project NOPE that you can open. Create it first, then add the sample issues.',
  });
});

test('saved progress for a project created again under the same key does not mark the new one done', async () => {
  const store = memory();
  await seedStep({ jira: fakeJira().jira, store, projectKey: 'DEMO', items });
  assert.equal((await seedStatus(store, 'DEMO', 5, async () => '10000')).done, true);
  assert.deepEqual(await seedStatus(store, 'DEMO', 5, async () => '20000'), { projectKey: 'DEMO', created: 0, total: 5, done: false });
  // A failed read shows what was saved; the button press checks the project again.
  assert.equal((await seedStatus(store, 'DEMO', 5, async () => { throw new Error('down'); })).created, 5);
});

test('the trigger stays out for a while after seeding, and Continue can start at once', async () => {
  const { SETTLE_MS, seedingNow } = await import('../src/seeder.js');
  const store = memory();
  const stopAt = (n) => ({ failOn: (_f, i) => (i === n ? 'Jira returned 500' : null) });
  await assert.rejects(seedStep({ jira: fakeJira(stopAt(2)).jira, store, projectKey: 'DEMO', items }));
  const now = Date.now();
  assert.equal(await seedingNow(store, 'DEMO', now), true);
  assert.equal(await seedingNow(store, 'DEMO', now + SETTLE_MS + 1000), false);
  const out = await seedStep({ jira: fakeJira().jira, store, projectKey: 'DEMO', items });
  assert.equal(out.busy, undefined);
  assert.equal(out.done, true);
});
