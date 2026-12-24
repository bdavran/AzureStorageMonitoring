import { execFile } from 'node:child_process';
import { DiskReading, DiskStatus, Thresholds } from './types';

const COMMAND_TIMEOUT_MS = 30_000;

const WINDOWS_QUERY =
  "Get-CimInstance Win32_LogicalDisk -Filter 'DriveType=3' | " +
  'Select-Object DeviceID,Size,FreeSpace | ConvertTo-Json -Compress';

const VIRTUAL_FILE_SYSTEMS = new Set([
  'autofs',
  'cgroup',
  'cgroup2',
  'devtmpfs',
  'efivarfs',
  'fuse.snapfuse',
  'iso9660',
  'overlay',
  'proc',
  'ramfs',
  'squashfs',
  'sysfs',
  'tmpfs',
]);

function toReading(path: string, totalBytes: number | null, freeBytes: number | null): DiskReading {
  if (totalBytes === null || freeBytes === null || totalBytes <= 0) {
    return { path, totalBytes: null, freeBytes: null, freePercent: null };
  }
  const freePercent = Math.round((freeBytes / totalBytes) * 10_000) / 100;
  return { path, totalBytes, freeBytes, freePercent };
}

export function parseWindowsDisks(json: string): DiskReading[] {
  if (!json.trim()) return [];
  const parsed: unknown = JSON.parse(json);
  const rows = (Array.isArray(parsed) ? parsed : [parsed]) as Array<{
    DeviceID: string;
    Size: number | null;
    FreeSpace: number | null;
  }>;
  return rows.map((row) => toReading(row.DeviceID, row.Size ?? null, row.FreeSpace ?? null));
}

export function parseDf(stdout: string): DiskReading[] {
  const mounts = stdout
    .split('\n')
    .slice(1)
    .map((line) => /^(.+?)\s+(\S+)\s+(\d+)\s+\d+\s+(\d+)\s+\S+\s+(.+)$/.exec(line.trim()))
    .filter((match): match is RegExpExecArray => match !== null)
    .map(([, device, type, total, available, path]) => ({
      device,
      type,
      totalBytes: Number(total) * 1024,
      freeBytes: Number(available) * 1024,
      path,
    }));

  const byDevice = new Map<string, (typeof mounts)[number]>();
  for (const mount of mounts) {
    if (VIRTUAL_FILE_SYSTEMS.has(mount.type) || mount.totalBytes === 0) continue;
    const known = byDevice.get(mount.device);
    if (!known || mount.path.length < known.path.length) byDevice.set(mount.device, mount);
  }

  // An agent running in a container may only see its overlay root.
  const selected = byDevice.size > 0 ? [...byDevice.values()] : mounts.filter((m) => m.path === '/');
  return selected.map((m) => toReading(m.path, m.totalBytes, m.freeBytes));
}

/** df leaves a failing disk out of its table and only mentions it on stderr. */
export function parseDfErrors(stderr: string): DiskReading[] {
  return [...stderr.matchAll(/^df: (.+): Input\/output error$/gm)].map(([, path]) =>
    toReading(path, null, null)
  );
}

interface CommandOutput {
  stdout: string;
  stderr: string;
}

function runCommand(file: string, args: string[], env: NodeJS.ProcessEnv): Promise<CommandOutput> {
  return new Promise((resolve, reject) => {
    execFile(
      file,
      args,
      { encoding: 'utf8', timeout: COMMAND_TIMEOUT_MS, windowsHide: true, env },
      (error, stdout, stderr) => {
        // df exits with an error when a single mount is unreadable but still prints the others.
        if (error && !stdout.trim()) reject(error);
        else resolve({ stdout, stderr });
      }
    );
  });
}

export async function measureDisks(): Promise<DiskReading[]> {
  if (process.platform === 'win32') {
    const args = ['-NoProfile', '-NonInteractive', '-Command', WINDOWS_QUERY];
    return parseWindowsDisks((await runCommand('powershell.exe', args, process.env)).stdout);
  }
  if (process.platform === 'linux') {
    const env = { ...process.env, LC_ALL: 'C' };
    const { stdout, stderr } = await runCommand('df', ['-PT', '-k', '-l'], env);
    return [...parseDf(stdout), ...parseDfErrors(stderr)];
  }
  throw new Error(`Measuring disks is not supported on ${process.platform}.`);
}

export function diskStatus(disk: DiskReading, thresholds: Thresholds): DiskStatus {
  if (disk.freePercent === null) return 'unknown';
  if (disk.freePercent < thresholds.criticalFreePercent) return 'critical';
  if (disk.freePercent < thresholds.warningFreePercent) return 'warning';
  return 'healthy';
}
