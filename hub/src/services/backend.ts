import { AdoClient } from './adoClient';
import { initAdo } from './adoSdk';
import { SnapshotSource } from './collect';
import { loadSettings, saveSettings, Settings } from './settings';

/** Everything the page needs from the outside, so that development can run without Azure DevOps. */
export interface Backend {
  client: SnapshotSource & Pick<AdoClient, 'listDefinitions'>;
  loadSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;
}

export async function connectToAdo(): Promise<Backend> {
  const context = await initAdo();
  if (!context.inAzureDevOps) {
    throw new Error('Open this page in Azure DevOps, under Pipelines → Storage Monitor.');
  }
  return {
    client: new AdoClient(context),
    loadSettings: () => loadSettings(context),
    saveSettings: (settings) => saveSettings(context, settings),
  };
}
