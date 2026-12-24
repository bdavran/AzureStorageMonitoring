import { beforeEach, describe, expect, it, vi } from 'vitest';
import fixture from '../../../fixtures/monitor-data.v1.json';
import { loadMonitorData, parseMonitorData } from './store';

const getDocuments = vi.fn();
const getExtensionDataManager = vi.fn(async () => ({ getDocuments }));

vi.mock('azure-devops-extension-sdk', () => ({
  getAccessToken: async () => 'token',
  getExtensionContext: () => ({ id: 'storagekeeper.storagekeeper-monitor' }),
  getService: async () => ({ getExtensionDataManager }),
}));

const clone = () => structuredClone(fixture) as Array<Record<string, unknown>>;
beforeEach(() => vi.clearAllMocks());

describe('parseMonitorData', () => {
  it('reads what the collector writes', () => {
    const data = parseMonitorData(clone())!;
    expect(data.servers.map((s) => s.name)).toEqual(['PROD-WEB-01', 'BUILD-02', 'LINUX-03']);
    expect(data.servers[0].disks[1].freePercent).toBeNull();
    expect(data.warnings).toEqual([]);
  });

  it('returns nothing before the first complete run', () => {
    expect(parseMonitorData([])).toBeNull();
    expect(parseMonitorData(clone().slice(0, 3))).toBeNull();
  });

  it('ignores servers that are no longer monitored', () => {
    const documents = clone();
    documents[3].servers = ['BUILD-02'];
    expect(parseMonitorData(documents)!.servers.map((s) => s.name)).toEqual(['BUILD-02']);
  });

  it('names a listed server whose data is missing or damaged', () => {
    const documents = clone();
    documents[0].disks = 'broken';
    documents.splice(1, 1);
    const data = parseMonitorData(documents)!;
    expect(data.servers.map((s) => s.name)).toEqual(['LINUX-03']);
    expect(data.warnings).toEqual([
      expect.stringContaining('PROD-WEB-01'),
      expect.stringContaining('BUILD-02'),
    ]);
  });

  it('shows the warnings of the collector', () => {
    const documents = clone();
    documents[3].warnings = ['Pool X cannot be read'];
    expect(parseMonitorData(documents)!.warnings).toEqual(['Pool X cannot be read']);
  });

  it('asks for an update when the collector is newer', () => {
    const documents = clone();
    documents[3].schemaVersion = 2;
    expect(() => parseMonitorData(documents)).toThrow('Update the extension');
  });
});

describe('loadMonitorData', () => {
  it('reads the shared data of this extension', async () => {
    getDocuments.mockResolvedValue(clone());
    expect((await loadMonitorData())!.servers).toHaveLength(3);
    expect(getExtensionDataManager).toHaveBeenCalledWith('storagekeeper.storagekeeper-monitor', 'token');
    expect(getDocuments).toHaveBeenCalledWith('MonitorV1', { scopeType: 'Default' });
  });

  it.each([{ status: 404 }, { serverError: { typeKey: 'DocumentCollectionDoesNotExistException' } }])(
    'treats a data store that was never written as empty: %j',
    async (error) => {
      getDocuments.mockRejectedValue(error);
      expect(await loadMonitorData()).toBeNull();
    }
  );

  it('passes on other errors with their text', async () => {
    getDocuments.mockRejectedValue({ status: 403, message: 'TF400813: not authorized' });
    await expect(loadMonitorData()).rejects.toThrow('HTTP 403: TF400813: not authorized');
  });
});
