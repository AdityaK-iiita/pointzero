
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthorityOperation } from '../operational-approver-repository';

const state = vi.hoisted(() => ({
  operation: null as AuthorityOperation | null,
  approvers: new Set<string>(),
  revokedBy: null as string | null,
  events: new Set<string>(),
  grant: vi.fn(),
  migration: vi.fn(),
  revoke: vi.fn(),
  applied: vi.fn(),
  rejected: vi.fn(),
  getOperation: vi.fn(),
  isApprover: vi.fn(),
  listApprovers: vi.fn(),
  getRevocation: vi.fn(),
  ensureEvent: vi.fn(),
}));

vi.mock('../operational-approver-repository', async (importOriginal) => {
  const actual = await importOriginal<
    typeof import('../operational-approver-repository')
  >();

  return {
    ...actual,
    getAuthorityOperation: state.getOperation,
    isOperationalApprover: state.isApprover,
    listOperationalApprovers: state.listApprovers,
    getApproverRevocationOperation: state.getRevocation,
    ensureAuthorityAuditEvent: state.ensureEvent,
    markAuthorityOperationApplied: state.applied,
    markAuthorityOperationRejected: state.rejected,
    applyLegacyApproverMigration: state.migration,
    grantOperationalApprover: state.grant,
    revokeApproverForOperation: state.revoke,
  };
});

import { processAuthorityOperation } from '../authority-operations-processor';

const installation = 'ari:cloud:site::site/test';
const actor = 'account-actor';
const target = 'account-target';
const operationId = 'operation-1';

function makeOperation(
  overrides: Partial<AuthorityOperation> = {},
): AuthorityOperation {
  return {
    operationId,
    installationAri: installation,
    operationType: 'REVOCATION',
    targetAccountId: target,
    actorAccountId: actor,
    reason: 'Test revocation',
    status: 'QUEUED',
    createdAtMs: 1,
    updatedAtMs: 1,
    failureReason: null,
    ...overrides,
  };
}

beforeEach(() => {
  vi.clearAllMocks();

  state.operation = makeOperation();
  state.approvers = new Set([actor, target]);
  state.revokedBy = null;
  state.events = new Set();

  state.getOperation.mockImplementation(async () => state.operation);

  state.isApprover.mockImplementation(
    async (_installation: string, account: string) =>
      state.approvers.has(account),
  );

  state.listApprovers.mockImplementation(async () =>
    [...state.approvers].map((accountId) => ({ accountId })),
  );

  state.getRevocation.mockImplementation(async () => state.revokedBy);

  state.ensureEvent.mockImplementation(
    async (_id: string, _installation: string, _target: string,
      _actor: string, eventType: string) => {
      state.events.add(eventType);
    },
  );

  state.revoke.mockImplementation(async () => {
    state.approvers.delete(target);
    state.revokedBy = operationId;
    return true;
  });

  state.grant.mockImplementation(async (_inst: string, grantedTarget: string) => {
    state.approvers.add(grantedTarget);
    return true;
  });

  state.applied.mockImplementation(async () => {
    if (!state.operation) return false;
    state.operation.status = 'APPLIED';
    return true;
  });

  state.rejected.mockImplementation(async (_id: string, reason: string) => {
    if (!state.operation) return false;
    state.operation.status = 'REJECTED';
    state.operation.failureReason = reason;
    return true;
  });
});

describe('processAuthorityOperation', () => {
  it('successfully revokes an approver and records both audit events', async () => {
    await processAuthorityOperation(operationId, installation);

    expect(state.revoke).toHaveBeenCalledWith(
      installation,
      target,
      operationId,
    );
    expect(state.events).toEqual(
      new Set(['REVOCATION_REQUESTED', 'REVOCATION_APPLIED']),
    );
    expect(state.operation?.status).toBe('APPLIED');
  });

  it('rejects revocation when the actor is no longer an approver', async () => {
    state.approvers.delete(actor);

    await processAuthorityOperation(operationId, installation);

    expect(state.operation?.status).toBe('REJECTED');
    expect(state.revoke).not.toHaveBeenCalled();
  });


  it('rejects self-revocation', async () => {
    state.operation = makeOperation({
      targetAccountId: actor,
    });

    await processAuthorityOperation(operationId, installation);

    expect(state.operation?.status).toBe('REJECTED');
    expect(state.operation?.failureReason).toBe(
      'Self-revocation is not allowed.',
    );
    expect(state.revoke).not.toHaveBeenCalled();
  });

  it('rejects revocation when the target is no longer active', async () => {
    state.approvers.delete(target);

    await processAuthorityOperation(operationId, installation);

    expect(state.operation?.status).toBe('REJECTED');
    expect(state.operation?.failureReason).toBe(
      'The target is not an active operational approver.',
    );
    expect(state.revoke).not.toHaveBeenCalled();
  });


  it('rejects revocation of the last active approver', async () => {
    state.approvers.delete(actor);

    state.operation = makeOperation({
      actorAccountId: target,
      targetAccountId: 'another-account',
    });

    state.approvers = new Set([target]);

    await processAuthorityOperation(operationId, installation);

    expect(state.operation?.status).toBe('REJECTED');
    expect(state.revoke).not.toHaveBeenCalled();
  });

  it('does not process an already completed operation again', async () => {
    state.operation = makeOperation({ status: 'APPLIED' });

    await processAuthorityOperation(operationId, installation);

    expect(state.revoke).not.toHaveBeenCalled();
    expect(state.ensureEvent).not.toHaveBeenCalled();
  });

  it('rejects an operation from a different installation', async () => {
    await expect(
      processAuthorityOperation(operationId, 'ari:cloud:site::site/other'),
    ).rejects.toThrow('Authority operation installation mismatch.');

    expect(state.revoke).not.toHaveBeenCalled();
  });

  it('processes a legacy migration successfully', async () => {
    state.operation = makeOperation({
      operationType: 'LEGACY_MIGRATION',
      targetAccountId: actor,
    });

    await processAuthorityOperation(operationId, installation);

    expect(state.migration).toHaveBeenCalledWith(installation, actor);
    expect(state.operation?.status).toBe('APPLIED');
    expect(state.revoke).not.toHaveBeenCalled();
  });

  it('does not swallow unexpected migration errors', async () => {
    state.operation = makeOperation({
      operationType: 'LEGACY_MIGRATION',
      targetAccountId: actor,
    });

    state.migration.mockRejectedValueOnce(new Error('Database unavailable'));

    await expect(
      processAuthorityOperation(operationId, installation),
    ).rejects.toThrow('Database unavailable');
  });

  it('recovers when revocation succeeds but the applied audit event fails', async () => {
  state.ensureEvent
    .mockImplementationOnce(async () => {
      state.events.add('REVOCATION_REQUESTED');
    })
    .mockRejectedValueOnce(new Error('Temporary audit failure'));

  await expect(
    processAuthorityOperation(operationId, installation),
  ).rejects.toThrow('Temporary audit failure');

  expect(state.revokedBy).toBe(operationId);
  expect(state.operation?.status).toBe('QUEUED');

  await processAuthorityOperation(operationId, installation);

  expect(state.operation?.status).toBe('APPLIED');
  expect(state.events).toEqual(
    new Set(['REVOCATION_REQUESTED', 'REVOCATION_APPLIED']),
  );
  expect(state.revoke).toHaveBeenCalledTimes(1);
});

  it('bootstraps the first operational approver via GRANT when registry is empty', async () => {
    state.approvers = new Set();
    state.operation = makeOperation({
      operationType: 'GRANT',
      actorAccountId: 'jira-admin-1',
      targetAccountId: 'approver-1',
      reason: 'Initial installation bootstrap',
    });

    await processAuthorityOperation(operationId, installation);

    expect(state.grant).toHaveBeenCalledWith(installation, 'approver-1', 'jira-admin-1');
    expect(state.events).toEqual(new Set(['GRANT_REQUESTED', 'GRANT_APPLIED']));
    expect(state.operation?.status).toBe('APPLIED');
  });

  it('rejects GRANT when target is already an active operational approver', async () => {
    state.operation = makeOperation({
      operationType: 'GRANT',
      actorAccountId: actor,
      targetAccountId: target,
    });

    await processAuthorityOperation(operationId, installation);

    expect(state.operation?.status).toBe('REJECTED');
    expect(state.operation?.failureReason).toBe(
      'The target account is already an active operational approver.',
    );
    expect(state.grant).not.toHaveBeenCalled();
  });

  it('rejects GRANT when active approvers exist and requester is not an active approver', async () => {
    state.approvers = new Set([actor]);
    state.operation = makeOperation({
      operationType: 'GRANT',
      actorAccountId: 'non-approver',
      targetAccountId: 'new-candidate',
    });

    await processAuthorityOperation(operationId, installation);

    expect(state.operation?.status).toBe('REJECTED');
    expect(state.operation?.failureReason).toBe(
      'The requesting account is no longer an active operational approver.',
    );
    expect(state.grant).not.toHaveBeenCalled();
  });
});
