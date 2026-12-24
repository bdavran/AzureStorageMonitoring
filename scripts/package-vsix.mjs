/**
 * Builds dist/<publisher>.storagekeeper-monitor-<version>.vsix.
 * Usage: node scripts/package-vsix.mjs [--publisher <id>]
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, '.vsix-stage');
const output = path.join(root, 'dist');
const taskPath = path.join('tasks', 'StorageKeeperMonitorTask');

const flag = process.argv.indexOf('--publisher');
const publisher = flag >= 0 ? process.argv[flag + 1] : undefined;
if (flag >= 0 && !/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(publisher ?? '')) {
  throw new Error('--publisher needs a publisher id, for example --publisher my-company');
}

function run(command, args, cwd) {
  // npm and npx are .cmd files on Windows and need a shell there.
  execFileSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });
}

function copy(relativePath) {
  fs.cpSync(path.join(root, relativePath), path.join(stage, relativePath), { recursive: true });
}

try {
  // tsc leaves output of removed source files behind; do not ship it.
  fs.rmSync(path.join(root, taskPath, 'dist'), { recursive: true, force: true });
  run('npm', ['run', 'build'], root);

  fs.rmSync(stage, { recursive: true, force: true });
  for (const item of [
    'overview.md',
    'static',
    path.join('dist', 'hub'),
    path.join(taskPath, 'task.json'),
    path.join(taskPath, 'icon.png'),
    path.join(taskPath, 'package.json'),
    path.join(taskPath, 'package-lock.json'),
    path.join(taskPath, 'dist'),
  ]) {
    copy(item);
  }
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vss-extension.json'), 'utf8'));
  if (publisher) manifest.publisher = publisher;
  fs.writeFileSync(path.join(stage, 'vss-extension.json'), JSON.stringify(manifest, null, 2));

  run('npm', ['ci', '--omit=dev', '--no-audit', '--no-fund'], path.join(stage, taskPath));
  run(
    'npx',
    ['--yes', 'tfx-cli@0.17', 'extension', 'create', '--manifest-globs', 'vss-extension.json', '--output-path', '../dist'],
    stage
  );
  console.log(`Package written to ${output}`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
