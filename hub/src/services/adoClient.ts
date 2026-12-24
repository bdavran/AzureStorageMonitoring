import { AdoContext } from './adoSdk';

const API_VERSION = '6.0';
const ATTACHMENT_API_VERSION = '6.0-preview.2';
const ATTACHMENT_TYPE = 'storagekeeper.monitor.snapshot';

export interface MonitorRun {
  id: number;
  number: string;
  status: string;
  queuedAt: string;
  webUrl: string;
}

export interface AttachmentRef {
  name: string;
  timelineId: string;
  recordId: string;
}

export interface PipelineDefinition {
  id: number;
  name: string;
}

interface ListResponse<T> {
  value?: T[];
}

interface BuildDto {
  id: number;
  buildNumber: string;
  status: string;
  queueTime: string;
  _links?: { web?: { href?: string } };
}

interface AttachmentDto {
  name: string;
  _links?: { self?: { href?: string } };
}

/** Read-only Azure DevOps REST client. */
export class AdoClient {
  constructor(private readonly context: AdoContext) {}

  async listDefinitions(): Promise<PipelineDefinition[]> {
    const url = this.projectUrl(`build/definitions?api-version=${API_VERSION}`);
    const { value = [] } = await this.getJson<ListResponse<PipelineDefinition>>(url);
    return value
      .map(({ id, name }) => ({ id, name }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  async listRuns(definitionId: number, top: number): Promise<MonitorRun[]> {
    const url = this.projectUrl(
      `build/builds?definitions=${definitionId}&$top=${top}&statusFilter=all&queryOrder=queueTimeDescending&api-version=${API_VERSION}`
    );
    const { value = [] } = await this.getJson<ListResponse<BuildDto>>(url);
    return value.map((build) => ({
      id: build.id,
      number: build.buildNumber,
      status: build.status,
      queuedAt: build.queueTime,
      webUrl: build._links?.web?.href ?? '',
    }));
  }

  async listSnapshots(runId: number): Promise<AttachmentRef[]> {
    const url = this.projectUrl(
      `build/builds/${runId}/attachments/${ATTACHMENT_TYPE}?api-version=${ATTACHMENT_API_VERSION}`
    );
    const { value = [] } = await this.getJson<ListResponse<AttachmentDto>>(url);
    return value.flatMap(({ name, _links }) => {
      const ids = /\/builds\/\d+\/([^/]+)\/([^/]+)\/attachments\//i.exec(_links?.self?.href ?? '');
      return ids ? [{ name, timelineId: ids[1], recordId: ids[2] }] : [];
    });
  }

  /** The address is rebuilt from ids so that the token only ever goes to our own collection. */
  getSnapshot(runId: number, ref: AttachmentRef): Promise<unknown> {
    return this.getJson(
      this.projectUrl(
        `build/builds/${runId}/${ref.timelineId}/${ref.recordId}/attachments/${ATTACHMENT_TYPE}/${encodeURIComponent(ref.name)}?api-version=${ATTACHMENT_API_VERSION}`
      )
    );
  }

  private projectUrl(path: string): string {
    const { collectionUrl, projectName } = this.context;
    return `${collectionUrl}/${encodeURIComponent(projectName)}/_apis/${path}`;
  }

  private async getJson<T>(url: string): Promise<T> {
    const response = await fetch(url, {
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${await this.context.getToken()}`,
      },
    });
    if (!response.ok) {
      throw new Error(`Azure DevOps answered HTTP ${response.status} ${response.statusText}`.trim());
    }
    // An expired session is answered with a 203 and an HTML sign-in page.
    if (response.status === 203) {
      throw new Error('Azure DevOps returned a sign-in page. Reload the page and sign in again.');
    }
    return (await response.json()) as T;
  }
}
