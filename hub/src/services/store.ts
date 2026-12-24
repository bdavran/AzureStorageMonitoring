import * as SDK from 'azure-devops-extension-sdk';
import { MonitorData, ServerDocument, SummaryDocument } from '../types';

const EXTENSION_DATA_SERVICE_ID = 'ms.vss-features.extension-data-service';
/** Also named in collector/lib/AzureDevOps.ps1 */
const COLLECTION = 'MonitorV1';
const SUMMARY_ID = '_summary';

interface DataService {
  getExtensionDataManager(
    extensionId: string,
    accessToken: string
  ): Promise<{ getDocuments(collection: string, options: { scopeType: string }): Promise<unknown[]> }>;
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
  return { summary, servers, warnings };
}

export async function loadMonitorData(): Promise<MonitorData | null> {
  const service = await SDK.getService<DataService>(EXTENSION_DATA_SERVICE_ID);
  const manager = await service.getExtensionDataManager(
    SDK.getExtensionContext().id,
    await SDK.getAccessToken()
  );
  let documents: unknown[];
  try {
    documents = await manager.getDocuments(COLLECTION, { scopeType: 'Default' });
  } catch (cause) {
    const { status, message, serverError } = (cause ?? {}) as ServiceError;
    // The collection only exists after the first write.
    if (status === 404 || serverError?.typeKey === 'DocumentCollectionDoesNotExistException') return null;
    const text = message ?? 'Azure DevOps did not say why.';
    throw new Error(`The data could not be read. ${status ? `HTTP ${status}: ` : ''}${text}`);
  }
  return parseMonitorData(documents);
}
