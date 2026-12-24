import * as SDK from 'azure-devops-extension-sdk';
import { AdoContext } from './adoSdk';

export interface Settings {
  definitionId: number | null;
  /** A measurement older than this is no longer trusted. */
  staleHours: number;
  knownServers: Array<{ name: string; lastSeenAt: string }>;
}

const EXTENSION_DATA_SERVICE_ID = 'ms.vss-features.extension-data-service';
const SHARED = { scopeType: 'Default' };
const DEFAULTS: Settings = { definitionId: null, staleHours: 10, knownServers: [] };

interface DataManager {
  getValue<T>(key: string, options: { scopeType: string }): Promise<T | undefined>;
  setValue<T>(key: string, value: T, options: { scopeType: string }): Promise<T>;
}

interface DataService {
  getExtensionDataManager(extensionId: string, accessToken: string): Promise<DataManager>;
}

async function dataManager(context: AdoContext): Promise<DataManager> {
  const service = await SDK.getService<DataService>(EXTENSION_DATA_SERVICE_ID);
  return service.getExtensionDataManager(SDK.getExtensionContext().id, await context.getToken());
}

const keyOf = (context: AdoContext) => `monitor.settings.${context.projectId}`;

export async function loadSettings(context: AdoContext): Promise<Settings> {
  const manager = await dataManager(context);
  return { ...DEFAULTS, ...(await manager.getValue<Partial<Settings>>(keyOf(context), SHARED)) };
}

export async function saveSettings(context: AdoContext, settings: Settings): Promise<void> {
  const manager = await dataManager(context);
  await manager.setValue(keyOf(context), settings, SHARED);
}
