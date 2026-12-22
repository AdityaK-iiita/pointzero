
import { AsyncEvent } from '@forge/events';
import { processAuthorityOperation } from './authority-operations-processor';
import { AuthorityOperationEvent } from './authority-operations-queue';

interface ConsumerContext {
  installContext: string;
}

export async function handler(
  event: AsyncEvent<AuthorityOperationEvent>,
  context: ConsumerContext,
): Promise<void> {
  const { operationId, installationAri } = event.body;

  if (
    typeof operationId !== 'string' ||
    !operationId.trim() ||
    typeof installationAri !== 'string' ||
    !installationAri.startsWith('ari:')
  ) {
    throw new Error('Invalid authority operation queue event.');
  }

  if (
    typeof context.installContext !== 'string' ||
    !context.installContext.startsWith('ari:') ||
    context.installContext !== installationAri
  ) {
    throw new Error('Authority operation installation context mismatch.');
  }

  if (event.queueName !== 'pz-authority-operations') {
    throw new Error('Unexpected authority operation queue.');
  }

  await processAuthorityOperation(
    operationId,
    context.installContext,
  );
}
