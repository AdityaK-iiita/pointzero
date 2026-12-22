
import { enqueueAuthorityOperation } from './authority-operations-queue';
import { listQueuedAuthorityOperations } from './operational-approver-repository';

interface RecoveryContext {
  installContext?: string;
}

export async function handler(
  _event: unknown,
  context: RecoveryContext,
): Promise<void> {
  const installationAri = context.installContext;

  if (
    typeof installationAri !== 'string' ||
    !installationAri.startsWith('ari:')
  ) {
    throw new Error('A verified installation context is required.');
  }

  const operations = await listQueuedAuthorityOperations(
    installationAri,
    50,
  );

  for (const operation of operations) {
    await enqueueAuthorityOperation(
      operation.operationId,
      installationAri,
    );
  }

  console.log(
    `[PointZero] Re-enqueued ${operations.length} pending authority operations.`,
  );
}
