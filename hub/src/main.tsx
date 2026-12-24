import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { connectToAdo } from './services/ado';
import { loadMonitorData } from './services/store';
import './styles.css';

async function start(): Promise<typeof loadMonitorData> {
  if (import.meta.env.DEV) return (await import('./dev/fixtures')).loadDemoData;
  await connectToAdo();
  return loadMonitorData;
}

const started = start();
const load = async () => (await started)();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App load={load} />
  </React.StrictMode>
);
