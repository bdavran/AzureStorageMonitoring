import { expect, it } from 'vitest';
import { ServerDocument } from '../types';
import { serverState } from './serverState';

const now = new Date('2026-12-24T12:00:00Z');
const server = (overrides: Partial<ServerDocument>): ServerDocument => ({
  id: 'A', name: 'A', ip: null, pools: [], os: 'Windows_NT', supported: true, source: 'WinRM', error: null, disks: [],
  lastAttemptAt: '2026-12-24T11:00:00Z',
  measuredAt: '2026-12-24T11:00:00Z',
  ...overrides,
});

it.each([
  ['a recent measurement', {}, 'measured'],
  ['a measurement at the limit', { measuredAt: '2026-12-24T09:00:00Z' }, 'measured'],
  ['a measurement past the limit', { measuredAt: '2026-12-24T08:59:59Z' }, 'stale'],
  ['an old pipeline result', { source: 'Pipeline', measuredAt: '2026-12-20T08:00:00Z' }, 'stale'],
  ['a fresh pipeline result of a Linux server', { os: 'Linux', supported: false, source: 'Pipeline' }, 'measured'],
  ['an old pipeline result of a Linux server', { os: 'Linux', supported: false, source: 'Pipeline', measuredAt: '2026-12-20T08:00:00Z' }, 'stale'],
  ['a fresh pipeline result', { source: 'Pipeline' }, 'measured'],
  ['no measurement', { measuredAt: null }, 'stale'],
  ['an unreadable time', { measuredAt: 'yesterday' }, 'stale'],
  ['another operating system', { supported: false, measuredAt: null }, 'unsupported'],
] as const)('%s', (_name, overrides, expected) => {
  expect(serverState(server(overrides), 3, now)).toBe(expected);
});
