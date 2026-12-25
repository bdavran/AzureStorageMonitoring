import * as SDK from 'azure-devops-extension-sdk';

const HANDSHAKE_TIMEOUT_MS = 10_000;

/** Connects the page to the Azure DevOps window around it. */
export async function connectToAdo(): Promise<void> {
  if (window.self === window.top) {
    throw new Error('Open this page in Azure DevOps, under Collection settings → Extensions → Storage Monitor.');
  }
  await Promise.race([
    SDK.init({ loaded: false }).then(() => SDK.ready()),
    new Promise<never>((_, reject) =>
      window.setTimeout(
        () => reject(new Error('Azure DevOps did not answer the extension.')),
        HANDSHAKE_TIMEOUT_MS
      )
    ),
  ]);
  await SDK.notifyLoadSucceeded();
}
