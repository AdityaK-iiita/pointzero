import {
  ensureAuthorityAuditEvent,
  getApproverRevocationOperation,
  getAuthorityOperation,
  grantOperationalApprover,
  isOperationalApprover,
  listOperationalApprovers,
  markAuthorityOperationApplied,
  markAuthorityOperationRejected,
  applyLegacyApproverMigration,
  revokeApproverForOperation,
  AuthorityPolicyError
} from './operational-approver-repository';

async function confirmAuthorityOperationApplied(
  operationId: string,
): Promise<void> {
  const updated = await markAuthorityOperationApplied(operationId);

  if (updated) return;

  const latest = await getAuthorityOperation(operationId);

  if (!latest || latest.status !== 'APPLIED') {
    throw new Error(
      'Authority operation could not be confirmed as applied.',
    );
  }
}

async function confirmAuthorityOperationRejected(
  operationId: string,
  reason: string,
): Promise<void> {
  const updated = await markAuthorityOperationRejected(
    operationId,
    reason,
  );

  if (updated) return;

  const latest = await getAuthorityOperation(operationId);

  if (
    !latest ||
    latest.status !== 'REJECTED' ||
    latest.failureReason !== reason
  ) {
    throw new Error(
      'Authority operation rejection could not be confirmed.',
    );
  }
}

export async function processAuthorityOperation(
  operationId: string,
  installationAri: string,
): Promise<void> {
  const operation = await getAuthorityOperation(operationId);

  if (!operation) {
    throw new Error('Authority operation does not exist.');
  }

  if (operation.installationAri !== installationAri) {
    throw new Error('Authority operation installation mismatch.');
  }

  if (operation.status !== 'QUEUED') {
    return;
  }

  if (operation.operationType === 'LEGACY_MIGRATION') {
  if (operation.actorAccountId !== operation.targetAccountId) {
    await confirmAuthorityOperationRejected(
      operationId,
      'A legacy migration must be requested by the account being migrated.',
    );
    return;
  }

  try {
    await applyLegacyApproverMigration(
      installationAri,
      operation.targetAccountId,
    );
  } catch (error) {
    if (error instanceof AuthorityPolicyError) {
      await confirmAuthorityOperationRejected(
        operationId,
        error.message,
      );
      return;
    }

    throw error;
  }

  await confirmAuthorityOperationApplied(operationId);
  return;
}

  if (operation.operationType === 'GRANT') {
    const { targetAccountId, actorAccountId, reason } = operation;

    if (await isOperationalApprover(installationAri, targetAccountId)) {
      await confirmAuthorityOperationRejected(
        operationId,
        'The target account is already an active operational approver.',
      );
      return;
    }

    const activeApprovers = await listOperationalApprovers(installationAri);
    if (
      activeApprovers.length > 0 &&
      !(await isOperationalApprover(installationAri, actorAccountId))
    ) {
      await confirmAuthorityOperationRejected(
        operationId,
        'The requesting account is no longer an active operational approver.',
      );
      return;
    }

    await ensureAuthorityAuditEvent(
      operationId,
      installationAri,
      targetAccountId,
      actorAccountId,
      'GRANT_REQUESTED',
      reason,
    );

    await grantOperationalApprover(
      installationAri,
      targetAccountId,
      actorAccountId,
    );

    await ensureAuthorityAuditEvent(
      operationId,
      installationAri,
      targetAccountId,
      actorAccountId,
      'GRANT_APPLIED',
      reason,
    );

    await confirmAuthorityOperationApplied(operationId);
    return;
  }

  if (operation.operationType !== 'REVOCATION') {
    throw new Error('Unsupported authority operation type.');
  }

  const {
    targetAccountId,
    actorAccountId,
    reason,
  } = operation;

  if (!(await isOperationalApprover(installationAri, actorAccountId))) {
    await confirmAuthorityOperationRejected(
      operationId,
      'The requesting account is no longer an active operational approver.',
    );
    return;
  }

  if (targetAccountId === actorAccountId) {
    await confirmAuthorityOperationRejected(
        operationId,
        'Self-revocation is not allowed.',
    );
    return;
  }

  const existingRevocation = await getApproverRevocationOperation(
    installationAri,
    targetAccountId,
  );

  if (existingRevocation === operationId) {
    await ensureAuthorityAuditEvent(
      operationId,
      installationAri,
      targetAccountId,
      actorAccountId,
      'REVOCATION_REQUESTED',
      reason,
    );

    await ensureAuthorityAuditEvent(
      operationId,
      installationAri,
      targetAccountId,
      actorAccountId,
      'REVOCATION_APPLIED',
      reason,
    );

    await confirmAuthorityOperationApplied(operationId);
    return;
  }

  if (existingRevocation !== null) {
    await confirmAuthorityOperationRejected(
      operationId,
      'The target approver was revoked by another operation.',
    );
    return;
  }

  if (!(await isOperationalApprover(installationAri, targetAccountId))) {
    await confirmAuthorityOperationRejected(
      operationId,
      'The target is not an active operational approver.',
    );
    return;
  }

  const activeApprovers = await listOperationalApprovers(installationAri);

  if (activeApprovers.length <= 1) {
    await confirmAuthorityOperationRejected(
      operationId,
      'The last active operational approver cannot be revoked.',
    );
    return;
  }

  await ensureAuthorityAuditEvent(
    operationId,
    installationAri,
    targetAccountId,
    actorAccountId,
    'REVOCATION_REQUESTED',
    reason,
  );

  const revoked = await revokeApproverForOperation(
    installationAri,
    targetAccountId,
    operationId,
  );

  if (!revoked) {
    const attribution = await getApproverRevocationOperation(
      installationAri,
      targetAccountId,
    );

    if (attribution !== operationId) {
      throw new Error('Approver revocation could not be confirmed.');
    }
  }

  await ensureAuthorityAuditEvent(
    operationId,
    installationAri,
    targetAccountId,
    actorAccountId,
    'REVOCATION_APPLIED',
    reason,
  );

  await confirmAuthorityOperationApplied(operationId);
}