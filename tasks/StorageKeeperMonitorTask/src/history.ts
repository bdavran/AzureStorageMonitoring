import * as fs from 'node:fs';
import * as path from 'node:path';
import { DiskReading, HistoryPoint } from './types';

const HISTORY_DAYS = 90;
const DAY_MS = 86_400_000;

export interface MonitorState {
  version: 1;
  /** One point per UTC day, oldest first, by disk path */
  disks: Record<string, HistoryPoint[]>;
  /** Time of the last alert, by disk path */
  alerts: Record<string, string>;
}

const emptyState = (): MonitorState => ({ version: 1, disks: {}, alerts: {} });
const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function parseState(text: string): MonitorState | null {
  const isRecord = (value: unknown) => typeof value === 'object' && value !== null;
  try {
    const parsed = JSON.parse(text) as Partial<MonitorState> | null;
    const valid = parsed?.version === 1 && isRecord(parsed.disks) && isRecord(parsed.alerts);
    return valid ? (parsed as MonitorState) : null;
  } catch {
    return null;
  }
}

export function loadState(file: string): { state: MonitorState; warning?: string } {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return { state: emptyState() };
    return { state: emptyState(), warning: `History could not be read: ${(error as Error).message}` };
  }

  const state = parseState(text);
  if (state) return { state };

  const backup = `${file}.corrupt`;
  try {
    fs.renameSync(file, backup);
    return { state: emptyState(), warning: `History was damaged and starts over. Old file: ${backup}` };
  } catch (error) {
    return {
      state: emptyState(),
      warning: `History is damaged and could not be moved to ${backup}: ${(error as Error).message}`,
    };
  }
}

/** Writes to a temporary file first, so that a crash cannot leave a half-written history. */
export function saveState(file: string, state: MonitorState): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(state), 'utf8');
  fs.renameSync(`${file}.tmp`, file);
}

export function addHistory(state: MonitorState, disks: DiskReading[], now: Date): MonitorState {
  const today = dayOf(now.getTime());
  const oldestKept = dayOf(now.getTime() - (HISTORY_DAYS - 1) * DAY_MS);
  const updated = { ...state.disks };

  for (const { path: diskPath, totalBytes, freeBytes } of disks) {
    if (totalBytes === null || freeBytes === null) continue;
    const earlier = (updated[diskPath] ?? []).filter((point) => point.date !== today);
    updated[diskPath] = [...earlier, { date: today, totalBytes, freeBytes }];
  }

  const kept = Object.entries(updated)
    .map(([diskPath, points]) => [diskPath, points.filter((p) => p.date >= oldestKept)] as const)
    .filter(([, points]) => points.length > 0);
  return { ...state, disks: Object.fromEntries(kept) };
}
