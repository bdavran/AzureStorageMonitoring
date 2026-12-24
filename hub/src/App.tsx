import React, { useCallback, useEffect, useRef, useState } from 'react';
import { PipelineDefinition } from './services/adoClient';
import { Backend } from './services/backend';
import { Collected, collectSnapshots } from './services/collect';
import { Settings } from './services/settings';
import { DiskStatus } from './types';

const STATUS_LABELS: Record<DiskStatus, string> = {
  critical: 'Critical',
  warning: 'Warning',
  healthy: 'Healthy',
  unknown: 'Unknown',
};

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

const formatGb = (bytes: number | null) =>
  bytes === null ? '—' : `${(bytes / 1024 ** 3).toFixed(1)}\u00A0GB`;

const formatTime = (iso: string) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

export const App: React.FC<{ connect: () => Promise<Backend> }> = ({ connect }) => {
  const backend = useRef<Backend | null>(null);
  const [definitions, setDefinitions] = useState<PipelineDefinition[]>([]);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [collected, setCollected] = useState<Collected | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async (definitionId: number) => {
    if (!backend.current) return;
    setLoading(true);
    setError(null);
    try {
      setCollected(await collectSnapshots(backend.current.client, definitionId, []));
    } catch (cause) {
      setError(messageOf(cause));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const connected = await connect();
        const [loadedSettings, loadedDefinitions] = await Promise.all([
          connected.loadSettings(),
          connected.client.listDefinitions(),
        ]);
        if (cancelled) return;
        backend.current = connected;
        setSettings(loadedSettings);
        setDefinitions(loadedDefinitions);
        if (loadedSettings.definitionId !== null) await refresh(loadedSettings.definitionId);
        else setLoading(false);
      } catch (cause) {
        if (cancelled) return;
        setError(messageOf(cause));
        setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [connect, refresh]);

  const selectPipeline = async (definitionId: number) => {
    if (!backend.current || !settings) return;
    // Servers belong to the pipeline that reported them.
    const next = { ...settings, definitionId, knownServers: [] };
    setSettings(next);
    setCollected(null);
    await refresh(definitionId);
    try {
      await backend.current.saveSettings(next);
    } catch (cause) {
      setError(`The pipeline selection could not be saved: ${messageOf(cause)}`);
    }
  };

  const definitionId = settings?.definitionId ?? null;

  return (
    <div className="sk-shell">
      <header className="sk-header">
        <h1 className="sk-page-title">Storage Monitor</h1>
        <div className="sk-header-actions">
          <label htmlFor="pipeline">Monitoring pipeline</label>
          <select
            id="pipeline"
            className="sk-select"
            disabled={!settings}
            value={definitionId ?? ''}
            onChange={(event) => void selectPipeline(Number(event.target.value))}
          >
            <option value="" disabled>
              Select a pipeline…
            </option>
            {definitions.map((definition) => (
              <option key={definition.id} value={definition.id}>
                {definition.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="sk-btn"
            disabled={loading || definitionId === null}
            onClick={() => definitionId !== null && void refresh(definitionId)}
          >
            {loading ? 'Loading…' : 'Refresh'}
          </button>
        </div>
      </header>

      <main className="sk-main">
        {error && (
          <p className="sk-message sk-message-error" role="alert">
            {error}
          </p>
        )}
        {collected && collected.warnings.length > 0 && (
          <ul className="sk-message sk-message-warning" aria-label="Warnings">
            {collected.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        )}
        {settings && definitionId === null && (
          <p className="sk-empty">Select the pipeline that runs the StorageKeeperMonitor task.</p>
        )}
        {collected && collected.snapshots.length === 0 && !loading && (
          <p className="sk-empty">
            No measurements were found in the last 50 runs of this pipeline. Run it once, then refresh.
          </p>
        )}
        {collected && collected.snapshots.length > 0 && (
          <div className="sk-table-scroll">
            <table className="sk-table">
              <thead>
                <tr>
                  <th scope="col">Server</th>
                  <th scope="col">Disk</th>
                  <th scope="col">Status</th>
                  <th scope="col" className="sk-right">Free</th>
                  <th scope="col" className="sk-right">Free space</th>
                  <th scope="col" className="sk-right">Total</th>
                  <th scope="col">Measured</th>
                </tr>
              </thead>
              <tbody>
                {collected.snapshots.flatMap(({ snapshot, run }) =>
                  snapshot.disks.map((disk) => (
                    <tr key={`${snapshot.server} ${disk.path}`}>
                      <th scope="row" translate="no">{snapshot.server}</th>
                      <td className="sk-mono" translate="no">{disk.path}</td>
                      <td>
                        <span className={`sk-badge sk-badge-${disk.status}`}>
                          {STATUS_LABELS[disk.status]}
                        </span>
                      </td>
                      <td className="sk-right">
                        {disk.freePercent === null ? 'Not measured' : `${disk.freePercent.toFixed(1)}%`}
                      </td>
                      <td className="sk-right">{formatGb(disk.freeBytes)}</td>
                      <td className="sk-right">{formatGb(disk.totalBytes)}</td>
                      <td>
                        <a href={run.webUrl} target="_blank" rel="noreferrer">
                          {formatTime(snapshot.measuredAt)}
                        </a>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </main>
    </div>
  );
};
