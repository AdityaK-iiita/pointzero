import { Queue } from '@forge/events';

export interface AuthorityOperationEvent extends Record<string, unknown> {
  operationId: string;
  installationAri: string;
}

const authorityQueue = new Queue({
  key: 'pz-authority-operations',
});

export async function enqueueAuthorityOperation(
  operationId: string,
  installationAri: string,
): Promise<void> {
  if (!operationId.trim() || !installationAri.startsWith('ari:')) {
    throw new Error('Valid authority operation details are required.');
  }

  await authorityQueue.push({
    body: {
      operationId,
      installationAri,
    },
    concurrency: {
      key: 'pz-authority-mutations',
      limit: 1,
    },
  });
}