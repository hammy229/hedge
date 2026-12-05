import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ADMIN_MODULE, GADGET_MODULE, QUEUE_MODULE, handlers } from '../src/resolver.js';
import { listQueue } from '../src/index.js';
import policies from '../src/policy.js';

test('only the admin page may move the dial', async () => {
  for (const moduleKey of ['hedge-panel', undefined, 'hedge-admin ']) {
    await assert.rejects(
      handlers.setBudget({ payload: { action: 'clear', alpha: 0.05 }, context: { moduleKey } }),
      /admin page/,
    );
  }
  assert.equal(ADMIN_MODULE, 'hedge-admin');
});

test('unreachable storage keeps the default budget on the dial but closes the gate, since Hedge may be paused', async () => {
  const s = await handlers.settings({ context: { moduleKey: ADMIN_MODULE } });
  assert.equal(s.clear.budget, policies.clear.alpha);
  assert.ok(s.clear.options.some((o) => o.isDefault && o.certified));
  assert.match(s.clear.guarantee, /could not read whether it is paused/);
  assert.match(s.link.guarantee, /Every ticket goes to a person/);
  assert.equal(s.clear.minWindow, policies.clear.minWindow);
});

test('the panel refuses a context without an issue key', async () => {
  const out = await handlers.triage({ context: {} });
  assert.match(out.error, /PROJ-123/);
});

test('only the admin page may read the decision log', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    assert.throws(() => handlers.log({ context }), /admin page/);
  }
  assert.throws(() => handlers.log(), /admin page/);
});

test('only the admin page may add sample data', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    assert.throws(() => handlers.seed({ payload: { projectKey: 'DEMO' }, context }), /admin page/);
    assert.throws(() => handlers.seedStatus({ payload: { projectKey: 'DEMO' }, context }), /admin page/);
  }
});

test('only the admin page may switch acting on new issues', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    await assert.rejects(handlers.setAutoAct({ payload: { on: true }, context }), /admin page/);
  }
  await assert.rejects(handlers.setAutoAct(), /admin page/);
});

test('a verdict needs an issue from Jira context, and only the admin page reads the summary', async () => {
  for (const context of [{}, { extension: {} }, undefined]) {
    await assert.rejects(handlers.feedback({ payload: { verdict: 'wrong' }, context }), /from an issue/);
  }
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    await assert.rejects(handlers.feedbackSummary({ context }), /admin page/);
  }
});

test('only the admin page may change which projects Hedge acts in', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    await assert.rejects(handlers.setActProjects({ payload: { text: 'DEMO' }, context }), /admin page/);
    await assert.rejects(handlers.actProjects({ context }), /admin page/);
  }
  await assert.rejects(handlers.setActProjects(), /admin page/);
});

test('only the admin page may read pauses or resume Hedge', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    await assert.rejects(handlers.pauses({ context }), /admin page/);
    await assert.rejects(handlers.resume({ payload: { action: 'clear' }, context }), /admin page/);
  }
  await assert.rejects(handlers.resume(), /admin page/);
});

test('an answer needs an issue from Jira context, and only the admin page reads the counts', async () => {
  await assert.rejects(handlers.answer({ payload: { answer: 'new' }, context: {} }), /from an issue/);
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    assert.throws(() => handlers.answerSummary({ context }), /admin page/);
  }
});

test('only the admin page may count the queue', () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    assert.throws(() => handlers.queue({ context }), /admin page/);
  }
});

const queuePage = { moduleKey: QUEUE_MODULE, extension: { project: { key: 'DEMO' } } };

test('the queue opens only on its project page', async () => {
  for (const context of [{ ...queuePage, moduleKey: 'hedge-panel' }, { moduleKey: QUEUE_MODULE }, {}, undefined]) {
    await assert.rejects(handlers.waiting({ context }), /project page/);
    await assert.rejects(handlers.compare({ payload: { issueKey: 'DEMO-1' }, context }), /project page/);
    await assert.rejects(handlers.answerQueued({ payload: { issueKey: 'DEMO-1', answer: 'new' }, context }), /project page/);
  }
});

test('the queue page cannot name a ticket from another project', async () => {
  for (const issueKey of ['HR-1', 'DEMO2-1', 'DEMO-1/../HR-1', undefined]) {
    await assert.rejects(handlers.compare({ payload: { issueKey }, context: queuePage }), /not in this project/);
    await assert.rejects(handlers.answerQueued({ payload: { issueKey, answer: 'new' }, context: queuePage }), /not in this project/);
  }
});

test('the queue tool says so when it cannot read, instead of listing nothing', async () => {
  const bad = await listQueue({ projectKey: 'DEMO" OR project = HR' });
  assert.match(bad.error, /must look like PROJ/);
  assert.equal(bad.tickets, undefined);
  assert.match((await listQueue()).error, /could not be read/);
});

test('only the admin page may read the budget preview', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    await assert.rejects(handlers.whatIf({ context }), /admin page/);
  }
});

test('only the admin page may rewrite stored entries', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    await assert.rejects(handlers.forget({ context }), /admin page/);
  }
});

test('only the dashboard gadget may read a queue through the gadget handler', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, { moduleKey: QUEUE_MODULE }, {}, undefined]) {
    await assert.rejects(handlers.gadget({ payload: { projectKey: 'DEMO' }, context }), /dashboard gadget/);
  }
  assert.equal(GADGET_MODULE, 'hedge-gadget');
});

test('a gadget with no project key is told to configure itself, without reading Jira', async () => {
  for (const extension of [{}, { gadgetConfiguration: { projectKey: 'not a key!' } }]) {
    assert.deepEqual(await handlers.gadget({ context: { moduleKey: GADGET_MODULE, extension } }), { configured: false });
  }
});

test('only the gadget may check a project key, and a malformed one never reaches Jira', async () => {
  for (const moduleKey of ['hedge-panel', undefined, 'hedge-admin']) {
    await assert.rejects(handlers.gadgetProject({ payload: { projectKey: 'DEMO' }, context: { moduleKey } }), /dashboard gadget/);
  }
  const out = await handlers.gadgetProject({ payload: { projectKey: 'not a key!' }, context: { moduleKey: GADGET_MODULE } });
  assert.equal(out.ok, false);
  assert.match(out.error, /looks like DEMO/);
});

test('the budgets and the acting switch are read only from the admin page', async () => {
  for (const moduleKey of ['hedge-panel', 'hedge-queue', 'hedge-gadget', undefined]) {
    await assert.rejects(handlers.settings({ context: { moduleKey } }), /admin page/);
    await assert.rejects(handlers.autoAct({ context: { moduleKey } }), /admin page/);
  }
  assert.equal(await handlers.autoAct({ context: { moduleKey: ADMIN_MODULE } }), false);
});

test('only the admin page may read or change whose verdicts can pause Hedge', async () => {
  for (const context of [{ moduleKey: 'hedge-panel' }, {}, undefined]) {
    await assert.rejects(handlers.pauseFrom({ context }), /admin page/);
    await assert.rejects(handlers.setPauseFrom({ payload: { from: 'admins' }, context }), /admin page/);
  }
});
