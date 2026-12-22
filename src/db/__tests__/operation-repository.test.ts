import { beforeEach, describe, expect, it, vi } from 'vitest';

interface StoredRow {
  operation_id: string;
  state_version: number;
  event_id: string | null;
  operation_json: string;
  transition_event_json: string | null;
  recorded_at_ms: string;
  installation_ari: string;
}

const INSTALLATION_A = 'ari:cloud:jira::site/test-installation-a';
const INSTALLATION_B = 'ari:cloud:jira::site/test-installation-b';
const storedRows: StoredRow[] = [];

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: (query: string) => {
      let bound: unknown[] = [];

      return {
        bindParams(...params: unknown[]) {
          bound = params;
          return this;
        },
        async execute() {
          const normalized = query.replace(/\s+/g, ' ').trim();

          if (
  !normalized.startsWith('INSERT INTO pz_core_operation_events') &&
  normalized.includes('FROM pz_core_operation_events')
) {
            const [operationId, installationAri] = bound as [string, string];
let matching = storedRows.filter(
  row =>
    row.operation_id === operationId &&
    row.installation_ari === installationAri,
);

            if (normalized.includes('state_version = 0')) {
              matching = matching.filter(row => row.state_version === 0);
            } else if (normalized.includes('transition_event_json IS NOT NULL')) {
              matching = matching.filter(row => row.transition_event_json !== null);
            }

            if (normalized.includes('ORDER BY state_version DESC')) {
              matching.sort((a, b) => b.state_version - a.state_version);
            } else {
              matching.sort((a, b) => a.state_version - b.state_version);
            }

            if (normalized.includes('LIMIT 1')) {
              matching = matching.slice(0, 1);
            }

            return { rows: matching };
          }

          if (normalized.startsWith('INSERT INTO pz_core_operation_events')) {
  if (normalized.includes('SELECT ?')) {
    const [
  operationId,
  stateVersion,
  eventId,
  operationJson,
  transitionEventJson,
  recordedAt,
  installationAri,
  scopedOperationId,
  scopedInstallationAri,
  expectedVersion,
] = bound as [
  string,
  number,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  number,
];

const currentVersion = storedRows
  .filter(
    row =>
      row.operation_id === scopedOperationId &&
      row.installation_ari === scopedInstallationAri,
  )
  .reduce((max, row) => Math.max(max, row.state_version), -1);

if (currentVersion !== expectedVersion) {
  return { rows: { affectedRows: 0 } };
}

if (storedRows.some(row => row.event_id === eventId)) {
  throw new Error('Duplicate event ID');
}

storedRows.push({
  operation_id: operationId,
  state_version: stateVersion,
  event_id: eventId,
  operation_json: operationJson,
  transition_event_json: transitionEventJson,
  recorded_at_ms: recordedAt,
  installation_ari: installationAri,
});

return { rows: { affectedRows: 1 } };
}
  const [
  operationId,
  stateVersion,
  operationJson,
  recordedAt,
  installationAri,
] = bound as [string, number, string, string, string];

  if (
  storedRows.some(
    row =>
      row.operation_id === operationId &&
      row.state_version === stateVersion,
  )
) {
  throw new Error('Duplicate operation state version');
}

  storedRows.push({
    operation_id: operationId,
    state_version: stateVersion,
    event_id: null,
    operation_json: operationJson,
    transition_event_json: null,
    recorded_at_ms: recordedAt,
    installation_ari: installationAri,
  });

  return { rows: { affectedRows: 1 } };
}

          throw new Error(`Unexpected SQL: ${normalized}`);
        },
      };
    },
  },
}));

import { Operation } from '../../core/domain/operation';
import {
  createOperationSnapshot,
  getOperationById,
  appendOperationTransition,
  listOperationTransitionEvents,
} from '../operation-repository';
import { evaluateOperationTransitionEvent } from '../../core/reasoning/operation-transition-event-evaluator';

const timestamp = '2026-12-15T10:00:00.000Z';

function makeOperation(): Operation {
  return {
    id: 'operation-1',
    name: 'Test operation',
    description: 'Test description',
    outcome: {
      description: 'Complete the test',
      successCriteria: ['Completed'],
    },
    scope: { included: ['Test scope'], excluded: [] },
    lifecycle: 'PLANNED',
    createdAt: timestamp,
    updatedAt: timestamp,
    stateVersion: 0,
  };
}

function makeTransition(operation = makeOperation(), eventId = 'event-1') {
  return evaluateOperationTransitionEvent({
    eventId,
    actorId: 'actor-1',
    reason: 'All readiness requirements have been satisfied.',
    transitionedAt: timestamp,
    operation,
    targetLifecycle: 'READY',
    expectedStateVersion: 0,
  });
}

describe('operation repository', () => {
  beforeEach(() => {
    storedRows.length = 0;
  });

  it('creates and reads an initial operation snapshot', async () => {
    const operation = makeOperation();

    await createOperationSnapshot(operation, INSTALLATION_A);

    expect(await getOperationById(operation.id, INSTALLATION_A)).toEqual(operation);
  });

  it('rejects an initial snapshot with a nonzero state version', async () => {
    const operation = {
      ...makeOperation(),
      stateVersion: 1,
    };

    await expect(createOperationSnapshot(operation, INSTALLATION_A)).rejects.toThrow();
  });

  it('rejects a transition when the expected version is stale', async () => {
  const operation = makeOperation();
  await createOperationSnapshot(operation, INSTALLATION_A);

  const transition = makeTransition(operation);
  await appendOperationTransition(transition, 0, INSTALLATION_A);

  const staleTransition = makeTransition(operation, 'event-2');

  await expect(
    appendOperationTransition(staleTransition, 0, INSTALLATION_A),
  ).rejects.toThrow();
});

it('rejects a corrupted operation snapshot', async () => {
  const operation = makeOperation();
  await createOperationSnapshot(operation, INSTALLATION_A);

  storedRows[0].operation_json = JSON.stringify({
    ...operation,
    id: 'different-operation',
  });

  await expect(getOperationById(operation.id, INSTALLATION_A)).rejects.toThrow();
});

it('appends a transition and reads the updated operation and history', async () => {
  const operation = makeOperation();
  await createOperationSnapshot(operation, INSTALLATION_A);

  const transition = makeTransition(operation);
  await appendOperationTransition(transition, 0, INSTALLATION_A);

  expect(await getOperationById(operation.id, INSTALLATION_A)).toEqual(
    transition.operation,
  );

  expect(await listOperationTransitionEvents(operation.id, INSTALLATION_A)).toEqual([
    transition.event,
  ]);
});

it('rejects a corrupted stored transition event', async () => {
  const operation = makeOperation();
  await createOperationSnapshot(operation, INSTALLATION_A);

  const transition = makeTransition(operation);
  await appendOperationTransition(transition, 0, INSTALLATION_A);

  const eventRow = storedRows.find(row => row.event_id === 'event-1');
  if (!eventRow) {
    throw new Error('Expected transition event row');
  }

  eventRow.transition_event_json = JSON.stringify({
    ...transition.event,
    operationId: 'different-operation',
  });

  await expect(
    listOperationTransitionEvents(operation.id, INSTALLATION_A),
  ).rejects.toThrow();
});

it('allows only one concurrent transition from the same version', async () => {
  const operation = makeOperation();
  await createOperationSnapshot(operation, INSTALLATION_A);

  const first = makeTransition(operation, 'event-concurrent-1');
  const second = makeTransition(operation, 'event-concurrent-2');

  const results = await Promise.allSettled([
    appendOperationTransition(first, 0, INSTALLATION_A),
    appendOperationTransition(second, 0, INSTALLATION_A),
  ]);

  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(results.filter(result => result.status === 'rejected')).toHaveLength(1);

  const finalOperation = await getOperationById(operation.id, INSTALLATION_A);
expect([first.operation, second.operation]).toContainEqual(finalOperation);
});
it('isolates operation snapshots and transitions between installations', async () => {
  const operation = makeOperation();

  await createOperationSnapshot(operation, INSTALLATION_A);

  expect(await getOperationById(operation.id, INSTALLATION_B)).toBeNull();

  expect(
    await listOperationTransitionEvents(operation.id, INSTALLATION_B),
  ).toEqual([]);

  const transition = makeTransition(operation, 'event-installation-b');

  await expect(
    appendOperationTransition(transition, 0, INSTALLATION_B),
  ).rejects.toThrow();

  expect(await getOperationById(operation.id, INSTALLATION_A)).toEqual(
    operation,
  );

  expect(
    await listOperationTransitionEvents(operation.id, INSTALLATION_A),
  ).toEqual([]);
});
});

