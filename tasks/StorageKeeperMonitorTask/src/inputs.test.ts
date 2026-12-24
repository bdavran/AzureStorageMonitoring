import { describe, expect, it } from 'vitest';
import { parseInputs } from './inputs';

const get = (values: Record<string, string>) => (name: string) => values[name];

describe('parseInputs', () => {
  it('applies the documented defaults', () => {
    expect(parseInputs(get({}))).toEqual({
      logPaths: [],
      includeWorkFolder: true,
      includeDumps: true,
      dumpPaths: [],
      warningFreePercent: 15,
      criticalFreePercent: 10,
      failOnCritical: true,
      realertHours: 24,
      scanTimeoutMinutes: 10,
    });
  });

  it('splits folders by line only, because commas and semicolons are legal in paths', () => {
    expect(parseInputs(get({ logPaths: 'C:\\Logs\r\n\n  D:\\App, Logs;old  ' })).logPaths).toEqual([
      'C:\\Logs',
      'D:\\App, Logs;old',
    ]);
  });

  it('reads false booleans', () => {
    expect(parseInputs(get({ includeDumps: 'False', failOnCritical: 'false' }))).toMatchObject({
      includeDumps: false,
      failOnCritical: false,
    });
  });

  it.each([
    [{ warningFreePercent: '10', criticalFreePercent: '15' }, /criticalFreePercent/],
    [{ warningFreePercent: '120' }, /warningFreePercent/],
    [{ criticalFreePercent: '-1' }, /criticalFreePercent/],
    [{ realertHours: 'abc' }, /realertHours/],
    [{ realertHours: '0' }, /realertHours/],
    [{ scanTimeoutMinutes: '0' }, /scanTimeoutMinutes/],
    [{ failOnCritical: 'yes' }, /failOnCritical/],
  ])('rejects %j', (values, message) => {
    expect(() => parseInputs(get(values as Record<string, string>))).toThrow(message);
  });
});
