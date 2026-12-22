// Tickets the retriever cannot read. It indexes ASCII words, so a ticket in Japanese matched
// nothing and was cleared as new at every budget, even when it copied one word for word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import seed from '../src/seed.js';
import policies from '../src/policy.js';
import { activePolicies } from '../src/settings.js';
import { readable } from '../src/text.js';
import { triage } from '../src/triage.js';

const { cases } = JSON.parse(readFileSync(new URL('../../fixtures/readable.json', import.meta.url), 'utf8'));
const T0 = Date.parse('2026-12-01T00:00:00Z');
const issue = (i, summary, description) => ({
  key: `DEMO-${i + 1}`,
  fields: { summary, description, created: new Date(T0 + i * 2000).toISOString().replace('Z', '+0000') },
});
const history = seed.issues.map((s, i) => issue(i, s.summary, s.description));

test('the shared readable cases match Python', () => {
  assert.ok(cases.length > 0);
  for (const c of cases) assert.equal(readable(c.text), c.readable, c.name);
});

test('a ticket the retriever cannot read goes to a person at every budget', () => {
  for (const { alpha } of policies.clear.budgets) {
    const active = activePolicies(policies, { link: policies.link.alpha, clear: alpha });
    for (const c of cases.filter((x) => !x.readable)) {
      const [summary, description] = c.text.split('\n');
      const out = triage({
        issue: issue(151, summary, description),
        window: [...history, issue(150, summary, description)],
        projectKeys: ['DEMO'],
        policies: active,
      });
      assert.equal(out.decision, 'ask', `${c.name} at ${alpha}`);
      assert.match(out.reason, /reads English|repeats the text/, c.name);
      assert.equal(out.clearScore, null, 'the budget preview must not count it as clearable');
    }
  }
});

test('a readable new ticket with the same history is still cleared', () => {
  const active = activePolicies(policies, { link: policies.link.alpha, clear: 0.03 });
  const out = triage({
    issue: issue(150, 'Zebra export to parquet ignores nullable columns', 'The writer drops every nullable column.'),
    window: history,
    projectKeys: ['DEMO'],
    policies: active,
  });
  assert.equal(out.decision, 'clear');
});
