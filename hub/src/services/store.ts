import * as SDK from 'azure-devops-extension-sdk';
import { MonitorData, ServerDocument, SummaryDocument } from '../types';

const EXTENSION_DATA_SERVICE_ID = 'ms.vss-features.extension-data-service';
/** Also named in collector/lib/AzureDevOps.ps1 */
const COLLECTION = 'MonitorV1';
const SUMMARY_ID = '_summary';
const REQUEST_ID = '_request';

interface DataManager {
  getDocuments(collection: string, options: { scopeType: string }): Promise<unknown[]>;
  setDocument(collection: string, document: object, options: { scopeType: string }): Promise<unknown>;
}

interface DataService {
  getExtensionDataManager(extensionId: string, accessToken: string): Promise<DataManager>;
}

/** Azure DevOps rejects with plain objects, not with Error instances. */
interface ServiceError {
  status?: number;
  message?: string;
  serverError?: { typeKey?: string };
}

function isServerDocument(value: unknown): value is ServerDocument {
  const candidate = value as Partial<ServerDocument> | null;
  return typeof candidate?.name === 'string' && Array.isArray(candidate.pools) && Array.isArray(candidate.disks);
}

/** Returns null until the collector has finished its first run. */
export function parseMonitorData(documents: unknown[]): MonitorData | null {
  const byId = new Map(documents.map((d) => [(d as { id?: unknown } | null)?.id, d]));
  const summary = byId.get(SUMMARY_ID) as SummaryDocument | undefined;
  if (!summary) return null;
  if (summary.schemaVersion !== 1) {
    throw new Error('The collector is newer than this page. Update the extension.');
  }

  const servers: ServerDocument[] = [];
  const warnings = [...summary.warnings];
  for (const id of summary.servers) {
    const server = byId.get(id);
    if (isServerDocument(server)) servers.push(server);
    else warnings.push(`The data of ${id} is missing or damaged. The next collector run replaces it.`);
  }
  const request = (byId.get(REQUEST_ID) as { requestId?: unknown } | undefined)?.requestId;
  const pendingRequest = typeof request === 'string' && request !== summary.handledRequest ? request : null;
  return { summary, servers, warnings, pendingRequest };
}

async function getManager(): Promise<DataManager> {
  const service = await SDK.getService<DataService>(EXTENSION_DATA_SERVICE_ID);
  return service.getExtensionDataManager(SDK.getExtensionContext().id, await SDK.getAccessToken());
}

function describeFailure(what: string, cause: unknown): Error {
  const { status, message } = (cause ?? {}) as ServiceError;
  return new Error(`${what} ${status ? `HTTP ${status}: ` : ''}${message ?? 'Azure DevOps did not say why.'}`);
}

/** The only thing this page ever writes. The collector looks for it every minute. */
export async function requestMeasurement(): Promise<void> {
  const requestId = `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
  const manager = await getManager();
  try {
    await manager.setDocument(COLLECTION, { id: REQUEST_ID, __etag: -1, requestId }, { scopeType: 'Default' });
  } catch (cause) {
    throw describeFailure('The request could not be saved.', cause);
  }
}

export async function loadMonitorData(): Promise<MonitorData | null> {
  const manager = await getManager();
  let documents: unknown[];
  try {
    documents = await manager.getDocuments(COLLECTION, { scopeType: 'Default' });
  } catch (cause) {
    const { status, serverError } = (cause ?? {}) as ServiceError;
    // The collection only exists after the first write.
    if (status === 404 || serverError?.typeKey === 'DocumentCollectionDoesNotExistException') return null;
    throw describeFailure('The data could not be read.', cause);
  }
  return parseMonitorData(documents);
}
