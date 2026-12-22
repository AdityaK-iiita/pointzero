import { sql } from '@forge/sql';
import { requireInstallationIdentity } from '../core/authorization/installation-identity';
import { Operation } from '../core/domain/operation';
import { OperationalTask } from '../core/domain/task';
import {
  RecoveryPath,
  RecoveryPrerequisiteCheck,
} from '../core/domain/recovery';
import { validateOperation } from '../core/domain/operation.validation';
import { OperationTransitionEvent } from '../core/domain/operation-transition-event';
import { validateOperationIntegrity } from '../core/domain/operation-integrity.validation';
import {
  getOperationById,
  listOperationTransitionEvents,
} from './operation-repository';

export interface OperationAggregate {
  operation: Operation;
  aggregateVersion: number;
  tasks: OperationalTask[];
  recoveryPaths: RecoveryPath[];
  prerequisiteChecks: RecoveryPrerequisiteCheck[];
  transitionEvents: OperationTransitionEvent[];
}

interface AggregateRow {
  operation_id: string;
  aggregate_version: string | number;
  tasks_json: string;
  recovery_paths_json: string;
  prerequisite_checks_json: string;
  updated_at_ms: string | number;
  installation_ari: string | null;
}

interface InsertResult {
  rows: {
    affectedRows: number;
  };
}

function validateConfiguration(
  operation: Operation,
  tasks: OperationalTask[],
  recoveryPaths: RecoveryPath[],
  prerequisiteChecks: RecoveryPrerequisiteCheck[],
): void {
  const issues = validateOperation(
    operation,
    tasks,
    recoveryPaths,
    prerequisiteChecks,
  );

  if (issues.length > 0) {
    throw new Error(
      `Invalid operation configuration: ${issues.map(issue => issue.code).join(', ')}.`,
    );
  }
}

function decodeAggregate(row: AggregateRow): Omit<
  OperationAggregate,
  'operation' | 'transitionEvents'
> {
  let tasks: OperationalTask[];
  let recoveryPaths: RecoveryPath[];
  let prerequisiteChecks: RecoveryPrerequisiteCheck[];

  try {
    tasks = JSON.parse(row.tasks_json) as OperationalTask[];
    recoveryPaths = JSON.parse(row.recovery_paths_json) as RecoveryPath[];
    prerequisiteChecks = JSON.parse(
      row.prerequisite_checks_json,
    ) as RecoveryPrerequisiteCheck[];
  } catch {
    throw new Error('Persisted operation aggregate contains invalid JSON.');
  }

  if (
    !Array.isArray(tasks) ||
    !Array.isArray(recoveryPaths) ||
    !Array.isArray(prerequisiteChecks)
  ) {
    throw new Error('Persisted operation aggregate has an invalid structure.');
  }

  return {
    aggregateVersion: Number(row.aggregate_version),
    tasks,
    recoveryPaths,
    prerequisiteChecks,
  };
}

async function getLatestAggregateRow(
  operationId: string,
  installationAri: string,
): Promise<AggregateRow | null> {
  const result = await sql
    .prepare<AggregateRow>(
      `SELECT * FROM pz_core_operation_aggregates
       WHERE operation_id = ? AND installation_ari = ?
       ORDER BY aggregate_version DESC
       LIMIT 1`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  return result.rows[0] ?? null;
}

async function insertAggregateRevision(
  operationId: string,
  installationAri: string,
  aggregateVersion: number,
  tasks: OperationalTask[],
  recoveryPaths: RecoveryPath[],
  prerequisiteChecks: RecoveryPrerequisiteCheck[],
  expectedVersion: number | null,
): Promise<void> {
  const query = expectedVersion === null
    ? `INSERT INTO pz_core_operation_aggregates
       (operation_id, installation_ari, aggregate_version, tasks_json,
        recovery_paths_json, prerequisite_checks_json, updated_at_ms)
       SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE EXISTS (
         SELECT 1 FROM pz_core_operation_events
         WHERE operation_id = ? AND installation_ari = ?
       )
       AND NOT EXISTS (
         SELECT 1 FROM pz_core_operation_aggregates
         WHERE operation_id = ? AND installation_ari = ?
       )`
    : `INSERT INTO pz_core_operation_aggregates
       (operation_id, installation_ari, aggregate_version, tasks_json,
        recovery_paths_json, prerequisite_checks_json, updated_at_ms)
       SELECT ?, ?, ?, ?, ?, ?, ?
       WHERE (
         SELECT MAX(aggregate_version)
         FROM pz_core_operation_aggregates
         WHERE operation_id = ? AND installation_ari = ?
       ) = ?`;

  const params = expectedVersion === null
    ? [
        operationId,
        installationAri,
        aggregateVersion,
        JSON.stringify(tasks),
        JSON.stringify(recoveryPaths),
        JSON.stringify(prerequisiteChecks),
        String(Date.now()),
        operationId,
        installationAri,
        operationId,
        installationAri,
      ]
    : [
        operationId,
        installationAri,
        aggregateVersion,
        JSON.stringify(tasks),
        JSON.stringify(recoveryPaths),
        JSON.stringify(prerequisiteChecks),
        String(Date.now()),
        operationId,
        installationAri,
        expectedVersion,
      ];

  const result = await sql
    .prepare(query)
    .bindParams(...params)
    .execute() as unknown as InsertResult;

  if (result.rows.affectedRows !== 1) {
    throw new Error(
      expectedVersion === null
        ? 'Operation aggregate already exists or operation snapshot is missing.'
        : `Stale operation aggregate update: expected version ${expectedVersion}.`,
    );
  }
}

export async function createOperationAggregate(
  operationId: string,
  installationAri: string,
  tasks: OperationalTask[],
  recoveryPaths: RecoveryPath[],
  prerequisiteChecks: RecoveryPrerequisiteCheck[],
): Promise<OperationAggregate> {
  installationAri = requireInstallationIdentity(installationAri);
  const operation = await getOperationById(operationId, installationAri);

  if (!operation) {
    throw new Error('Cannot create an aggregate without an operation snapshot.');
  }

  validateConfiguration(
    operation,
    tasks,
    recoveryPaths,
    prerequisiteChecks,
  );

  await insertAggregateRevision(
    operationId,
    installationAri,
    0,
    tasks,
    recoveryPaths,
    prerequisiteChecks,
    null,
  );

  return getOperationAggregate(operationId, installationAri) as Promise<OperationAggregate>;
}

export async function updateOperationAggregate(
  operationId: string,
  installationAri: string,
  expectedAggregateVersion: number,
  tasks: OperationalTask[],
  recoveryPaths: RecoveryPath[],
  prerequisiteChecks: RecoveryPrerequisiteCheck[],
): Promise<OperationAggregate> {
  installationAri = requireInstallationIdentity(installationAri);
  if (
    !Number.isInteger(expectedAggregateVersion) ||
    expectedAggregateVersion < 0
  ) {
    throw new Error('Expected aggregate version must be a non-negative integer.');
  }

  const operation = await getOperationById(operationId, installationAri);

  if (!operation) {
    throw new Error('Operation does not exist.');
  }

  validateConfiguration(
    operation,
    tasks,
    recoveryPaths,
    prerequisiteChecks,
  );

  await insertAggregateRevision(
    operationId,
    installationAri,
    expectedAggregateVersion + 1,
    tasks,
    recoveryPaths,
    prerequisiteChecks,
    expectedAggregateVersion,
  );

  return getOperationAggregate(operationId, installationAri) as Promise<OperationAggregate>;
}

export async function getOperationAggregate(
  operationId: string,
  installationAri: string,
): Promise<OperationAggregate | null> {
  installationAri = requireInstallationIdentity(installationAri);
  const [operation, row] = await Promise.all([
    getOperationById(operationId, installationAri),
    getLatestAggregateRow(operationId, installationAri),
  ]);

  if (!operation || !row) {
    return null;
  }

  if (row.operation_id !== operationId) {
    throw new Error('Persisted aggregate operation ID mismatch.');
  }

  const configuration = decodeAggregate(row);
  const transitionEvents = await listOperationTransitionEvents(operationId, installationAri);

  const issues = validateOperationIntegrity(
    operation,
    configuration.tasks,
    transitionEvents,
    configuration.recoveryPaths,
    configuration.prerequisiteChecks,
  );

  if (issues.length > 0) {
    throw new Error(
      `Persisted operation aggregate failed integrity validation: ${issues.map(issue => issue.code).join(', ')}.`,
    );
  }

  return {
    operation,
    ...configuration,
    transitionEvents,
  };
}

export async function getOperationAggregateHistory(
  operationId: string,
  installationAri: string,
): Promise<OperationAggregate[]> {
  installationAri = requireInstallationIdentity(installationAri);
  const result = await sql
    .prepare<AggregateRow>(
      `SELECT * FROM pz_core_operation_aggregates
        WHERE operation_id = ? AND installation_ari = ?
        ORDER BY aggregate_version ASC`
    )
    .bindParams(operationId, installationAri)
    .execute();

  const operation = await getOperationById(operationId, installationAri);

  if (!operation) {
    if (result.rows.length > 0) {
      throw new Error('Aggregate history exists without an operation snapshot.');
    }
    return [];
  }

  const transitionEvents = await listOperationTransitionEvents(operationId, installationAri);

  return result.rows.map(row => {
    if (row.operation_id !== operationId) {
      throw new Error('Persisted aggregate operation ID mismatch.');
    }

    const configuration = decodeAggregate(row);

    const issues = validateOperationIntegrity(
      operation,
      configuration.tasks,
      transitionEvents,
      configuration.recoveryPaths,
      configuration.prerequisiteChecks,
    );

    if (issues.length > 0) {
      throw new Error(
        `Persisted aggregate revision failed integrity validation: ${issues.map(issue => issue.code).join(', ')}.`,
      );
    }

    return {
      operation,
      ...configuration,
      transitionEvents,
    };
  });
}