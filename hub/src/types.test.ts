import { describe, expect, it } from 'vitest';
import fixture from '../../fixtures/snapshot.v1.json';
import { parseSnapshot } from './types';

describe('parseSnapshot', () => {
  it('reads the shape agreed with the task without losing anything', () => {
    expect(parseSnapshot(fixture)).toEqual(fixture);
  });

  it.each([
    ['nothing', null],
    ['a newer version', { ...fixture, schemaVersion: 2 }],
    ['a missing server', { ...fixture, server: undefined }],
    ['an invalid date', { ...fixture, measuredAt: 'yesterday' }],
    ['missing disks', { ...fixture, disks: undefined }],
    ['missing folders', { ...fixture, folders: undefined }],
  ])('rejects %s', (_, raw) => {
    expect(parseSnapshot(raw)).toBeNull();
  });
});
