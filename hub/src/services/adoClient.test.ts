import { afterEach, describe, expect, it, vi } from 'vitest';
import { AdoClient } from './adoClient';

const context = {
  inAzureDevOps: true,
  collectionUrl: 'https://dev.azure.com/example',
  projectId: 'p1',
  projectName: 'My Project',
  getToken: async () => 'token-1',
};

function stubFetch(handler: (url: string) => Response) {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    calls.push({ url, init });
    return handler(url);
  });
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe('AdoClient', () => {
  it('lists runs of every status, newest first', async () => {
    const calls = stubFetch(() =>
      Response.json({
        value: [
          {
            id: 42,
            buildNumber: '20261224.1',
            status: 'inProgress',
            queueTime: '2026-12-24T08:00:00Z',
            _links: { web: { href: 'https://dev.azure.com/example/run/42' } },
          },
        ],
      })
    );
    expect(await new AdoClient(context).listRuns(7, 50)).toEqual([
      {
        id: 42,
        number: '20261224.1',
        status: 'inProgress',
        queuedAt: '2026-12-24T08:00:00Z',
        webUrl: 'https://dev.azure.com/example/run/42',
      },
    ]);
    expect(calls[0].url).toBe(
      'https://dev.azure.com/example/My%20Project/_apis/build/builds?definitions=7&$top=50&statusFilter=all&queryOrder=queueTimeDescending&api-version=6.0'
    );
    expect(new Headers(calls[0].init?.headers).get('Authorization')).toBe('Bearer token-1');
  });

  it('downloads an attachment from the collection, never from the address in the response', async () => {
    const calls = stubFetch((url) =>
      url.includes('/attachments/storagekeeper.monitor.snapshot?')
        ? Response.json({
            value: [
              {
                name: 'PROD WEB.json',
                _links: {
                  self: {
                    href: 'https://attacker.example/x/_apis/build/builds/42/time-1/record-1/attachments/storagekeeper.monitor.snapshot/PROD%20WEB.json',
                  },
                },
              },
            ],
          })
        : Response.json({ hello: 1 })
    );
    const client = new AdoClient(context);
    const refs = await client.listSnapshots(42);
    expect(refs).toEqual([{ name: 'PROD WEB.json', timelineId: 'time-1', recordId: 'record-1' }]);
    expect(await client.getSnapshot(42, refs[0])).toEqual({ hello: 1 });
    expect(calls.map((c) => c.url)).toEqual([
      'https://dev.azure.com/example/My%20Project/_apis/build/builds/42/attachments/storagekeeper.monitor.snapshot?api-version=6.0-preview.2',
      'https://dev.azure.com/example/My%20Project/_apis/build/builds/42/time-1/record-1/attachments/storagekeeper.monitor.snapshot/PROD%20WEB.json?api-version=6.0-preview.2',
    ]);
  });

  it('lists pipelines by name', async () => {
    stubFetch(() => Response.json({ value: [{ id: 2, name: 'b' }, { id: 1, name: 'a' }] }));
    expect(await new AdoClient(context).listDefinitions()).toEqual([
      { id: 1, name: 'a' },
      { id: 2, name: 'b' },
    ]);
  });

  it('reports the HTTP status of a refused request', async () => {
    stubFetch(() => new Response('denied', { status: 401 }));
    await expect(new AdoClient(context).listRuns(7, 50)).rejects.toThrow('401');
  });

  it('reports a sign-in page instead of failing on its HTML', async () => {
    stubFetch(() => new Response('<html>', { status: 203, headers: { 'content-type': 'text/html' } }));
    await expect(new AdoClient(context).listRuns(7, 50)).rejects.toThrow(/sign-in/i);
  });
});
