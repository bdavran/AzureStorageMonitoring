import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadSettings, saveSettings } from './settings';

const store = new Map<string, unknown>();
const scopes: unknown[] = [];

vi.mock('azure-devops-extension-sdk', () => ({
  getAccessToken: async () => 'token',
  getExtensionContext: () => ({ id: 'storagekeeper.storagekeeper-monitor' }),
  getService: async () => ({
    getExtensionDataManager: async () => ({
      getValue: async (key: string, options: unknown) => {
        scopes.push(options);
        return store.get(key);
      },
      setValue: async (key: string, value: unknown, options: unknown) => {
        scopes.push(options);
        store.set(key, value);
        return value;
      },
    }),
  }),
}));

const project = (projectId: string) => ({
  inAzureDevOps: true,
  collectionUrl: '',
  projectId,
  projectName: '',
  getToken: async () => 'token',
});

beforeEach(() => {
  store.clear();
  scopes.length = 0;
});

describe('settings', () => {
  it('starts with a ten hour freshness limit and no pipeline', async () => {
    expect(await loadSettings(project('p1'))).toEqual({
      definitionId: null,
      staleHours: 10,
      knownServers: [],
    });
  });

  it('keeps the settings of each project apart and shares them with every user', async () => {
    const saved = {
      definitionId: 7,
      staleHours: 5,
      knownServers: [{ name: 'A', lastSeenAt: '2026-12-24T08:00:00.000Z' }],
    };
    await saveSettings(project('p1'), saved);
    expect(await loadSettings(project('p1'))).toEqual(saved);
    expect((await loadSettings(project('p2'))).definitionId).toBeNull();
    expect(scopes).toEqual(Array(3).fill({ scopeType: 'Default' }));
  });
});
