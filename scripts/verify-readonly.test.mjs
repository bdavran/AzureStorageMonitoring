import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkScopes, findViolations } from './verify-readonly.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const scan = (text) => findViolations([{ path: 'a.ts', text }]);

function productionSources(dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return productionSources(full);
    if (!/\.tsx?$/.test(entry.name) || /\.test\.tsx?$/.test(entry.name)) return [];
    return [{ path: path.relative(root, full), text: fs.readFileSync(full, 'utf8') }];
  });
}

for (const text of [
  'fs.rmSync(p)',
  'await fs.promises.unlink(p)',
  'fs.promises.rm(p, { recursive: true })',
  "import { unlink as u } from 'node:fs/promises'",
  "fetch(u, { method: 'DELETE' })",
  'fetch(u, { method: "POST" })',
  'exec("Remove-Item C:\\\\x")',
  "exec('rm -rf /x')",
]) {
  test(`rejects ${text}`, () => assert.equal(scan(text).length, 1));
}

test('allows renaming and reading', () => {
  assert.deepEqual(scan('fs.renameSync(a, b); fs.promises.opendir(c); confirm("x")'), []);
});

test('accepts exactly the two read scopes', () => {
  assert.deepEqual(checkScopes({ scopes: ['vso.build', 'vso.agentpools'] }), []);
});

test('reports both the extra and the missing scope', () => {
  assert.equal(checkScopes({ scopes: ['vso.build_execute', 'vso.agentpools'] }).length, 2);
});

test('production code never deletes and never sends write requests', () => {
  const files = [
    ...productionSources(path.join(root, 'tasks')).filter((f) => !f.path.includes('node_modules')),
    ...productionSources(path.join(root, 'hub', 'src')),
  ];
  assert.ok(files.length > 0, 'no source files found');
  assert.deepEqual(findViolations(files), []);
});

test('the manifest asks only for read scopes', () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vss-extension.json'), 'utf8'));
  assert.deepEqual(checkScopes(manifest), []);
});
