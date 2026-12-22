import { describe, expect, it } from 'vitest';
import { Operation, OperationLifecycle } from '../../domain/operation';
import { evaluateOperationTransitionEvent } from '../operation-transition-event-evaluator';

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

function makeContext() {
  return {
    eventId: 'event-1',
    actorId: 'actor-1',
    reason: 'All readiness requirements have been satisfied.',
    transitionedAt: timestamp,
    operation: makeOperation(),
    targetLifecycle: 'READY' as OperationLifecycle,
    expectedStateVersion: 1,
  };
}

describe('evaluateOperationTransitionEvent', () => {
  it('creates an event for a successful transition', () => {
    const result = evaluateOperationTransitionEvent(makeContext());

    expect(result.event).toMatchObject({
      id: 'event-1',
      operationId: 'operation-1',
      from: 'PLANNED',
      to: 'READY',
      actorId: 'actor-1',
      previousStateVersion: 1,
      resultingStateVersion: 2,
    });
  });

  it('returns the updated operation alongside the event', () => {
    const result = evaluateOperationTransitionEvent(makeContext());

    expect(result.operation.lifecycle).toBe('READY');
    expect(result.operation.stateVersion).toBe(2);
  });

  it('preserves the original operation', () => {
    const context = makeContext();
    const original = { ...context.operation };

    evaluateOperationTransitionEvent(context);

    expect(context.operation).toEqual(original);
  });

  it('rejects an unknown actor', () => {
    const context = makeContext();
    context.actorId = 'unknown-actor';

    expect(() => evaluateOperationTransitionEvent(context))
      .toThrow(/known transition actor/);
  });

  it('rejects a missing actor', () => {
    const context = makeContext();
    context.actorId = '';

    expect(() => evaluateOperationTransitionEvent(context))
      .toThrow(/known transition actor/);
  });

  it('rejects a missing event ID', () => {
    const context = makeContext();
    context.eventId = '';

    expect(() => evaluateOperationTransitionEvent(context))
      .toThrow(/event ID/);
  });

  it('rejects a missing reason', () => {
    const context = makeContext();
    context.reason = '';

    expect(() => evaluateOperationTransitionEvent(context))
      .toThrow(/reason/);
  });

  it('does not produce an event for an invalid transition', () => {
    const context = makeContext();
    context.targetLifecycle = 'COMPLETED';

    expect(() => evaluateOperationTransitionEvent(context))
      .toThrow(/Invalid operation lifecycle transition/);
  });

  it('records exact state-version continuity', () => {
    const context = makeContext();
    context.operation.stateVersion = 7;
    context.expectedStateVersion = 7;

    const result = evaluateOperationTransitionEvent(context);

    expect(result.event.previousStateVersion).toBe(7);
    expect(result.event.resultingStateVersion).toBe(8);
    expect(result.operation.stateVersion).toBe(8);
  });

  it('records the exact transition timestamp', () => {
    const context = makeContext();
    context.transitionedAt = '2026-12-15T12:30:00.000Z';

    const result = evaluateOperationTransitionEvent(context);

    expect(result.event.transitionedAt).toBe(context.transitionedAt);
    expect(result.operation.updatedAt).toBe(context.transitionedAt);
  });

  it('rejects stale versions without producing an event', () => {
    const context = makeContext();
    context.expectedStateVersion = 0;

    expect(() => evaluateOperationTransitionEvent(context))
      .toThrow(/Stale operation update/);
  });
});