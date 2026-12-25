import { expect, it } from 'vitest';
import { usedPercent } from './usedPercent';

it('rounds up, so that an almost full disk never looks better than it is', () => {
  expect(usedPercent({ totalBytes: 1000, freeBytes: 499, freePercent: 49.9 })).toBe(51);
  expect(usedPercent({ totalBytes: 100, freeBytes: 50, freePercent: 50 })).toBe(50);
  expect(usedPercent({ totalBytes: 1000, freeBytes: 1, freePercent: 0.1 })).toBe(100);
});

it('uses the percentage when only that is known, as in a pipeline result', () => {
  expect(usedPercent({ totalBytes: null, freeBytes: null, freePercent: 6 })).toBe(94);
});

it('is unknown when the disk could not be measured', () => {
  expect(usedPercent({ totalBytes: null, freeBytes: null, freePercent: null })).toBeNull();
});
