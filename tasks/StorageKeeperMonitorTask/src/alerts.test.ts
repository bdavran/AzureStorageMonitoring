import { describe, expect, it } from 'vitest';
import { decideAlerts } from './alerts';
import { DiskSnapshot, DiskStatus } from './types';

const now = new Date('2026-12-24T08:00:00.000Z');
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000).toISOString();
const disk = (status: DiskStatus, path = 'D:'): DiskSnapshot => ({
  path,
  totalBytes: 100,
  freeBytes: 5,
  freePercent: 5,
  status,
  history: [],
});
const decide = (status: DiskStatus, alerts: Record<string, string>) =>
  decideAlerts([disk(status)], alerts, now, 24);

describe('decideAlerts', () => {
  it('notifies when a disk becomes critical', () => {
    expect(decide('critical', {})).toEqual({ notify: ['D:'], alerts: { 'D:': now.toISOString() } });
  });

  it('stays quiet until the repeat interval has passed', () => {
    expect(decide('critical', { 'D:': hoursAgo(4) })).toEqual({
      notify: [],
      alerts: { 'D:': hoursAgo(4) },
    });
  });

  it('repeats although the schedule started a few minutes early', () => {
    expect(decide('critical', { 'D:': hoursAgo(23.6) }).notify).toEqual(['D:']);
  });

  it.each(['healthy', 'warning'] as const)('forgets the alert once the disk is %s', (status) => {
    expect(decide(status, { 'D:': hoursAgo(4) })).toEqual({ notify: [], alerts: {} });
  });

  it('remembers the alert while the disk cannot be read or is not listed', () => {
    const alerts = { 'D:': hoursAgo(4) };
    expect(decide('unknown', alerts)).toEqual({ notify: [], alerts });
    expect(decideAlerts([], alerts, now, 24)).toEqual({ notify: [], alerts });
  });

  it('notifies about a second disk while the first one is waiting', () => {
    const disks = [disk('critical'), disk('critical', 'E:')];
    expect(decideAlerts(disks, { 'D:': hoursAgo(4) }, now, 24).notify).toEqual(['E:']);
  });

  it('is not silenced by a time in the future, left by a clock that was wrong', () => {
    expect(decide('critical', { 'D:': hoursAgo(-1000) }).notify).toEqual(['D:']);
  });
});
