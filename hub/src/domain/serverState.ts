import { ServerDocument } from '../types';

const HOUR_MS = 3_600_000;

export type ServerState = 'measured' | 'stale' | 'unsupported';

/** Old numbers must never look current, so everything that is not provably recent is stale. */
export function serverState(server: ServerDocument, staleAfterHours: number, now: Date): ServerState {
  if (!server.supported && server.measuredAt === null) return 'unsupported';
  const ageMs = server.measuredAt === null ? NaN : now.getTime() - Date.parse(server.measuredAt);
  return ageMs <= staleAfterHours * HOUR_MS ? 'measured' : 'stale';
}
