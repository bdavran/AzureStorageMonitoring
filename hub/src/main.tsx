import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { connectToAdo } from './services/ado';
import { loadMonitorData, requestMeasurement } from './services/store';
import './styles.css';

async function start() {
  if (import.meta.env.DEV) {
    const demo = await import('./dev/fixtures');
    return { load: demo.loadDemoData, request: demo.requestDemoMeasurement };
  }
  await connectToAdo();
  return { load: loadMonitorData, request: requestMeasurement };
}

const started = start();
const load = async () => (await started).load();
const request = async () => (await started).request();

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App load={load} requestMeasurement={request} />
  </React.StrictMode>
);
