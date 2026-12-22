import { describe, expect, it } from 'vitest';

import { Operation } from '../operation';
import { OperationTransitionEvent } from '../operation-transition-event';
import { validateOperationTransitionHistory } from '../operation-transition-history.validation';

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
    lifecycle: 'IN_PROGRESS',
    createdAt: timestamp,
    updatedAt: timestamp,
    stateVersion: 3,
  };
}

function makeEvents(): OperationTransitionEvent[] {
  return [
    {
      id: 'event-1',
      operationId: 'operation-1',
      from: 'PLANNED',
      to: 'READY',
      actorId: 'actor-1',
      reason: 'Readiness confirmed.',
      transitionedAt: timestamp,
      previousStateVersion: 1,
      resultingStateVersion: 2,
    },
    {
      id: 'event-2',
      operationId: 'operation-1',
      from: 'READY',
      to: 'IN_PROGRESS',
      actorId: 'actor-1',
      reason: 'Execution started.',
      transitionedAt: '2026-12-15T11:00:00.000Z',
      previousStateVersion: 2,
      resultingStateVersion: 3,
    },
  ];
}

describe('validateOperationTransitionHistory', () => {
  it('accepts a continuous valid history', () => {
    expect(
      validateOperationTransitionHistory(makeOperation(), makeEvents()),
    ).toEqual([]);
  });

  it('rejects duplicate event IDs', () => {
    const events = makeEvents();
    events[1].id = events[0].id;

    expect(
      validateOperationTransitionHistory(makeOperation(), events)
        .map(issue => issue.code),
    ).toContain('DUPLICATE_TRANSITION_EVENT_ID');
  });

  it('rejects events belonging to another operation', () => {
    const events = makeEvents();
    events[1].operationId = 'another-operation';

    expect(
      validateOperationTransitionHistory(makeOperation(), events)
        .map(issue => issue.code),
    ).toContain('TRANSITION_HISTORY_OPERATION_MISMATCH');
  });

  it('rejects broken version continuity', () => {
    const events = makeEvents();
    events[1].previousStateVersion = 5;
    events[1].resultingStateVersion = 6;

    expect(
      validateOperationTransitionHistory(makeOperation(), events)
        .map(issue => issue.code),
    ).toContain('BROKEN_TRANSITION_VERSION_CONTINUITY');
  });

  it('rejects broken lifecycle continuity', () => {
    const events = makeEvents();
    events[1].from = 'PAUSED';

    expect(
      validateOperationTransitionHistory(makeOperation(), events)
        .map(issue => issue.code),
    ).toContain('BROKEN_TRANSITION_LIFECYCLE_CONTINUITY');
  });

  it('rejects non-chronological events', () => {
    const events = makeEvents();
    events[1].transitionedAt = '2026-12-15T09:00:00.000Z';

    expect(
      validateOperationTransitionHistory(makeOperation(), events)
        .map(issue => issue.code),
    ).toContain('NON_CHRONOLOGICAL_TRANSITION_HISTORY');
  });

  it('rejects a history whose final lifecycle differs from the operation', () => {
    const operation = makeOperation();
    operation.lifecycle = 'PAUSED';

    expect(
      validateOperationTransitionHistory(operation, makeEvents())
        .map(issue => issue.code),
    ).toContain('TRANSITION_HISTORY_LIFECYCLE_MISMATCH');
  });

  it('rejects a history whose final version differs from the operation', () => {
    const operation = makeOperation();
    operation.stateVersion = 4;

    expect(
      validateOperationTransitionHistory(operation, makeEvents())
        .map(issue => issue.code),
    ).toContain('TRANSITION_HISTORY_VERSION_MISMATCH');
  });

  it('validates individual events', () => {
    const events = makeEvents();
    events[0].actorId = '';

    expect(
      validateOperationTransitionHistory(makeOperation(), events)
        .map(issue => issue.code),
    ).toContain('INVALID_TRANSITION_ACTOR');
  });
});