import { Thresholds } from './types';

export interface MonitorInputs extends Thresholds {
  logPaths: string[];
  includeWorkFolder: boolean;
  includeDumps: boolean;
  dumpPaths: string[];
  failOnCritical: boolean;
  realertHours: number;
  scanTimeoutMinutes: number;
}

export function parseInputs(get: (name: string) => string | undefined): MonitorInputs {
  const lines = (name: string): string[] =>
    (get(name) ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean);

  const bool = (name: string, fallback: boolean): boolean => {
    const raw = get(name)?.trim().toLowerCase();
    if (!raw) return fallback;
    if (raw === 'true') return true;
    if (raw === 'false') return false;
    throw new Error(`Input ${name} must be true or false, got "${raw}".`);
  };

  const number = (name: string, fallback: number, isValid: (n: number) => boolean, rule: string) => {
    const raw = get(name)?.trim();
    const value = raw ? Number(raw) : fallback;
    if (!Number.isFinite(value) || !isValid(value)) {
      throw new Error(`Input ${name} must be ${rule}, got "${raw}".`);
    }
    return value;
  };
  const percent = (name: string, fallback: number) =>
    number(name, fallback, (n) => n >= 0 && n <= 100, 'a number between 0 and 100');
  const positive = (name: string, fallback: number) =>
    number(name, fallback, (n) => n > 0, 'a number greater than 0');

  const inputs: MonitorInputs = {
    logPaths: lines('logPaths'),
    includeWorkFolder: bool('includeWorkFolder', true),
    includeDumps: bool('includeDumps', true),
    dumpPaths: lines('dumpPaths'),
    warningFreePercent: percent('warningFreePercent', 15),
    criticalFreePercent: percent('criticalFreePercent', 10),
    failOnCritical: bool('failOnCritical', true),
    realertHours: positive('realertHours', 24),
    scanTimeoutMinutes: positive('scanTimeoutMinutes', 10),
  };

  if (inputs.criticalFreePercent > inputs.warningFreePercent) {
    throw new Error(
      `Input criticalFreePercent (${inputs.criticalFreePercent}) must not be greater than warningFreePercent (${inputs.warningFreePercent}).`
    );
  }
  return inputs;
}
