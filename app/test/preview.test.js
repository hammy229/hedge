import { test } from 'node:test';
import assert from 'node:assert/strict';
import { replay, settingsFor } from '../preview/replay.js';
import { start } from '../preview/server.js';

test('the local replay gives the same calls as the CI replay of the sample', () => {
  const r = replay(0.03);
  assert.equal(r.issues.length, 150);
  assert.deepEqual(r.counts, { link: 0, clear: 118, ask: 32 });
  assert.deepEqual(r.missed, ['DEMO-37', 'DEMO-50', 'DEMO-51']);
  const first = r.issues[0];
  assert.equal(first.key, 'DEMO-1');
  assert.equal(first.result.decision, 'ask');
  assert.equal(first.result.issueKey, 'DEMO-1');
  assert.deepEqual(first.result.budgets, { link: 0.03, clear: 0.03 });
  assert.deepEqual(r.issues[49].knownDuplicateOf, [r.issues[49].knownDuplicateOf[0]]);
});

test('the tightest budget catches one more duplicate, and an unknown budget is refused', () => {
  assert.deepEqual(replay(0.02).counts, { link: 0, clear: 105, ask: 45 });
  assert.deepEqual(replay(0.02).missed, ['DEMO-50', 'DEMO-51']);
  assert.throws(() => replay(0.04), /not a budget/);
  assert.throws(() => replay('0.03'), /not a budget/);
});

test('settings list the certified budgets the admin page offers', () => {
  const s = settingsFor(0.03);
  assert.equal(s.clear.budget, 0.03);
  assert.ok(s.clear.options.some((o) => o.alpha === 0.03 && o.certified));
  assert.match(s.link.guarantee, /asks a person/);
});

test('the server serves the page, the shared view code and the API, and nothing else', async () => {
  const server = await start(0);
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const path of ['/', '/app.js', '/style.css', '/src/view.js', '/src/act.js', '/src/evidence.js', '/src/baseline.js']) {
      assert.equal((await fetch(base + path)).status, 200, path);
    }
    const r = await (await fetch(`${base}/data/replay-0.025.json`)).json();
    assert.equal(r.counts.clear, 113);
    assert.equal((await (await fetch(`${base}/data/index.json`)).json()).default, 0.03);
    assert.equal((await fetch(`${base}/data/settings-0.03.json`)).status, 200);
    assert.equal((await fetch(`${base}/data/replay-9.json`)).status, 404);
    for (const path of ['/src/policy.js', '/../package.json', '/preview/server.js', '/%2e%2e/manifest.yml']) {
      assert.equal((await fetch(base + path)).status, 404, path);
    }
  } finally {
    server.close();
  }
});

test('the page names its own icon, so browsers never ask for a missing favicon.ico', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../preview/index.html', import.meta.url), 'utf8');
  const href = html.match(/<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,([^"]+)">/);
  assert.ok(href, 'no SVG icon link');
  const svg = decodeURIComponent(href[1]);
  assert.match(svg, /^<svg xmlns='http:\/\/www\.w3\.org\/2000\/svg' viewBox='0 0 24 24'>/);
  assert.match(svg, /<\/svg>$/);
  assert.equal(svg.match(/<rect /g).length, 9, 'the nine squares of the rail mark');
  assert.equal(svg.match(/<g[ >]/g).length, svg.match(/<\/g>/g).length);
});

test('without scripts the page still states the measured baseline, not a missing one', async () => {
  const { readFile } = await import('node:fs/promises');
  const html = await readFile(new URL('../preview/index.html', import.meta.url), 'utf8');
  assert.doesNotMatch(html, /No LLM baseline yet/);
  const b = (await import('../src/baseline.js')).default;
  const at3 = b.rows.find((r) => r.alpha === 0.03);
  assert.ok(html.includes(`clears ${(at3.agent.coverage[0] * 100).toFixed(1)}% of held-out tickets`));
  assert.ok(html.includes(`Hedge at 3% clears ${(at3.hedge.coverage[0] * 100).toFixed(1)}%`));
});
