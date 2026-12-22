import { describe, expect, it } from 'vitest';
import { Operation } from '../../domain/operation';
import { evaluateOperationTransition } from '../operation-transition-evaluator';

const timestamp = '2026-12-15T10:00:00.000Z';

function makeOperation(
  lifecycle: Operation['lifecycle'] = 'PLANNED',
): Operation {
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
    lifecycle,
    createdAt: timestamp,
    updatedAt: timestamp,
    stateVersion: 1,
  };
}

function transition(
  operation: Operation,
  targetLifecycle: Operation['lifecycle'],
  expectedStateVersion = operation.stateVersion,
) {
  return evaluateOperationTransition({
    operation,
    targetLifecycle,
    transitionedAt: timestamp,
    expectedStateVersion,
  });
}

describe('evaluateOperationTransition', () => {
  it('transitions PLANNED to READY', () => {
    expect(transition(makeOperation(), 'READY').lifecycle).toBe('READY');
  });

  it('increments stateVersion exactly once', () => {
    expect(transition(makeOperation(), 'READY').stateVersion).toBe(2);
  });

  it('updates the operation timestamp', () => {
    const result = transition(makeOperation(), 'READY');
    expect(result.updatedAt).toBe(timestamp);
  });

  it('preserves the original operation', () => {
    const operation = makeOperation();
    const original = { ...operation };

    transition(operation, 'READY');

    expect(operation).toEqual(original);
  });

  it('rejects an invalid transition', () => {
    expect(() => transition(makeOperation(), 'COMPLETED'))
      .toThrow(/Invalid operation lifecycle transition/);
  });

  it('rejects a transition to the current state', () => {
    expect(() => transition(makeOperation(), 'PLANNED'))
      .toThrow(/already in the requested lifecycle state/);
  });

  it.each(['COMPLETED', 'FAILED', 'CANCELLED'] as const)(
    'prevents transitions out of terminal state %s',
    lifecycle => {
      expect(() => transition(makeOperation(lifecycle), 'IN_PROGRESS'))
        .toThrow(/Invalid operation lifecycle transition/);
    },
  );

  it('rejects an invalid state version', () => {
    const operation = makeOperation();
    operation.stateVersion = -1;

    expect(() => transition(operation, 'READY'))
      .toThrow(/version/);
  });

  it('rejects an invalid transition timestamp', () => {
    expect(() =>
      evaluateOperationTransition({
        operation: makeOperation(),
        targetLifecycle: 'READY',
        transitionedAt: 'invalid-date',
        expectedStateVersion: 1,
      }),
    ).toThrow(/timestamp/);
  });

  it('allows recovery to resume execution', () => {
    const result = transition(makeOperation('RECOVERING'), 'IN_PROGRESS');

    expect(result.lifecycle).toBe('IN_PROGRESS');
    expect(result.stateVersion).toBe(2);
  });

  it('allows cancellation from READY', () => {
    expect(transition(makeOperation('READY'), 'CANCELLED').lifecycle)
      .toBe('CANCELLED');
  });

  it('rejects a stale expected version', () => {
    expect(() => transition(makeOperation(), 'READY', 0))
      .toThrow(/Stale operation update/);
  });

  it('rejects an expected version from an outdated concurrent read', () => {
    const operation = makeOperation();

    const firstUpdate = transition(operation, 'READY', 1);

    expect(firstUpdate.stateVersion).toBe(2);

    expect(() => transition(firstUpdate, 'CANCELLED', 1))
      .toThrow(/Stale operation update/);
  });

  it('rejects a missing or invalid expected version', () => {
    expect(() =>
      transition(makeOperation(), 'READY', -1),
    ).toThrow(/Expected operation state version/);
  });
});