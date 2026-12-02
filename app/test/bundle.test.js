import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { parse } from 'yaml';

// Forge bundles the UI screens only at deploy, so a syntax error or a missing local import
// would first show up there. Bundle every UI resource the manifest names, the way a deploy
// would, and fail here instead.
const root = new URL('../', import.meta.url);
const { resources } = parse(readFileSync(new URL('manifest.yml', root), 'utf8'));
const screens = resources.filter((r) => /\.jsx?$/.test(r.path));

test('the manifest names a screen for every UI resource it uses', () => {
  assert.ok(screens.length >= 5);
});

for (const { key, path } of screens) {
  test(`the ${key} screen bundles`, async () => {
    const out = await build({
      entryPoints: [fileURLToPath(new URL(path, root))],
      bundle: true,
      write: false,
      format: 'esm',
      platform: 'browser',
      jsx: 'automatic',
      logLevel: 'silent',
    });
    assert.deepEqual(out.errors, []);
    assert.ok(out.outputFiles[0].contents.length > 0);
  });
}
