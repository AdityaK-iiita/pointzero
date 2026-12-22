
import { beforeEach, describe, expect, it, vi } from 'vitest';

interface EventRow {
  operation_id: string;
  state_version: number;
  event_id: string | null;
  operation_json: string;
  transition_event_json: string | null;
  recorded_at_ms: string;
  installation_ari: string;
}

interface AggregateRow {
  operation_id: string;
  aggregate_version: number;
  tasks_json: string;
  recovery_paths_json: string;
  prerequisite_checks_json: string;
  updated_at_ms: string;
  installation_ari: string;
}

const eventRows: EventRow[] = [];
const aggregateRows: AggregateRow[] = [];

const INSTALLATION_A = 'ari:cloud:jira::site/test-installation-a';
const INSTALLATION_B = 'ari:cloud:jira::site/test-installation-b';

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

          // Read aggregate rows for this installation only.
          if (
            !normalized.startsWith('INSERT INTO pz_core_operation_aggregates') &&
            normalized.includes('FROM pz_core_operation_aggregates')
          ) {
            const [operationId, installationAri] = bound as [
              string,
              string,
            ];

            let rows = aggregateRows.filter(
              row =>
                row.operation_id === operationId &&
                row.installation_ari === installationAri,
            );

            rows.sort((a, b) =>
              normalized.includes('DESC')
                ? b.aggregate_version - a.aggregate_version
                : a.aggregate_version - b.aggregate_version,
            );

            if (normalized.includes('LIMIT 1')) {
              rows = rows.slice(0, 1);
            }

            return { rows };
          }

          // Create or update an installation-scoped aggregate revision.
          if (
            normalized.startsWith('INSERT INTO pz_core_operation_aggregates')
          ) {
            const [
              operationId,
              installationAri,
              version,
              tasksJson,
              recoveryJson,
              checksJson,
              updatedAt,
            ] = bound as [
              string,
              string,
              number,
              string,
              string,
              string,
              string,
            ];

            const scopedOperationId = bound[7] as string;
            const scopedInstallationAri = bound[8] as string;

            if (normalized.includes('NOT EXISTS')) {
              const operationExists = eventRows.some(
                row =>
                  row.operation_id === scopedOperationId &&
                  row.installation_ari === scopedInstallationAri,
              );

              const aggregateExists = aggregateRows.some(
                row =>
                  row.operation_id === operationId &&
                  row.installation_ari === installationAri,
              );

              if (!operationExists || aggregateExists) {
                return { rows: { affectedRows: 0 } };
              }
            } else {
              const expectedVersion = bound[9] as number;

              const currentVersion = aggregateRows
                .filter(
                  row =>
                    row.operation_id === scopedOperationId &&
                    row.installation_ari === scopedInstallationAri,
                )
                .reduce(
                  (max, row) => Math.max(max, row.aggregate_version),
                  -1,
                );

              if (currentVersion !== expectedVersion) {
                return { rows: { affectedRows: 0 } };
              }
            }

            aggregateRows.push({
              operation_id: operationId,
              installation_ari: installationAri,
              aggregate_version: version,
              tasks_json: tasksJson,
              recovery_paths_json: recoveryJson,
              prerequisite_checks_json: checksJson,
              updated_at_ms: updatedAt,
            });

            return { rows: { affectedRows: 1 } };
          }

          // Read operation events for this installation only.
          if (
            !normalized.startsWith('INSERT INTO pz_core_operation_events') &&
            normalized.includes('FROM pz_core_operation_events')
          ) {
            const [operationId, installationAri] = bound as [
              string,
              string,
            ];

            let rows = eventRows.filter(
              row =>
                row.operation_id === operationId &&
                row.installation_ari === installationAri,
            );

            if (
              normalized.includes('transition_event_json IS NOT NULL')
            ) {
              rows = rows.filter(
                row => row.transition_event_json !== null,
              );
            }

            rows.sort((a, b) =>
              normalized.includes('DESC')
                ? b.state_version - a.state_version
                : a.state_version - b.state_version,
            );

            if (normalized.includes('LIMIT 1')) {
              rows = rows.slice(0, 1);
            }

            return { rows };
          }

          // Insert an operation transition.
          if (
            normalized.startsWith('INSERT INTO pz_core_operation_events')
          ) {
            if (normalized.includes('SELECT ?')) {
              const [
                operationId,
                stateVersion,
                eventId,
                operationJson,
                transitionJson,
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

              const currentVersion = eventRows
                .filter(
                  row =>
                    row.operation_id === scopedOperationId &&
                    row.installation_ari === scopedInstallationAri,
                )
                .reduce(
                  (max, row) => Math.max(max, row.state_version),
                  -1,
                );

              if (currentVersion !== expectedVersion) {
                return { rows: { affectedRows: 0 } };
              }

              eventRows.push({
                operation_id: operationId,
                state_version: stateVersion,
                event_id: eventId,
                operation_json: operationJson,
                transition_event_json: transitionJson,
                recorded_at_ms: recordedAt,
                installation_ari: installationAri,
              });

              return { rows: { affectedRows: 1 } };
            }

            // Insert an initial operation snapshot.
            const [
              operationId,
              stateVersion,
              operationJson,
              recordedAt,
              installationAri,
            ] = bound as [
              string,
              number,
              string,
              string,
              string,
            ];

            eventRows.push({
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
import { OperationalTask } from '../../core/domain/task';
import { createOperationSnapshot } from '../operation-repository';
import {
  createOperationAggregate,
  getOperationAggregate,
  getOperationAggregateHistory,
  updateOperationAggregate,
} from '../operation-aggregate-repository';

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
    scope: {
      included: ['Test scope'],
      excluded: [],
    },
    lifecycle: 'PLANNED',
    createdAt: timestamp,
    updatedAt: timestamp,
    stateVersion: 0,
  };
}

function makeTask(name = 'First task'): OperationalTask {
  return {
    id: 'task-1',
    operationId: 'operation-1',
    name,
    description: 'Test task description',
    lifecycle: 'NOT_STARTED',
    dependencies: [],
    requiredResources: [],
    duration: null,
    reversibility: 'UNKNOWN',
  };
}

async function setupOperation() {
  await createOperationSnapshot(makeOperation(), INSTALLATION_A);
}

describe('operation aggregate repository', () => {
  beforeEach(() => {
    eventRows.length = 0;
    aggregateRows.length = 0;
  });

  it('creates and retrieves an initial aggregate', async () => {
    await setupOperation();

    const created = await createOperationAggregate(
      'operation-1',
      INSTALLATION_A,
      [makeTask()],
      [],
      [],
    );

    expect(created.aggregateVersion).toBe(0);
    expect(created.tasks).toEqual([makeTask()]);
    expect(created.recoveryPaths).toEqual([]);
    expect(created.prerequisiteChecks).toEqual([]);

    const retrieved = await getOperationAggregate(
      'operation-1',
      INSTALLATION_A,
    );

    expect(retrieved).toEqual(created);
  });

  it('rejects aggregate creation when the operation does not exist', async () => {
    await expect(
      createOperationAggregate(
        'missing-operation',
        INSTALLATION_A,
        [],
        [],
        [],
      ),
    ).rejects.toThrow();
  });

  it('rejects invalid task configuration', async () => {
    await setupOperation();

    const invalidTask = {
      ...makeTask(),
      name: '',
    };

    await expect(
      createOperationAggregate(
        'operation-1',
        INSTALLATION_A,
        [invalidTask],
        [],
        [],
      ),
    ).rejects.toThrow('Invalid operation configuration');

    expect(aggregateRows).toHaveLength(0);
  });

  it('rejects creating a second initial aggregate', async () => {
    await setupOperation();

    await createOperationAggregate(
      'operation-1',
      INSTALLATION_A,
      [makeTask()],
      [],
      [],
    );

    await expect(
      createOperationAggregate(
        'operation-1',
        INSTALLATION_A,
        [makeTask()],
        [],
        [],
      ),
    ).rejects.toThrow();
  });

  it('creates a new version when updating an aggregate', async () => {
    await setupOperation();

    await createOperationAggregate(
      'operation-1',
      INSTALLATION_A,
      [makeTask()],
      [],
      [],
    );

    const updated = await updateOperationAggregate(
      'operation-1',
      INSTALLATION_A,
      0,
      [makeTask('Updated task')],
      [],
      [],
    );

    expect(updated.aggregateVersion).toBe(1);
    expect(updated.tasks[0].name).toBe('Updated task');

    const history = await getOperationAggregateHistory(
      'operation-1',
      INSTALLATION_A,
    );

    expect(history).toHaveLength(2);
    expect(history[0].aggregateVersion).toBe(0);
    expect(history[1].aggregateVersion).toBe(1);
  });

  it('rejects an update with a stale aggregate version', async () => {
    await setupOperation();

    await createOperationAggregate(
      'operation-1',
      INSTALLATION_A,
      [makeTask()],
      [],
      [],
    );

    await updateOperationAggregate(
      'operation-1',
      INSTALLATION_A,
      0,
      [makeTask('Version two')],
      [],
      [],
    );

    await expect(
      updateOperationAggregate(
        'operation-1',
        INSTALLATION_A,
        0,
        [makeTask('Stale update')],
        [],
        [],
      ),
    ).rejects.toThrow('Stale operation aggregate update');

    expect(aggregateRows).toHaveLength(2);
  });

  it('allows only one concurrent update from the same version', async () => {
    await setupOperation();

    await createOperationAggregate(
      'operation-1',
      INSTALLATION_A,
      [makeTask()],
      [],
      [],
    );

    const results = await Promise.allSettled([
      updateOperationAggregate(
        'operation-1',
        INSTALLATION_A,
        0,
        [makeTask('Concurrent A')],
        [],
        [],
      ),
      updateOperationAggregate(
        'operation-1',
        INSTALLATION_A,
        0,
        [makeTask('Concurrent B')],
        [],
        [],
      ),
    ]);

    expect(
      results.filter(result => result.status === 'fulfilled'),
    ).toHaveLength(1);

    expect(
      results.filter(result => result.status === 'rejected'),
    ).toHaveLength(1);

    expect(aggregateRows).toHaveLength(2);
  });

  it('returns null when no aggregate exists', async () => {
    await setupOperation();

    expect(
      await getOperationAggregate('operation-1', INSTALLATION_A),
    ).toBeNull();
  });

  it('returns an empty history when no aggregate exists', async () => {
    await setupOperation();

    expect(
      await getOperationAggregateHistory('operation-1', INSTALLATION_A),
    ).toEqual([]);
  });

  it('rejects negative or non-integer expected versions', async () => {
    await setupOperation();

    await expect(
      updateOperationAggregate(
        'operation-1',
        INSTALLATION_A,
        -1,
        [],
        [],
        [],
      ),
    ).rejects.toThrow();

    await expect(
      updateOperationAggregate(
        'operation-1',
        INSTALLATION_A,
        0.5,
        [],
        [],
        [],
      ),
    ).rejects.toThrow();
  });

  it('isolates aggregate reads and history between installations', async () => {
    await setupOperation();

    await createOperationAggregate(
      'operation-1',
      INSTALLATION_A,
      [makeTask()],
      [],
      [],
    );

    expect(
      await getOperationAggregate('operation-1', INSTALLATION_B),
    ).toBeNull();

    expect(
      await getOperationAggregateHistory('operation-1', INSTALLATION_B),
    ).toEqual([]);

    await expect(
      createOperationAggregate(
        'operation-1',
        INSTALLATION_B,
        [makeTask()],
        [],
        [],
      ),
    ).rejects.toThrow();

    expect(
      await getOperationAggregate('operation-1', INSTALLATION_A),
    ).not.toBeNull();

    expect(
      await getOperationAggregateHistory('operation-1', INSTALLATION_A),
    ).toHaveLength(1);
  });
});
