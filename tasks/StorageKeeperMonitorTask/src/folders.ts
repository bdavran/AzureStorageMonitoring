import * as fs from 'node:fs';
import * as path from 'node:path';
import { FolderSnapshot, SizedPath } from './types';

const DUMP_EXTENSIONS = new Set(['.trx', '.dmp', '.hdmp', '.mdmp', '.coverage', '.diag']);
const TOP_COUNT = 10;
/** _work has one folder per pipeline, so all of them are worth showing. */
const WORK_SUBFOLDER_COUNT = 200;
const PARALLEL_DIRECTORIES = 16;
const PARALLEL_FILES = 64;

export interface FolderScanOptions {
  logPaths: string[];
  workFolder: string;
  includeWorkFolder: boolean;
  includeDumps: boolean;
  dumpPaths: string[];
  /** Epoch milliseconds at which scanning stops, whatever the file system is doing. */
  deadlineMs: number;
  opendir?: typeof fs.promises.opendir;
}

interface FileInfo {
  /** Relative to the scanned root */
  path: string;
  sizeBytes: number;
  modifiedMs: number;
}

interface WalkResult {
  rootOpened: boolean;
  missing: boolean;
  unreadableCount: number;
  timedOut: boolean;
}

const errorCode = (error: unknown) => (error as NodeJS.ErrnoException | undefined)?.code;

export function expandPath(raw: string, env: NodeJS.ProcessEnv): string {
  return raw
    .replace(/%([^%]+)%/g, (match, name: string) => env[name] ?? match)
    .replace(
      /\$\(([^)]+)\)/g,
      (match, name: string) => env[name.replace(/\./g, '_').toUpperCase()] ?? match
    );
}

function resolveFolder(raw: string): string {
  const expanded = expandPath(raw, process.env);
  // "D:" alone means the current directory of that drive on Windows.
  return path.resolve(/^[A-Za-z]:$/.test(expanded) ? `${expanded}\\` : expanded);
}

function isInside(parent: string, child: string): boolean {
  const relative = path.relative(parent, child);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/** Collects the totals of one FolderSnapshot while the tree is walked. */
class FolderTotals {
  private sizeBytes = 0;
  private fileCount = 0;
  private oldestMs = Infinity;
  private newestMs = -Infinity;
  private readonly subfolders = new Map<string, number>();
  private topFiles: SizedPath[] = [];

  constructor(
    private readonly kind: FolderSnapshot['kind'],
    private readonly root: string
  ) {}

  add(file: FileInfo): void {
    this.sizeBytes += file.sizeBytes;
    this.fileCount += 1;
    this.oldestMs = Math.min(this.oldestMs, file.modifiedMs);
    this.newestMs = Math.max(this.newestMs, file.modifiedMs);

    const separator = file.path.indexOf(path.sep);
    if (separator > 0) {
      const name = file.path.slice(0, separator);
      this.subfolders.set(name, (this.subfolders.get(name) ?? 0) + file.sizeBytes);
    }

    const smallest = this.topFiles[TOP_COUNT - 1];
    if (!smallest || file.sizeBytes > smallest.sizeBytes) {
      this.topFiles.push({ path: file.path, sizeBytes: file.sizeBytes });
      this.topFiles.sort((a, b) => b.sizeBytes - a.sizeBytes);
      this.topFiles = this.topFiles.slice(0, TOP_COUNT);
    }
  }

  toSnapshot(walk: WalkResult): FolderSnapshot {
    const isoOrNull = (ms: number) => (Number.isFinite(ms) ? new Date(ms).toISOString() : null);
    return {
      kind: this.kind,
      path: this.root,
      sizeBytes: walk.rootOpened ? this.sizeBytes : null,
      fileCount: walk.rootOpened ? this.fileCount : null,
      oldestFileAt: isoOrNull(this.oldestMs),
      newestFileAt: isoOrNull(this.newestMs),
      topSubfolders: [...this.subfolders]
        .map(([name, sizeBytes]) => ({ path: name, sizeBytes }))
        .sort((a, b) => b.sizeBytes - a.sizeBytes)
        .slice(0, this.kind === 'work' ? WORK_SUBFOLDER_COUNT : TOP_COUNT),
      topFiles: this.topFiles,
      unreadableCount: walk.unreadableCount,
      incomplete: walk.timedOut || walk.unreadableCount > 0,
      missing: walk.missing,
    };
  }
}

async function walkTree(
  root: string,
  options: FolderScanOptions,
  onFile: (file: FileInfo) => void
): Promise<WalkResult> {
  const opendir = options.opendir ?? fs.promises.opendir;
  const result: WalkResult = { rootOpened: false, missing: false, unreadableCount: 0, timedOut: false };
  const remainingMs = options.deadlineMs - Date.now();
  if (remainingMs <= 0) return { ...result, timedOut: true };

  // Set at the time limit. Calls still waiting for the file system must not touch the result then.
  let stopped = false;

  const readFile = async (fullPath: string): Promise<void> => {
    try {
      const stat = await fs.promises.lstat(fullPath);
      if (stopped) return;
      onFile({ path: path.relative(root, fullPath), sizeBytes: stat.size, modifiedMs: stat.mtimeMs });
    } catch (error) {
      if (!stopped && errorCode(error) !== 'ENOENT') result.unreadableCount += 1;
    }
  };

  const readDirectory = async (directory: string): Promise<string[]> => {
    const children: string[] = [];
    let files: string[] = [];
    try {
      const handle = await opendir(directory);
      if (directory === root && !stopped) result.rootOpened = true;
      for await (const entry of handle) {
        if (stopped) return [];
        const fullPath = path.join(directory, entry.name);
        if (entry.isDirectory()) children.push(fullPath);
        else if (entry.isFile()) files.push(fullPath);
        if (files.length === PARALLEL_FILES) {
          await Promise.all(files.map(readFile));
          files = [];
        }
      }
      await Promise.all(files.map(readFile));
    } catch (error) {
      if (stopped) return [];
      if (errorCode(error) !== 'ENOENT') result.unreadableCount += 1;
      else if (directory === root) result.missing = true;
    }
    return children;
  };

  const walk = async (): Promise<void> => {
    const pending = [root];
    while (pending.length > 0 && !stopped) {
      const batch = pending.splice(-PARALLEL_DIRECTORIES);
      for (const children of await Promise.all(batch.map(readDirectory))) pending.push(...children);
    }
  };

  let timer: NodeJS.Timeout | undefined;
  const timeLimit = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      stopped = true;
      result.timedOut = true;
      resolve();
    }, remainingMs);
  });
  await Promise.race([walk(), timeLimit]);
  clearTimeout(timer);
  return result;
}

export async function scanFolders(options: FolderScanOptions): Promise<FolderSnapshot[]> {
  const isDump = (file: FileInfo) => DUMP_EXTENSIONS.has(path.extname(file.path).toLowerCase());
  const folders: FolderSnapshot[] = [];

  for (const raw of options.logPaths) {
    const root = resolveFolder(raw);
    const totals = new FolderTotals('log', root);
    folders.push(totals.toSnapshot(await walkTree(root, options, (file) => totals.add(file))));
  }

  const workFolder = path.resolve(options.workFolder);
  if (options.includeWorkFolder || options.includeDumps) {
    const work = new FolderTotals('work', workFolder);
    const dumps = new FolderTotals('dump', workFolder);
    const walk = await walkTree(workFolder, options, (file) => {
      work.add(file);
      if (isDump(file)) dumps.add(file);
    });
    if (options.includeWorkFolder) folders.push(work.toSnapshot(walk));
    if (options.includeDumps) folders.push(dumps.toSnapshot(walk));
  }

  if (options.includeDumps) {
    const roots = [...new Set(options.dumpPaths.map(resolveFolder))];
    const separateRoots = roots.filter(
      (root) =>
        !isInside(workFolder, root) && !roots.some((other) => other !== root && isInside(other, root))
    );
    for (const root of separateRoots) {
      const totals = new FolderTotals('dump', root);
      const walk = await walkTree(root, options, (file) => {
        if (isDump(file)) totals.add(file);
      });
      folders.push(totals.toSnapshot(walk));
    }
  }
  return folders;
}
