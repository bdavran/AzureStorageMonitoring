import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { addHistory, loadState, MonitorState, saveState } from './history';
import { DiskReading } from './types';

const EMPTY: MonitorState = { version: 1, disks: {}, alerts: {} };
const reading = (freeBytes: number | null): DiskReading => ({
  path: 'C:',
  totalBytes: freeBytes === null ? null : 100,
  freeBytes,
  freePercent: freeBytes,
});
const add = (state: MonitorState, freeBytes: number | null, now: string) =>
  addHistory(state, [reading(freeBytes)], new Date(now));

let file: string;
beforeEach(() => {
  file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'monitor-state-')), 'nested', 'state.json');
});

describe('addHistory', () => {
  it('updates the point of the same UTC day and starts a new one the next day', () => {
    let state = add(EMPTY, 50, '2026-12-23T08:00:00Z');
    state = add(state, 40, '2026-12-23T23:59:00Z');
    state = add(state, 30, '2026-12-24T00:01:00Z');
    expect(state.disks['C:']).toEqual([
      { date: '2026-12-23', totalBytes: 100, freeBytes: 40 },
      { date: '2026-12-24', totalBytes: 100, freeBytes: 30 },
    ]);
  });

  it('keeps ninety days', () => {
    let state = EMPTY;
    for (let day = 0; day < 95; day++) {
      state = add(state, 50, new Date(Date.UTC(2026, 0, 1 + day)).toISOString());
    }
    expect(state.disks['C:']).toHaveLength(90);
    expect(state.disks['C:'][0].date).toBe('2026-01-06');
  });

  it('adds nothing for an unreadable disk but keeps its earlier points', () => {
    const before = add(EMPTY, 50, '2026-12-23T08:00:00Z');
    expect(add(before, null, '2026-12-24T08:00:00Z').disks).toEqual(before.disks);
  });

  it('keeps the points of a disk that is temporarily not listed', () => {
    const before = add(EMPTY, 50, '2026-12-23T08:00:00Z');
    expect(addHistory(before, [], new Date('2026-12-24T08:00:00Z')).disks).toEqual(before.disks);
  });
});

describe('state file', () => {
  it('starts empty and without a warning when there is no file yet', () => {
    expect(loadState(file)).toEqual({ state: EMPTY });
  });

  it('reads back what it saved and leaves no temporary file', () => {
    const state = { ...add(EMPTY, 50, '2026-12-24T08:00:00Z'), alerts: { 'C:': '2026-12-24T08:00:00.000Z' } };
    saveState(file, EMPTY);
    saveState(file, state);
    expect(loadState(file)).toEqual({ state });
    expect(fs.readdirSync(path.dirname(file))).toEqual(['state.json']);
  });

  it.each(['{"version":1,"disks":', '[]', '{"version":1}', 'null'])(
    'sets a damaged file aside and starts over: %s',
    (content) => {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, content);
      const { state, warning } = loadState(file);
      expect(state).toEqual(EMPTY);
      expect(warning).toContain('state.json.corrupt');
      expect(fs.readFileSync(`${file}.corrupt`, 'utf8')).toBe(content);
      expect(fs.existsSync(file)).toBe(false);
    }
  );

  it('fails when the folder cannot be written', () => {
    fs.writeFileSync(path.dirname(file), 'a file where the folder should be');
    expect(() => saveState(file, EMPTY)).toThrow();
  });
});
