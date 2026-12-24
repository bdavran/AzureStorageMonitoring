import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { expandPath, FolderScanOptions, scanFolders } from './folders';

let root: string;

function write(relative: string, size: number, modified = '2026-12-01T00:00:00.000Z'): void {
  const file = path.join(root, relative);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(size));
  fs.utimesSync(file, new Date(modified), new Date(modified));
}

const scan = (overrides: Partial<FolderScanOptions>) =>
  scanFolders({
    logPaths: [],
    workFolder: path.join(root, '_work'),
    includeWorkFolder: false,
    includeDumps: false,
    dumpPaths: [],
    deadlineMs: Date.now() + 10_000,
    ...overrides,
  });

function failingOpendir(target: string, failure: () => Promise<never>): typeof fs.promises.opendir {
  return ((dir: string) =>
    path.resolve(dir) === target ? failure() : fs.promises.opendir(dir)) as typeof fs.promises.opendir;
}
const denied = () => Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' }));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-folders-'));
});

describe('scanFolders', () => {
  it('measures size, count, age and the largest files of a folder', async () => {
    write('logs/a.log', 100, '2026-10-01T00:00:00.000Z');
    write('logs/app/big.log', 300);
    write('logs/app/old/c.log', 200, '2026-12-20T00:00:00.000Z');
    const [log] = await scan({ logPaths: [path.join(root, 'logs')] });
    expect(log).toEqual({
      kind: 'log',
      path: path.join(root, 'logs'),
      sizeBytes: 600,
      fileCount: 3,
      oldestFileAt: '2026-10-01T00:00:00.000Z',
      newestFileAt: '2026-12-20T00:00:00.000Z',
      topSubfolders: [{ path: 'app', sizeBytes: 500 }],
      topFiles: [
        { path: path.join('app', 'big.log'), sizeBytes: 300 },
        { path: path.join('app', 'old', 'c.log'), sizeBytes: 200 },
        { path: 'a.log', sizeBytes: 100 },
      ],
      unreadableCount: 0,
      incomplete: false,
      missing: false,
    });
  });

  it('lists the ten largest subfolders and files', async () => {
    for (let i = 1; i <= 12; i++) write(`logs/dir${i}/f.log`, i);
    const [log] = await scan({ logPaths: [path.join(root, 'logs')] });
    expect(log.topSubfolders.map((s) => s.sizeBytes)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
    expect(log.topFiles).toHaveLength(10);
  });

  it('lists every folder below _work', async () => {
    for (let i = 1; i <= 12; i++) write(`_work/${i}/f`, i);
    const [work] = await scan({ includeWorkFolder: true });
    expect(work.kind).toBe('work');
    expect(work.topSubfolders).toHaveLength(12);
  });

  it('reports an empty folder as zero bytes, not as unknown', async () => {
    fs.mkdirSync(path.join(root, 'logs'));
    const [log] = await scan({ logPaths: [path.join(root, 'logs')] });
    expect(log).toMatchObject({ sizeBytes: 0, fileCount: 0, oldestFileAt: null, incomplete: false });
  });

  it('marks a folder that does not exist as missing', async () => {
    const [log] = await scan({ logPaths: [path.join(root, 'absent')] });
    expect(log).toMatchObject({ missing: true, incomplete: false, sizeBytes: null, fileCount: null });
  });

  it('counts an unreadable subfolder and marks the total as incomplete', async () => {
    write('logs/a.log', 100);
    write('logs/secret/b.log', 900);
    const [log] = await scan({
      logPaths: [path.join(root, 'logs')],
      opendir: failingOpendir(path.join(root, 'logs', 'secret'), denied),
    });
    expect(log).toMatchObject({ sizeBytes: 100, unreadableCount: 1, incomplete: true, missing: false });
  });

  it('does not report a size for a folder it may not open', async () => {
    write('logs/a.log', 100);
    const [log] = await scan({
      logPaths: [path.join(root, 'logs')],
      opendir: failingOpendir(path.join(root, 'logs'), denied),
    });
    expect(log).toMatchObject({ sizeBytes: null, unreadableCount: 1, incomplete: true, missing: false });
  });

  it('does not follow symbolic links', async () => {
    write('outside/huge.log', 5000);
    write('logs/a.log', 100);
    fs.symlinkSync(path.join(root, 'outside'), path.join(root, 'logs', 'link'));
    const [log] = await scan({ logPaths: [path.join(root, 'logs')] });
    expect(log.sizeBytes).toBe(100);
  });

  it('returns at the time limit when a network share never answers', async () => {
    write('good/a.log', 100);
    write('dead/b.log', 100);
    const started = Date.now();
    const [good, dead, late] = await scan({
      logPaths: ['good', 'dead', 'good'].map((name, i) => path.join(root, name, i === 2 ? '..' : '')),
      deadlineMs: started + 300,
      opendir: failingOpendir(path.join(root, 'dead'), () => new Promise<never>(() => undefined)),
    });
    expect(Date.now() - started).toBeLessThan(2000);
    expect(good).toMatchObject({ sizeBytes: 100, incomplete: false });
    expect(dead).toMatchObject({ sizeBytes: null, incomplete: true, missing: false });
    expect(late).toMatchObject({ sizeBytes: null, incomplete: true, missing: false });
  });

  it('finds dump files in _work even when _work itself is not measured', async () => {
    write('_work/1/crash.DMP', 500);
    write('_work/1/results.trx', 50);
    write('_work/1/source.cs', 7);
    const result = await scan({ includeDumps: true });
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ kind: 'dump', sizeBytes: 550, fileCount: 2 });
  });

  it('does not count a dump folder twice when it lies inside _work or another dump folder', async () => {
    write('_work/dumps/a.dmp', 10);
    write('dumps/sub/b.dmp', 20);
    const result = await scan({
      includeDumps: true,
      dumpPaths: ['_work/dumps', 'dumps/sub', 'dumps'].map((p) => path.join(root, p)),
    });
    expect(result.map((f) => [f.path, f.sizeBytes])).toEqual([
      [path.join(root, '_work'), 10],
      [path.join(root, 'dumps'), 20],
    ]);
  });
});

describe('expandPath', () => {
  it('expands environment and pipeline variables', () => {
    const env = { APPDATA: 'A', AGENT_WORKFOLDER: 'W' };
    expect(expandPath('%APPDATA%\\x;$(Agent.WorkFolder)', env)).toBe('A\\x;W');
  });

  it('keeps an unknown variable readable', () => {
    expect(expandPath('%NOPE%/$(No.Such)', {})).toBe('%NOPE%/$(No.Such)');
  });
});
