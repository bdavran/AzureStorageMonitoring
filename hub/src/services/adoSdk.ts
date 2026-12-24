import * as SDK from 'azure-devops-extension-sdk';

export interface AdoContext {
  inAzureDevOps: boolean;
  collectionUrl: string;
  projectId: string;
  projectName: string;
  getToken(): Promise<string>;
}

const HANDSHAKE_TIMEOUT_MS = 10_000;
const LOCATION_SERVICE_ID = 'ms.vss-features.location-service';
const PROJECT_PAGE_SERVICE_ID = 'ms.vss-tfs-web.tfs-page-data-service';

interface LocationService {
  getServiceLocation(): Promise<string>;
}

interface ProjectPageService {
  getProject(): Promise<{ id: string; name: string } | undefined>;
}

const OUTSIDE: AdoContext = {
  inAzureDevOps: false,
  collectionUrl: '',
  projectId: '',
  projectName: '',
  getToken: async () => '',
};

export async function initAdo(): Promise<AdoContext> {
  if (window.self === window.top) return OUTSIDE;

  await Promise.race([
    SDK.init({ loaded: false }).then(() => SDK.ready()),
    new Promise<never>((_, reject) =>
      window.setTimeout(
        () => reject(new Error('Azure DevOps did not answer the extension.')),
        HANDSHAKE_TIMEOUT_MS
      )
    ),
  ]);

  try {
    const location = await SDK.getService<LocationService>(LOCATION_SERVICE_ID);
    const collectionUrl = (await location.getServiceLocation()).replace(/\/+$/, '');

    let project: { id: string; name: string } | undefined = SDK.getWebContext()?.project;
    if (!project?.name) {
      const page = await SDK.getService<ProjectPageService>(PROJECT_PAGE_SERVICE_ID);
      project = await page.getProject();
    }
    if (!project?.name) throw new Error('Open Storage Monitor from inside a project.');

    return {
      inAzureDevOps: true,
      collectionUrl,
      projectId: project.id,
      projectName: project.name,
      // Asked for on every request: a token expires while the page stays open.
      getToken: () => SDK.getAccessToken(),
    };
  } finally {
    await SDK.notifyLoadSucceeded();
  }
}
