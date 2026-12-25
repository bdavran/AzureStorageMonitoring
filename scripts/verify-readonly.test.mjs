import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { checkScopes, findCollectorViolations, findPageViolations, findWriteRequests } from './verify-readonly.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sources(dir, wanted) {
  return fs.readdirSync(path.join(root, dir), { withFileTypes: true, recursive: true }).flatMap((entry) => {
    const file = path.relative(root, path.join(entry.parentPath, entry.name)).split(path.sep).join('/');
    return entry.isFile() && wanted(file) ? [{ path: file, text: fs.readFileSync(path.join(root, file), 'utf8') }] : [];
  });
}
const collector = sources('collector', (f) => f.endsWith('.ps1') && !f.includes('/tests/'));
const page = sources('hub/src', (f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f) && !f.includes('/dev/'));

for (const text of [
  'Remove-Item C:\\x',
  '[IO.File]::Delete($p)',
  'Get-ChildItem | rm -Recurse',
  'Invoke-Command -ComputerName $s { }',
  'New-PSSession $s',
  'Invoke-CimMethod -Name Create',
  'Set-CimInstance $d',
  'Restart-Computer $s',
  'Invoke-Expression $x',
  '$name.ToUpper()',
  'Write-Host "bo\u015f"',
]) {
  test(`collector: rejects ${text}`, () => assert.equal(findCollectorViolations([{ path: 'a', text }]).length, 1));
}

for (const text of ["fetch(u, { method: 'DELETE' })", 'fetch(u, { method: "post" })', 'manager.setValue(k, v)', 'manager.deleteDocument(c, d)']) {
  test(`page: rejects ${text}`, () => assert.equal(findPageViolations([{ path: 'a', text }]).length, 1));
}

test('allows reading', () => {
  assert.deepEqual(findCollectorViolations([{ path: 'a', text: 'Get-CimInstance Win32_LogicalDisk; $shell.BeginStop($null, $null); $x.ToUpperInvariant()' }]), []);
  assert.deepEqual(findPageViolations([{ path: 'a', text: 'manager.getDocuments(c); setData(x)' }]), []);
});

test('the collector reads only, and runs one kind of command against servers', () => {
  assert.ok(collector.length >= 6, 'collector sources not found');
  assert.deepEqual(findCollectorViolations(collector), []);
  assert.deepEqual(collector.filter((f) => /-(?:ComputerName|CimSession)\b/.test(f.text)).map((f) => f.path), ['collector/lib/Disks.ps1']);
});

test('the collector writes only to the data store of this extension', () => {
  assert.deepEqual(findWriteRequests(collector), ['collector/lib/AzureDevOps.ps1: Put']);
  const callers = collector.flatMap((f) => f.text.match(/^.*-PutBody\b.*$/gm) ?? []);
  assert.equal(callers.length, 1);
  assert.match(callers[0], /\$CollectionUrl\/\$script:DocumentsPath/);
});

test('the page writes nothing but a request to measure', () => {
  assert.ok(page.length > 0, 'page sources not found');
  assert.deepEqual(findPageViolations(page), ['hub/src/services/store.ts: write request']);
  const writes = page.flatMap((f) => f.text.match(/^.*\.(?:set|create|update|delete)(?:Value|Documents?)\b.*$/gim) ?? []);
  assert.equal(writes.length, 1);
  assert.match(writes[0], /setDocument\(COLLECTION, \{ id: REQUEST_ID, __etag: -1, requestId \}/);
});

test('the page appears once, in the collection settings', () => {
  const { contributions } = JSON.parse(fs.readFileSync(path.join(root, 'vss-extension.json'), 'utf8'));
  assert.deepEqual(contributions.map((c) => c.targets), [['ms.vss-web.collection-admin-hub-group']]);
});

test('Linux servers only receive the df command', () => {
  assert.deepEqual(collector.filter((f) => /Diagnostics\.Process/.test(f.text)).map((f) => f.path), ['collector/lib/Linux.ps1']);
  const { text } = collector.find((f) => f.path === 'collector/lib/Linux.ps1');
  assert.match(text, /LinuxDiskCommand = 'env LC_ALL=C df -kPl(?: -x \w+)+'/);
});

test('the manifest asks for nothing but its own data', () => {
  assert.deepEqual(checkScopes({ scopes: ['vso.build'] }), ['unexpected scope vso.build']);
  assert.deepEqual(checkScopes(JSON.parse(fs.readFileSync(path.join(root, 'vss-extension.json'), 'utf8'))), []);
});

test('sends servers nothing but the disk query', () => {
  const text = collector.find((f) => f.path === 'collector/lib/Disks.ps1').text;
  const commands = [...text.matchAll(/([A-Z]\w+-\w+)[^\n|]*-(?:ComputerName|CimSession)\b/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(commands)].sort(), ['Get-CimInstance', 'New-CimSession']);
  const classes = [...text.matchAll(/-ClassName\s+(\S+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(classes)], ['Win32_LogicalDisk']);
});
