import { DiskSnapshot } from './types';

const HOUR_MS = 3_600_000;
/** Scheduled runs start a few minutes early or late. Without slack a 24 h repeat becomes 28 h. */
const SCHEDULE_SLACK_MS = HOUR_MS / 2;

/**
 * Decides which critical disks deserve a notification now. `alerts` holds the time of the last
 * notification per disk. A disk that cannot be read keeps its entry, otherwise one failed reading
 * would cause an extra notification.
 */
export function decideAlerts(
  disks: DiskSnapshot[],
  alerts: Record<string, string>,
  now: Date,
  realertHours: number
): { notify: string[]; alerts: Record<string, string> } {
  const notify: string[] = [];
  const updated = { ...alerts };

  for (const { path, status } of disks) {
    if (status === 'healthy' || status === 'warning') delete updated[path];
    if (status !== 'critical') continue;

    const elapsedMs = path in updated ? now.getTime() - Date.parse(updated[path]) : Infinity;
    const waiting = elapsedMs >= 0 && elapsedMs < realertHours * HOUR_MS - SCHEDULE_SLACK_MS;
    if (!waiting) {
      notify.push(path);
      updated[path] = now.toISOString();
    }
  }
  return { notify, alerts: updated };
}
