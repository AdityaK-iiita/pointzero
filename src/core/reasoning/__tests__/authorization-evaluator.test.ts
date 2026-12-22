import { describe, expect, it } from 'vitest';

import { Operation } from '../../domain/operation';
import { OperationDecision } from '../../domain/decision';
import { evaluateAuthorization } from '../authorization-evaluator';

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

function makeDecision(
  outcome: OperationDecision['outcome'] = 'PERMIT',
): OperationDecision {
  return {
    id: 'decision-1',
    operationId: 'operation-1',
    assessmentId: 'assessment-1',
    outcome,
    explanation: 'Test decision.',
    decidedAt: timestamp,
    operationStateVersion: 1,
    reasoningVersion: '1.0.0',
  };
}

function makeContext() {
  return {
    authorizationId: 'authorization-1',
    authorizedAt: timestamp,
    actorId: 'actor-1',
    explanation: 'Explicit approval granted.',
    operation: makeOperation(),
    decision: makeDecision(),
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

describe('evaluateAuthorization', () => {
  it('authorizes a valid PERMIT decision', () => {
    const authorization = evaluateAuthorization(makeContext());

    expect(authorization).toMatchObject({
      id: 'authorization-1',
      operationId: 'operation-1',
      decisionId: 'decision-1',
      actorId: 'actor-1',
      outcome: 'AUTHORIZED',
      operationStateVersion: 1,
    });
  });

  it('rejects a DENY decision', () => {
    const context = makeContext();
    context.decision = makeDecision('DENY');

    expect(() => evaluateAuthorization(context))
      .toThrow(/DENY decision/);
  });

  it('rejects a DEFER decision', () => {
    const context = makeContext();
    context.decision = makeDecision('DEFER');

    expect(() => evaluateAuthorization(context))
      .toThrow(/DEFER decision/);
  });

  it('rejects a decision belonging to another operation', () => {
    const context = makeContext();
    context.decision.operationId = 'another-operation';

    expect(() => evaluateAuthorization(context))
      .toThrow(/another operation/);
  });

  it('rejects a stale operation state', () => {
    const context = makeContext();
    context.operation.stateVersion = 2;

    expect(() => evaluateAuthorization(context))
      .toThrow(/stale operation state/);
  });

  it('rejects an invalid decision', () => {
    const context = makeContext();
    context.decision.id = '';

    expect(() => evaluateAuthorization(context))
      .toThrow(/invalid decision/);
  });

  it('rejects an unknown actor', () => {
  const context = makeContext();
  context.actorId = 'unknown-actor';

  expect(() => evaluateAuthorization(context))
    .toThrow(/not an active designated operational approver/);
});

it('rejects a missing actor', () => {
  const context = makeContext();
  context.actorId = '';

  expect(() => evaluateAuthorization(context))
    .toThrow(/not an active designated operational approver/);
});

  it('rejects a missing explanation', () => {
    const context = makeContext();
    context.explanation = '';

    expect(() => evaluateAuthorization(context))
      .toThrow(/Authorization invariant violation/);
  });

  it('preserves operation lifecycle', () => {
    const context = makeContext();
    const originalLifecycle = context.operation.lifecycle;

    evaluateAuthorization(context);

    expect(context.operation.lifecycle).toBe(originalLifecycle);
  });

  it('preserves decision and operation references', () => {
    const authorization = evaluateAuthorization(makeContext());

    expect(authorization.operationId).toBe('operation-1');
    expect(authorization.decisionId).toBe('decision-1');
    expect(authorization.operationStateVersion).toBe(1);
  });
  it('rejects an actor who is not designated', () => {
  const context = makeContext();
  context.actorId = 'actor-2';

  expect(() => evaluateAuthorization(context))
    .toThrow(/not an active designated operational approver/);
});

it('rejects an inactive designated approver', () => {
  const context = makeContext();
  context.approverRegistry.approvers[0].active = false;

  expect(() => evaluateAuthorization(context))
    .toThrow(/not an active designated operational approver/);
});

it('rejects an invalid approver registry', () => {
  const context = makeContext();
  context.approverRegistry.approvers.push({
    actorId: 'actor-1',
    active: true,
    designatedAt: timestamp,
  });

  expect(() => evaluateAuthorization(context))
    .toThrow(/Invalid operational approver registry/);
});
});