import { describe, expect, it } from 'vitest';

import { Operation } from '../operation';
import { OperationalTask } from '../task';
import { OperationTransitionEvent } from '../operation-transition-event';
import { validateOperationIntegrity } from '../operation-integrity.validation';

const timestamp = '2026-12-15T10:00:00.000Z';

const operation: Operation = {
  id: 'operation-1',
  name: 'Test operation',
  description: 'Test operation description',
  outcome: {
    description: 'Complete the operation',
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

const task: OperationalTask = {
  id: 'task-1',
  operationId: 'operation-1',
  name: 'Execute migration',
  description: 'Execute the database migration',
  lifecycle: 'NOT_STARTED',
  dependencies: [],
  requiredResources: [],
  duration: {
    minimumMinutes: 10,
    expectedMinutes: 15,
    maximumMinutes: 20,
  },
  reversibility: 'REVERSIBLE',
};

const events: OperationTransitionEvent[] = [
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

describe('validateOperationIntegrity', () => {
  it('accepts a valid operation, task, and transition history', () => {
    expect(
      validateOperationIntegrity(operation, [task], events),
    ).toEqual([]);
  });

  it('rejects tasks belonging to another operation', () => {
    const invalidTask = {
      ...task,
      operationId: 'another-operation',
    };

    expect(
      validateOperationIntegrity(operation, [invalidTask], events)
        .map(issue => issue.code),
    ).toContain('TASK_OPERATION_MISMATCH');
  });

  it('rejects duplicate task IDs', () => {
    expect(
      validateOperationIntegrity(operation, [task, task], events)
        .map(issue => issue.code),
    ).toContain('DUPLICATE_TASK_ID');
  });

  it('rejects invalid recovery paths', () => {
    const invalidRecovery = {
      id: 'recovery-1',
      operationId: 'operation-1',
      name: 'Restore database',
      trigger: {
        id: 'trigger-1',
        type: 'TASK_FAILURE' as const,
        description: 'Migration failed',
        sourceTaskIds: ['missing-task'],
      },
      prerequisites: [],
      recoveryTaskIds: ['task-1'],
      outcome: {
        description: 'Database restored',
        acceptableStateCriteria: ['Integrity verified'],
      },
      maximumDurationMinutes: 45,
      durationEstimate: {
        minimumMinutes: 20,
        expectedMinutes: 30,
        maximumMinutes: 40,
      },
    };

    expect(
      validateOperationIntegrity(
        operation,
        [task],
        events,
        [invalidRecovery],
      ).map(issue => issue.code),
    ).toContain('MISSING_TRIGGER_SOURCE_TASK');
  });

  it('rejects broken transition history', () => {
    const invalidEvents = [...events];
    invalidEvents[1] = {
      ...invalidEvents[1],
      previousStateVersion: 5,
      resultingStateVersion: 6,
    };

    expect(
      validateOperationIntegrity(operation, [task], invalidEvents)
        .map(issue => issue.code),
    ).toContain('BROKEN_TRANSITION_VERSION_CONTINUITY');
  });

  it('aggregates operation and history validation issues', () => {
    const invalidOperation = {
      ...operation,
      name: '',
    };

    const invalidEvents = [...events];
    invalidEvents[1] = {
      ...invalidEvents[1],
      actorId: '',
    };

    const codes = validateOperationIntegrity(
      invalidOperation,
      [task],
      invalidEvents,
    ).map(issue => issue.code);

    expect(codes).toContain('MISSING_OPERATION_NAME');
    expect(codes).toContain('INVALID_TRANSITION_ACTOR');
  });

  it('accepts optional empty recovery data', () => {
    expect(
      validateOperationIntegrity(operation, [task], events, [], []),
    ).toEqual([]);
  });
});