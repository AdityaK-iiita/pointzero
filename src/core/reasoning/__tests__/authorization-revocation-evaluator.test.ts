import { describe, expect, it } from 'vitest';

import { Operation } from '../../domain/operation';
import { OperationAuthorization } from '../../domain/authorization';
import { evaluateAuthorizationRevocation } from '../authorization-revocation-evaluator';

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

function makeContext() {
  return {
    revocationId: 'revocation-1',
    revokedAt: timestamp,
    actorId: 'actor-1',
    reason: 'Approval withdrawn after new information.',
    operation: makeOperation(),
    authorization: makeAuthorization(),
    approverRegistry: {
      approvers: [
        {
          actorId: 'actor-1',
          active: true,
          designatedAt: timestamp,
        },
      ],
    },
  };
}

describe('evaluateAuthorizationRevocation', () => {
  it('revokes a valid authorization', () => {
    const context = makeContext();

    const revocation = evaluateAuthorizationRevocation(context);

    expect(revocation).toMatchObject({
      id: 'revocation-1',
      authorizationId: 'authorization-1',
      operationId: 'operation-1',
      actorId: 'actor-1',
      reason: 'Approval withdrawn after new information.',
    });
  });

  it('rejects an authorization belonging to another operation', () => {
    const context = makeContext();
    context.authorization.operationId = 'another-operation';

    expect(() => evaluateAuthorizationRevocation(context))
      .toThrow(/another operation/);
  });

  it('rejects an invalid authorization', () => {
    const context = makeContext();
    context.authorization.id = '';

    expect(() => evaluateAuthorizationRevocation(context))
      .toThrow(/invalid authorization/);
  });

  it('rejects an authorization that was not granted', () => {
    const context = makeContext();
    context.authorization.outcome = 'REJECTED';

    expect(() => evaluateAuthorizationRevocation(context))
      .toThrow(/was not granted/);
  });

  it('rejects an unknown actor', () => {
    const context = makeContext();
    context.actorId = 'unknown-actor';

    expect(() => evaluateAuthorizationRevocation(context))
      .toThrow(/not an active designated operational approver/);
  });

  it('rejects an undesignated actor', () => {
    const context = makeContext();
    context.actorId = 'actor-2';

    expect(() => evaluateAuthorizationRevocation(context))
      .toThrow(/not an active designated operational approver/);
  });

  it('rejects an inactive approver', () => {
    const context = makeContext();
    context.approverRegistry.approvers[0].active = false;

    expect(() => evaluateAuthorizationRevocation(context))
      .toThrow(/not an active designated operational approver/);
  });

  it('rejects an invalid approver registry', () => {
    const context = makeContext();
    context.approverRegistry.approvers.push({
      actorId: 'actor-1',
      active: true,
      designatedAt: timestamp,
    });

    expect(() => evaluateAuthorizationRevocation(context))
      .toThrow(/Invalid operational approver registry/);
  });

  it('rejects a missing revocation reason', () => {
    const context = makeContext();
    context.reason = '';

    expect(() => evaluateAuthorizationRevocation(context))
      .toThrow(/revocation invariant violation/);
  });

  it('preserves the original authorization', () => {
    const context = makeContext();
    const original = { ...context.authorization };

    evaluateAuthorizationRevocation(context);

    expect(context.authorization).toEqual(original);
  });

  it('does not change the operation lifecycle', () => {
    const context = makeContext();
    const originalLifecycle = context.operation.lifecycle;

    evaluateAuthorizationRevocation(context);

    expect(context.operation.lifecycle).toBe(originalLifecycle);
  });
});