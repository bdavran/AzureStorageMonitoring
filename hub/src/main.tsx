import React from 'react';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { Backend, connectToAdo } from './services/backend';
import './styles.css';

async function connect(): Promise<Backend> {
  if (import.meta.env.DEV) return (await import('./dev/fixtures')).createDemoBackend();
  return connectToAdo();
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App connect={connect} />
  </React.StrictMode>
);
