import { expect, it } from 'vitest';
import { usedPercent } from './usedPercent';

it('rounds up, so that an almost full disk never looks better than it is', () => {
  expect(usedPercent({ totalBytes: 1000, freeBytes: 499 })).toBe(51);
  expect(usedPercent({ totalBytes: 100, freeBytes: 50 })).toBe(50);
  expect(usedPercent({ totalBytes: 1000, freeBytes: 1 })).toBe(100);
});

it('is unknown when the disk could not be measured', () => {
  expect(usedPercent({ totalBytes: null, freeBytes: null })).toBeNull();
});
