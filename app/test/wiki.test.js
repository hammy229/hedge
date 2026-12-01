import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readable } from '../preview/wiki.js';
import { replay } from '../preview/replay.js';

test('headings, emphasis, images and macros lose their wiki markup', () => {
  const raw = 'h6. Overview\nBy default, the _Apply_ button for the *Refine Report* feature is shown:\n!zoom_1.JPG|thumbnail!\n{code:java}\nfoo();\n{code}\nbq. quoted';
  assert.equal(readable(raw), 'Overview\nBy default, the Apply button for the Refine Report feature is shown:\n(image)\n\nfoo();\n\nquoted');
});

test('links keep their text, monospace keeps its content, bullets become dots', () => {
  assert.equal(readable('See [the docs|https://example.com] or [https://x.org].'), 'See the docs or https://x.org.');
  assert.equal(readable('Set {{jira.home}} first'), 'Set jira.home first');
  assert.equal(readable('* one\n** two\n# three'), '• one\n• two\n# three');
});

test('identifiers with underscores or stars inside words are left alone', () => {
  const t = 'Table AO_E8B6CC_REPOSITORY_MAPPING and 2*3*4 and file_name_here';
  assert.equal(readable(t), t);
});

test('empty and missing text stay empty', () => {
  assert.equal(readable(''), '');
  assert.equal(readable(undefined), '');
});

test('the replay shows readable text but triages the raw text, so calls match the app', () => {
  const r = replay(0.03);
  const demo50 = r.issues[49];
  assert.doesNotMatch(demo50.description, /^h6\.|!zoom_1\.JPG/m);
  assert.match(demo50.description, /^Overview/);
  assert.deepEqual(r.counts, { link: 0, clear: 118, ask: 32 });
});

test('a heading needs a space after its marker, so version numbers survive', () => {
  assert.equal(readable('h1.5 release notes'), 'h1.5 release notes');
  assert.equal(readable('h2. Steps'), 'Steps');
});
