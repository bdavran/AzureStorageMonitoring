import React, { useCallback, useEffect, useState } from 'react';
import { serverState } from './domain/serverState';
import { usedPercent } from './domain/usedPercent';
import { DiskStatus, MonitorData, ServerDocument } from './types';

const STATUS_LABELS: Record<DiskStatus, string> = {
  critical: 'Critical',
  warning: 'Warning',
  healthy: 'Healthy',
  unknown: 'Unknown',
};

const formatGb = (bytes: number | null) =>
  bytes === null ? '—' : `${(bytes / 1024 ** 3).toFixed(1)}\u00A0GB`;

const formatTime = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

const POLL_MS = 15_000;
const OVERDUE_MS = 10 * 60_000;

const SOURCE_LABELS = { WinRM: 'WinRM', WMI: 'WMI', SSH: 'SSH', Pipeline: 'disk pipeline' };

const Badge: React.FC<{ status: DiskStatus; label?: string }> = ({ status, label }) => (
  <span className={`sk-badge sk-badge-${status}`}>{label ?? STATUS_LABELS[status]}</span>
);

const ServerRows: React.FC<{ server: ServerDocument; staleAfterHours: number }> = ({ server, staleAfterHours }) => {
  const name = (
    <th scope="row" translate="no">
      {server.name}
      {server.ip && <span className="sk-ip">{server.ip}</span>}
    </th>
  );
  const state = serverState(server, staleAfterHours, new Date());

  if (state !== 'measured' || server.disks.length === 0) {
    const lastValues = server.disks
      .map((disk) => ({ path: disk.path, used: usedPercent(disk) }))
      .filter(({ used }) => used !== null)
      .map(({ path, used }) => `${path} ${used}% used`)
      .join(', ');
    const lastSeen = server.measuredAt
      ? `Last measured ${formatTime(server.measuredAt)}${server.source ? ` via ${SOURCE_LABELS[server.source]}` : ''}${
          lastValues ? `: ${lastValues}` : ''
        }. `
      : '';
    const pipelineOnly = `${server.os} server, not read remotely.${
      server.os === 'Linux' ? ' Set sshUser and sshKeyFile in config.json to read it.' : ''
    }`;
    const reason = server.error ? `${server.error.reason}. ${server.error.detail}` : server.supported ? '' : pipelineOnly;
    const label = { unsupported: 'Not supported', stale: 'No recent data', measured: 'Nothing monitored' }[state];
    const text =
      state === 'unsupported' ? `${pipelineOnly}` : `${lastSeen}${reason}`;
    return (
      <tr>
        {name}
        <td>—</td>
        <td>
          <Badge status="unknown" label={label} />
        </td>
        <td colSpan={5} className="sk-reason">
          {text}
        </td>
      </tr>
    );
  }
  return server.disks.map((disk) => {
    const used = usedPercent(disk);
    return (
      <tr key={disk.path}>
        {name}
        <td className="sk-mono" translate="no">
          {disk.path}
        </td>
        <td>
          <Badge status={disk.status} />
        </td>
        <td className="sk-right">{used === null ? 'Not measured' : `${used}%`}</td>
        <td className="sk-right">{disk.freePercent === null ? '—' : `${disk.freePercent.toFixed(1)}%`}</td>
        <td className="sk-right">{formatGb(disk.freeBytes)}</td>
        <td className="sk-right">{formatGb(disk.totalBytes)}</td>
        <td>
          {formatTime(server.measuredAt!)}
          {server.source && (
            <span className="sk-source">
              via {SOURCE_LABELS[server.source]}
              {server.error && `. ${server.error.reason}`}
            </span>
          )}
        </td>
      </tr>
    );
  });
};

export const App: React.FC<{
  load: () => Promise<MonitorData | null>;
  requestMeasurement: () => Promise<void>;
}> = ({ load, requestMeasurement }) => {
  const [data, setData] = useState<MonitorData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [requesting, setRequesting] = useState(false);
  const [overdue, setOverdue] = useState(false);
  const pending = data?.pendingRequest ?? null;

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      setData(await load());
      setError(null);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setLoading(false);
    }
  }, [load]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    setOverdue(false);
    if (!pending) return undefined;
    const poll = window.setInterval(() => void refresh(), POLL_MS);
    const limit = window.setTimeout(() => setOverdue(true), OVERDUE_MS);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(limit);
    };
  }, [pending, refresh]);

  const measure = async () => {
    setRequesting(true);
    try {
      await requestMeasurement();
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setRequesting(false);
    }
  };

  return (
    <div className="sk-shell">
      <header className="sk-header">
        <h1 className="sk-page-title">Storage Monitor</h1>
        <div className="sk-header-actions">
          {data && <span>Last run {formatTime(data.summary.runAt)}</span>}
          <button type="button" className="sk-btn" disabled={loading} onClick={() => void refresh()}>
            {loading ? 'Loading…' : 'Refresh'}
          </button>
          {data && (
            <button
              type="button"
              className="sk-btn sk-btn-primary"
              disabled={requesting || pending !== null}
              onClick={() => void measure()}
            >
              {requesting || pending ? 'Measuring…' : 'Measure now'}
            </button>
          )}
        </div>
      </header>

      <main className="sk-main">
        {error && (
          <p className="sk-message sk-message-error" role="alert">
            {error}
          </p>
        )}
        {pending && (
          <p className={`sk-message ${overdue ? 'sk-message-warning' : 'sk-message-info'}`} role="status">
            {overdue
              ? 'The collector has not answered for 10 minutes. Check the scheduled task “Storage Monitor” on the management server.'
              : 'Measurement requested. New results appear here on their own, usually within 2 minutes. Shortly after another run it can take up to 7.'}
          </p>
        )}
        {data && data.warnings.length > 0 && (
          <ul className="sk-message sk-message-warning" aria-label="Warnings">
            {data.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        {!data && !loading && !error && (
          <p className="sk-empty">
            No measurements yet. Run <code>StorageMonitor.ps1 -Check</code> on your management server, then refresh.
          </p>
        )}
        {data && data.servers.length === 0 && (
          <p className="sk-empty">The last run found no server in the agent pools.</p>
        )}
        {data && data.servers.length > 0 && (
          <div className="sk-table-scroll">
            <table className="sk-table">
              <thead>
                <tr>
                  <th scope="col">Server</th>
                  <th scope="col">Disk</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="sk-right">Used</th>
                  <th scope="col" className="sk-right">Free</th>
                  <th scope="col" className="sk-right">Free space</th>
                  <th scope="col" className="sk-right">Total</th>
                  <th scope="col">Measured</th>
                </tr>
              </thead>
              <tbody>
                {data.servers.map((server) => (
                  <ServerRows key={server.id} server={server} staleAfterHours={data.summary.staleAfterHours} />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
};
