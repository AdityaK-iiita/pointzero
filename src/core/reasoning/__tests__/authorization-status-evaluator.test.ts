import { describe, expect, it } from 'vitest';

import { Operation } from '../../domain/operation';
import { OperationAuthorization } from '../../domain/authorization';
import { AuthorizationRevocation } from '../../domain/authorization-revocation';

import { evaluateAuthorizationStatus } from '../authorization-status-evaluator';

const timestamp = '2026-12-15T10:00:00.000Z';

function makeOperation(): Operation {
  return {
    id: 'operation-1',
    name: 'Test operation',
    description: 'Test operation description',
    outcome: {
      description: 'Complete the test operation',
      successCriteria: ['Operation completed'],
    },
    scope: {
      included: ['Test scope'],
      excluded: [],
    },
    lifecycle: 'PLANNED',
    createdAt: timestamp,
    updatedAt: timestamp,
    stateVersion: 1,
  };
}

function makeAuthorization(): OperationAuthorization {
  return {
    id: 'authorization-1',
    operationId: 'operation-1',
    decisionId: 'decision-1',
    actorId: 'actor-1',
    outcome: 'AUTHORIZED',
    explanation: 'Explicit approval granted.',
    authorizedAt: timestamp,
    operationStateVersion: 1,
  };
}

function makeRevocation(): AuthorizationRevocation {
  return {
    id: 'revocation-1',
    authorizationId: 'authorization-1',
    operationId: 'operation-1',
    actorId: 'actor-1',
    reason: 'Approval withdrawn.',
    revokedAt: timestamp,
    operationStateVersion: 1,
  };
}

function makeContext() {
  return {
    operation: makeOperation(),
    authorization: makeAuthorization(),
    revocations: [] as AuthorizationRevocation[],
  };
}

describe('evaluateAuthorizationStatus', () => {
  it('returns ACTIVE for a current authorization without revocation', () => {
    expect(evaluateAuthorizationStatus(makeContext())).toBe('ACTIVE');
  });

  it('returns STALE when the operation state version changes', () => {
    const context = makeContext();
    context.operation.stateVersion = 2;

    expect(evaluateAuthorizationStatus(context)).toBe('STALE');
  });

  it('returns REVOKED when an explicit revocation exists', () => {
    const context = makeContext();
    context.revocations.push(makeRevocation());

    expect(evaluateAuthorizationStatus(context)).toBe('REVOKED');
  });

  it('prioritizes REVOKED over STALE', () => {
    const context = makeContext();
    context.operation.stateVersion = 2;
    context.revocations.push(makeRevocation());

    expect(evaluateAuthorizationStatus(context)).toBe('REVOKED');
  });

  it('ignores revocations targeting another authorization', () => {
    const context = makeContext();
    const revocation = makeRevocation();
    revocation.authorizationId = 'another-authorization';
    context.revocations.push(revocation);

    expect(evaluateAuthorizationStatus(context)).toBe('ACTIVE');
  });

  it('rejects an authorization belonging to another operation', () => {
    const context = makeContext();
    context.authorization.operationId = 'another-operation';

    expect(() => evaluateAuthorizationStatus(context))
      .toThrow(/another operation/);
  });

  it('rejects an authorization that was not granted', () => {
    const context = makeContext();
    context.authorization.outcome = 'REJECTED';

    expect(() => evaluateAuthorizationStatus(context))
      .toThrow(/was not granted/);
  });

  it('rejects an invalid revocation', () => {
    const context = makeContext();
    const revocation = makeRevocation();
    revocation.reason = '';
    context.revocations.push(revocation);

    expect(() => evaluateAuthorizationStatus(context))
      .toThrow(/invalid revocation/);
  });

  it('rejects a revocation belonging to another operation', () => {
    const context = makeContext();
    const revocation = makeRevocation();
    revocation.operationId = 'another-operation';
    context.revocations.push(revocation);

    expect(() => evaluateAuthorizationStatus(context))
      .toThrow(/another operation/);
  });

  it('does not mutate the authorization or operation', () => {
    const context = makeContext();
    const originalAuthorization = { ...context.authorization };
    const originalOperation = { ...context.operation };

    evaluateAuthorizationStatus(context);

    expect(context.authorization).toEqual(originalAuthorization);
    expect(context.operation).toEqual(originalOperation);
  });
});