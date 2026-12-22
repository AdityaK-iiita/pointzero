import { sql } from '@forge/sql';
import { validateOperationTransitionHistory } from '../core/domain/operation-transition-history.validation';
import { Operation } from '../core/domain/operation';
import { OperationTransitionEvent } from '../core/domain/operation-transition-event';
import { validateOperationTransitionEvent } from '../core/domain/operation-transition-event.validation';
import { OperationTransitionResult } from '../core/reasoning/operation-transition-event-evaluator';
import { requireInstallationIdentity } from '../core/authorization/installation-identity';
interface OperationEventRow {
  operation_id: string;
  state_version: string | number;
  event_id: string | null;
  operation_json: string;
  transition_event_json: string | null;
  recorded_at_ms: string | number;
  installation_ari: string | null;
}

interface UpdateResult {
  rows: {
    affectedRows: number;
  };
}

function decodeOperation(row: OperationEventRow): Operation {
  const operation = JSON.parse(row.operation_json) as Operation;

  if (
    operation.id !== row.operation_id ||
    operation.stateVersion !== Number(row.state_version)
  ) {
    throw new Error('Persisted operation snapshot integrity check failed.');
  }

  return operation;
}

function decodeTransitionEvent(row: OperationEventRow): OperationTransitionEvent {
  if (!row.transition_event_json) {
    throw new Error('Transition event is missing from persisted history.');
  }

  const event = JSON.parse(row.transition_event_json) as OperationTransitionEvent;
  const issues = validateOperationTransitionEvent(event);

  if (issues.length > 0) {
    throw new Error(
      `Persisted transition event is invalid: ${issues.map(issue => issue.code).join(', ')}.`,
    );
  }

  if (
    event.operationId !== row.operation_id ||
    event.resultingStateVersion !== Number(row.state_version) ||
    event.id !== row.event_id
  ) {
    throw new Error('Persisted transition event integrity check failed.');
  }

  return event;
}

async function getLatestRow(
  operationId: string,
  installationAri: string,
): Promise<OperationEventRow | null> {
  const result = await sql
    .prepare<OperationEventRow>(
      `SELECT * FROM pz_core_operation_events
       WHERE operation_id = ? AND installation_ari = ?
       ORDER BY state_version DESC
       LIMIT 1`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  return result.rows[0] ?? null;
}

async function getInitialRow(
  operationId: string,
  installationAri: string,
): Promise<OperationEventRow | null> {
  const result = await sql
    .prepare<OperationEventRow>(
      `SELECT * FROM pz_core_operation_events
       WHERE operation_id = ?
         AND installation_ari = ?
         AND state_version = 0
       LIMIT 1`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  return result.rows[0] ?? null;
}

async function getTransitionHistory(
  operationId: string,
  installationAri: string,
): Promise<OperationTransitionEvent[]> {
  const result = await sql
    .prepare<OperationEventRow>(
      `SELECT * FROM pz_core_operation_events
       WHERE operation_id = ?
         AND installation_ari = ?
         AND transition_event_json IS NOT NULL
       ORDER BY state_version ASC`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  return result.rows.map(decodeTransitionEvent);
}

export async function createOperationSnapshot(
  operation: Operation,
  installationAri: string,
): Promise<Operation> {
installationAri = requireInstallationIdentity(installationAri);
  if (!operation.id.trim()) {
    throw new Error('Operation ID is required.');
  }

  if (operation.stateVersion !== 0) {
    throw new Error('A new operation must start at state version 0.');
  }

  if (!Number.isFinite(Date.parse(operation.createdAt))) {
    throw new Error('Operation creation timestamp must be valid.');
  }

  if (!Number.isFinite(Date.parse(operation.updatedAt))) {
    throw new Error('Operation update timestamp must be valid.');
  }

  await sql
    .prepare(
      `INSERT INTO pz_core_operation_events
        (operation_id, state_version, event_id, operation_json,
        transition_event_json, recorded_at_ms, installation_ari)
        VALUES (?, ?, NULL, ?, NULL, ?, ?)`
    )
    .bindParams(
      operation.id,
      operation.stateVersion,
      JSON.stringify(operation),
      String(Date.now()),
      installationAri,
    )
    .execute();

  return operation;
}

export async function getOperationById(
  operationId: string,
  installationAri: string,
): Promise<Operation | null> {
  installationAri = requireInstallationIdentity(installationAri);
  const row = await getLatestRow(operationId, installationAri);
  return row ? decodeOperation(row) : null;
}

/**
 * Atomically appends a transition and its resulting operation snapshot.
 *
 * The conditional INSERT and unique (operation_id, state_version) key
 * ensure that only one writer can advance a given operation version.
 */
export async function appendOperationTransition(
  result: OperationTransitionResult,
  expectedStateVersion: number,
  installationAri: string,
): Promise<Operation> {
  installationAri = requireInstallationIdentity(installationAri);
  const { operation, event } = result;

  if (!Number.isInteger(expectedStateVersion) || expectedStateVersion < 0) {
    throw new Error('Expected state version must be a non-negative integer.');
  }

  if (
    operation.stateVersion !== expectedStateVersion + 1 ||
    event.previousStateVersion !== expectedStateVersion ||
    event.resultingStateVersion !== operation.stateVersion ||
    event.operationId !== operation.id ||
    event.to !== operation.lifecycle
  ) {
    throw new Error('Operation transition persistence invariant failed.');
  }

  const issues = validateOperationTransitionEvent(event);

  if (issues.length > 0) {
    throw new Error(
      `Cannot persist invalid transition event: ${issues.map(issue => issue.code).join(', ')}.`,
    );
  }

const history = await getTransitionHistory(operation.id, installationAri);
const latest = await getLatestRow(operation.id, installationAri);

if (!latest) {
  throw new Error('Cannot append a transition without an initial operation snapshot.');
}

const initial = await getInitialRow(operation.id, installationAri);

if (!initial) {
  throw new Error('Initial operation snapshot is missing.');
}

const initialOperation = decodeOperation(initial);

if (
  history.length > 0 &&
  history[0].from !== initialOperation.lifecycle
) {
  throw new Error(
    'Operation transition history does not start from the initial lifecycle.',
  );
}

if (history.length === 0 && expectedStateVersion !== 0) {
  throw new Error('Operation transition history is missing its initial transition.');
}

if (
  history.length > 0 &&
  history[0].previousStateVersion !== 0
) {
  throw new Error('Operation transition history does not start at version 0.');
}

const historyIssues = validateOperationTransitionHistory(operation, [
  ...history,
  event,
]);
if (historyIssues.length > 0) {
  throw new Error(
    `Cannot persist invalid transition history: ${historyIssues.map(issue => issue.code).join(', ')}.`,
  );
}

  try {
    const resultFromDatabase = await sql
      .prepare(
        `INSERT INTO pz_core_operation_events
        (operation_id, state_version, event_id, operation_json,
        transition_event_json, recorded_at_ms, installation_ari)
        SELECT ?, ?, ?, ?, ?, ?, ?
        WHERE (
        SELECT MAX(state_version)
        FROM pz_core_operation_events
        WHERE operation_id = ? AND installation_ari = ?
        ) = ?`
      )
      .bindParams(
            operation.id,
            operation.stateVersion,
            event.id,
            JSON.stringify(operation),
            JSON.stringify(event),
            String(Date.now()),
            installationAri,
            operation.id,
            installationAri,
            expectedStateVersion,
        )
      .execute() as unknown as UpdateResult;

    if (resultFromDatabase.rows.affectedRows !== 1) {
      throw new Error(
        `Stale operation update: expected version ${expectedStateVersion}.`,
      );
    }

    return operation;
      } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith('Stale operation update:')
    ) {
      throw error;
    }

    try {
      const latest = await getLatestRow(operation.id, installationAri);
      if (latest && Number(latest.state_version) !== expectedStateVersion) {
        throw new Error(
          `Stale operation update: expected version ${expectedStateVersion}, current version ${latest.state_version}.`,
        );
      }
    } catch (lookupError) {
      if (
        lookupError instanceof Error &&
        lookupError.message.startsWith('Stale operation update:')
      ) {
        throw lookupError;
      }
      // Preserve the original database write error.
    }

        throw error;
  }
}

export async function listOperationTransitionEvents(
  operationId: string,
  installationAri: string,
): Promise<OperationTransitionEvent[]> {
  installationAri = requireInstallationIdentity(installationAri);
  return getTransitionHistory(operationId, installationAri);
}
