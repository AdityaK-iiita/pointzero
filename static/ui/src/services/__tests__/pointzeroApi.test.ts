import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.hoisted(() => vi.fn());

vi.mock('../../bridge', () => ({
  invoke: invokeMock,
}));

import { pointzeroApi } from '../pointzeroApi';

beforeEach(() => {
  invokeMock.mockReset();
  invokeMock.mockResolvedValue({ ok: true });
});

describe('pointzeroApi resolver contracts', () => {
  it('invokes exact Core Operation & Assurance resolver names and payloads', async () => {
    await pointzeroApi.listOperations();
    expect(invokeMock).toHaveBeenCalledWith('listOperations');

    await pointzeroApi.evaluateCoreOperation('op-1');
    expect(invokeMock).toHaveBeenCalledWith('evaluateCoreOperation', { operationId: 'op-1' });

    await pointzeroApi.authorizeCoreOperation({
      operationId: 'op-1',
      explanation: 'Verified by independent approver',
    });
    expect(invokeMock).toHaveBeenCalledWith('authorizeCoreOperation', {
      operationId: 'op-1',
      explanation: 'Verified by independent approver',
    });

    await pointzeroApi.revokeCoreOperationAuthorization({
      operationId: 'op-1',
      authorizationId: 'auth-1',
      reason: 'Stage 2 deviation',
    });
    expect(invokeMock).toHaveBeenCalledWith('revokeCoreOperationAuthorization', {
      operationId: 'op-1',
      authorizationId: 'auth-1',
      reason: 'Stage 2 deviation',
    });

    await pointzeroApi.recordOperationObservation({
      operationId: 'op-1',
      sourceType: 'HUMAN',
      sourceName: 'Engineer',
      reference: { entityType: 'TASK', entityId: 't2' },
      subject: 'controller-hw-compat',
      value: { type: 'UNKNOWN', reason: 'Unvalidated revision' },
    });
    expect(invokeMock).toHaveBeenCalledWith('recordOperationObservation', {
      operationId: 'op-1',
      sourceType: 'HUMAN',
      sourceName: 'Engineer',
      reference: { entityType: 'TASK', entityId: 't2' },
      subject: 'controller-hw-compat',
      value: { type: 'UNKNOWN', reason: 'Unvalidated revision' },
    });

    await pointzeroApi.updateCoreTaskStatus({
      operationId: 'op-1',
      taskId: 't2',
      targetLifecycle: 'BLOCKED',
      expectedAggregateVersion: 3,
      overrideReason: 'Holding on rev C verification',
    });
    expect(invokeMock).toHaveBeenCalledWith('updateCoreTaskStatus', {
      operationId: 'op-1',
      taskId: 't2',
      targetLifecycle: 'BLOCKED',
      expectedAggregateVersion: 3,
      overrideReason: 'Holding on rev C verification',
    });

    await pointzeroApi.seedFlagshipFirmwareScenario('FW');
    expect(invokeMock).toHaveBeenCalledWith('seedFlagshipFirmwareScenario', { projectKey: 'FW' });

    await pointzeroApi.executeCoreRecoveryPath({
      operationId: 'op-1',
      recoveryPathId: 'rec-1',
      expectedStateVersion: 2,
      reason: 'Stage 2 hardware revision Rev-C lacks compatibility evidence',
    });
    expect(invokeMock).toHaveBeenCalledWith('executeCoreRecoveryPath', {
      operationId: 'op-1',
      recoveryPathId: 'rec-1',
      expectedStateVersion: 2,
      reason: 'Stage 2 hardware revision Rev-C lacks compatibility evidence',
    });

    await pointzeroApi.exportCoreOperationMarkdown('op-1');
    expect(invokeMock).toHaveBeenCalledWith('exportCoreOperationMarkdown', {
      operationId: 'op-1',
    });
  });

  it('invokes authority bootstrap and grant resolvers cleanly', async () => {
    await pointzeroApi.getAuthorityStatus();
    expect(invokeMock).toHaveBeenCalledWith('getAuthorityStatus', {});

    await pointzeroApi.grantOperationalApprover({
      operationId: 'grant-1',
      accountId: 'acc-approver',
      reason: 'Bootstrap approver',
    });
    expect(invokeMock).toHaveBeenCalledWith('grantOperationalApprover', {
      operationId: 'grant-1',
      accountId: 'acc-approver',
      reason: 'Bootstrap approver',
    });
  });
});
