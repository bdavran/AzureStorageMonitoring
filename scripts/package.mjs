/**
 * Builds both parts of a release into dist/:
 *   storagekeeper.storagekeeper-monitor-<version>.vsix   the page in Azure DevOps
 *   storage-monitor-collector-<version>.zip              the script for the management server
 * Needs pwsh for the zip file.
 */
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const stage = path.join(root, '.vsix-stage');
const output = path.join(root, 'dist');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'vss-extension.json'), 'utf8'));

function run(command, args, cwd) {
  // npm and npx are .cmd files on Windows and need a shell there.
  execFileSync(command, args, { cwd, stdio: 'inherit', shell: process.platform === 'win32' && command !== 'pwsh' });
}

function packageExtension() {
  const dir = path.join(stage, 'extension');
  for (const item of ['overview.md', 'vss-extension.json', 'static', path.join('dist', 'hub')]) {
    fs.cpSync(path.join(root, item), path.join(dir, item), { recursive: true });
  }
  run('npx', ['--yes', 'tfx-cli@0.17', 'extension', 'create', '--manifest-globs', 'vss-extension.json', '--output-path', output], dir);
}

function packageCollector() {
  const dir = path.join(stage, 'StorageMonitor');
  const source = path.join(root, 'collector');
  const files = ['StorageMonitor.ps1', 'Install-Task.ps1', 'config.sample.json', ...fs.readdirSync(path.join(source, 'lib')).map((f) => `lib/${f}`)];
  fs.mkdirSync(path.join(dir, 'lib'), { recursive: true });
  for (const file of files) {
    // Notepad on older Windows Server versions needs CRLF.
    const text = fs.readFileSync(path.join(source, file), 'utf8').replace(/\r?\n/g, '\r\n');
    fs.writeFileSync(path.join(dir, file), text);
  }
  const zip = path.join(output, `storage-monitor-collector-${manifest.version}.zip`);
  run('pwsh', ['-NoProfile', '-Command', `Compress-Archive -Path '${dir}' -DestinationPath '${zip}' -Force`], root);
}

try {
  fs.rmSync(stage, { recursive: true, force: true });
  run('npm', ['run', 'build'], root);
  packageExtension();
  packageCollector();
  console.log(`Packages written to ${output}`);
} finally {
  fs.rmSync(stage, { recursive: true, force: true });
}
