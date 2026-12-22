
import { sql } from '@forge/sql';

export interface OperationalApprover {
  installationAri: string;
  accountId: string;
  grantedBy: string;
  grantedAtMs: number;
}

interface ApproverRow {
  installation_ari: string;
  account_id: string;
  granted_by: string;
  granted_at_ms: string | number;
}

interface ApproverUpdateResult {
  rows: {
    affectedRows: number;
  };
}

interface MigrationClaimRow {
  account_id: string;
  installation_ari: string;
}

interface LegacyApproverRow {
  account_id: string;
  granted_by: string;
}

interface ApproverAuditEventRow {
  installation_ari: string;
  target_account_id: string;
  actor_account_id: string;
  event_type: string;
  reason: string;
}

export interface AuthorityOperation {
  operationId: string;
  installationAri: string;
  operationType: AuthorityOperationType;
  targetAccountId: string;
  actorAccountId: string;
  reason: string;
  status: 'QUEUED' | 'APPLIED' | 'REJECTED';
  createdAtMs: number;
  updatedAtMs: number;
  failureReason: string | null;
}

interface AuthorityOperationRow {
  operation_id: string;
  installation_ari: string;
  operation_type: string;
  target_account_id: string;
  actor_account_id: string;
  reason: string;
  status: string;
  created_at_ms: string | number;
  updated_at_ms: string | number;
  failure_reason: string | null;
}

// Create a new installation-scoped grant.
// Duplicate grants fail rather than silently reactivating revoked accounts.
export async function grantOperationalApprover(
  installationAri: string,
  accountId: string,
  grantedBy: string,
): Promise<void> {
  if (!installationAri.trim() || !accountId.trim() || !grantedBy.trim()) {
    throw new Error(
      'Installation, approver, and granting administrator IDs are required.',
    );
  }

  await sql
    .prepare(
      `INSERT INTO pz_installation_approvers
       (installation_ari, account_id, granted_by, granted_at_ms, revoked_at_ms)
       VALUES (?, ?, ?, ?, NULL)`,
    )
    .bindParams(installationAri, accountId, grantedBy, Date.now())
    .execute();
}

// Check whether an account currently has operational approval authority.
export async function isOperationalApprover(
  installationAri: string,
  accountId: string,
): Promise<boolean> {
  if (!installationAri.trim() || !accountId.trim()) {
    return false;
  }

  const result = await sql
    .prepare<{ account_id: string }>(
      `SELECT account_id
       FROM pz_installation_approvers
       WHERE installation_ari = ?
         AND account_id = ?
         AND revoked_at_ms IS NULL
       LIMIT 1`,
    )
    .bindParams(installationAri, accountId)
    .execute();

  return result.rows.length > 0;
}

export async function revokeApproverForOperation(
  installationAri: string,
  accountId: string,
  operationId: string,
): Promise<boolean> {
  if (
    !installationAri.startsWith('ari:') ||
    !accountId.trim() ||
    !operationId.trim()
  ) {
    throw new Error(
      'Valid installation, account, and operation IDs are required.',
    );
  }

  const result = await sql
  .prepare<{
    affectedRows: number;
  }>(
    `UPDATE pz_installation_approvers
       SET revoked_at_ms = ?,
           revoked_by_operation_id = ?
       WHERE installation_ari = ?
         AND account_id = ?
         AND revoked_at_ms IS NULL`,
    )
    .bindParams(Date.now(), operationId, installationAri, accountId)
    .execute() as unknown as ApproverUpdateResult;

  return result.rows.affectedRows === 1;
}

export async function getApproverRevocationOperation(
  installationAri: string,
  accountId: string,
): Promise<string | null> {
  if (!installationAri.startsWith('ari:') || !accountId.trim()) {
    throw new Error('Valid installation and account IDs are required.');
  }

  const result = await sql
    .prepare<{ revoked_by_operation_id: string | null }>(
      `SELECT revoked_by_operation_id
       FROM pz_installation_approvers
       WHERE installation_ari = ?
         AND account_id = ?
       LIMIT 1`,
    )
    .bindParams(installationAri, accountId)
    .execute();

  return result.rows[0]?.revoked_by_operation_id ?? null;
}

export async function ensureAuthorityAuditEvent(
  operationId: string,
  installationAri: string,
  targetAccountId: string,
  actorAccountId: string,
  eventType:
    | 'GRANT_REQUESTED'
    | 'GRANT_APPLIED'
    | 'REVOCATION_REQUESTED'
    | 'REVOCATION_APPLIED',
  reason: string,
): Promise<void> {
  if (
    !operationId.trim() ||
    !installationAri.startsWith('ari:') ||
    !targetAccountId.trim() ||
    !actorAccountId.trim() ||
    !reason.trim() ||
    reason.trim().length > 1000
  ) {
    throw new Error('Valid authority audit event details are required.');
  }

  const normalizedReason = reason.trim();

  await sql
    .prepare(
      `INSERT INTO pz_approver_audit_events
       (event_id, installation_ari, target_account_id, actor_account_id,
        event_type, reason, recorded_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE event_id = event_id`,
    )
    .bindParams(
      operationId,
      installationAri,
      targetAccountId,
      actorAccountId,
      eventType,
      normalizedReason,
      Date.now(),
    )
    .execute();

  const result = await sql
    .prepare<ApproverAuditEventRow>(
      `SELECT installation_ari, target_account_id, actor_account_id,
              event_type, reason
       FROM pz_approver_audit_events
       WHERE event_id = ? AND event_type = ?
       LIMIT 1`,
    )
    .bindParams(operationId, eventType)
    .execute();

  const event = result.rows[0];

  if (
    !event ||
    event.installation_ari !== installationAri ||
    event.target_account_id !== targetAccountId ||
    event.actor_account_id !== actorAccountId ||
    event.event_type !== eventType ||
    event.reason !== normalizedReason
  ) {
    throw new Error(
      'Audit event ID is already associated with different details.',
    );
  }
}

// List active approvers belonging to one installation.
export async function listOperationalApprovers(
  installationAri: string,
): Promise<OperationalApprover[]> {
  if (!installationAri.trim()) {
    throw new Error('Installation identifier is required.');
  }

  const result = await sql
    .prepare<ApproverRow>(
      `SELECT installation_ari, account_id, granted_by, granted_at_ms
       FROM pz_installation_approvers
       WHERE installation_ari = ?
         AND revoked_at_ms IS NULL
       ORDER BY granted_at_ms ASC`,
    )
    .bindParams(installationAri)
    .execute();

  return result.rows.map((row) => ({
    installationAri: row.installation_ari,
    accountId: row.account_id,
    grantedBy: row.granted_by,
    grantedAtMs: Number(row.granted_at_ms),
  }));
}

export class AuthorityPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AuthorityPolicyError';
  }
}

// Migrate the legacy global approver grant to one installation.
export async function applyLegacyApproverMigration(
  installationAri: string,
  accountId: string,
): Promise<void> {
  if (!installationAri.trim() || !installationAri.startsWith('ari:')) {
    throw new AuthorityPolicyError('A verified installation identifier is required.');
  }
  if (!accountId.trim() || accountId === 'unknown-actor') {
    throw new AuthorityPolicyError('A verified user identity is required.');
  }

  // Check whether this account already has an installation claim.
  const existingClaim = await sql
    .prepare<MigrationClaimRow>(
      `SELECT account_id, installation_ari
       FROM pz_approver_migration_claims
       WHERE account_id = ?
       LIMIT 1`,
    )
    .bindParams(accountId)
    .execute();

  if (existingClaim.rows.length > 0) {
    const claim = existingClaim.rows[0];

  if (!claim || claim.installation_ari !== installationAri) {
  throw new AuthorityPolicyError(
    'This legacy approver grant was claimed by another installation.',
  );
}
    // Recover an interrupted migration and finish legacy revocation.
    if (await isOperationalApprover(installationAri, accountId)) {
      await sql
        .prepare(
          `UPDATE pz_operational_approvers
           SET revoked_at_ms = ?
           WHERE account_id = ?
             AND revoked_at_ms IS NULL`,
        )
        .bindParams(Date.now(), accountId)
        .execute();

      return;
    }
  }

  const legacy = await sql
    .prepare<LegacyApproverRow>(
      `SELECT account_id, granted_by
       FROM pz_operational_approvers
       WHERE account_id = ?
         AND revoked_at_ms IS NULL
       LIMIT 1`,
    )
    .bindParams(accountId)
    .execute();

  if (legacy.rows.length === 0) {
  throw new AuthorityPolicyError(
    'No active legacy approver grant exists for this account.',
  );
}

  const grantedBy = legacy.rows[0].granted_by;

  // The account_id primary key makes this claim exclusive.
  await sql
    .prepare(
      `INSERT INTO pz_approver_migration_claims
       (account_id, installation_ari, claimed_at_ms)
       VALUES (?, ?, ?)
       ON DUPLICATE KEY UPDATE account_id = account_id`,
    )
    .bindParams(accountId, installationAri, Date.now())
    .execute();

  const claimResult = await sql
    .prepare<MigrationClaimRow>(
      `SELECT account_id, installation_ari
       FROM pz_approver_migration_claims
       WHERE account_id = ?
       LIMIT 1`,
    )
    .bindParams(accountId)
    .execute();

  const claim = claimResult.rows[0];

    if (!claim || claim.installation_ari !== installationAri) {
    throw new AuthorityPolicyError(
      'This legacy approver grant was claimed by another installation.',
    );
  }

  // Grant first; revoke legacy access only after the new grant exists.
  await grantOperationalApprover(installationAri, accountId, grantedBy);

  await sql
    .prepare(
      `UPDATE pz_operational_approvers
       SET revoked_at_ms = ?
       WHERE account_id = ?
         AND revoked_at_ms IS NULL`,
    )
    .bindParams(Date.now(), accountId)
    .execute();
}

export async function listApproverAuditEvents(
  installationAri: string,
  limit = 100,
): Promise<
  Array<{
    eventId: string;
    targetAccountId: string;
    actorAccountId: string;
    eventType: string;
    reason: string;
    recordedAtMs: number;
  }>
> {
  if (!installationAri.trim()) {
    throw new Error('Installation identifier is required.');
  }
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const result = await sql
    .prepare<{
      event_id: string;
      target_account_id: string;
      actor_account_id: string;
      event_type: string;
      reason: string;
      recorded_at_ms: string | number;
    }>(
      `SELECT event_id, target_account_id, actor_account_id, event_type, reason, recorded_at_ms
       FROM pz_approver_audit_events
       WHERE installation_ari = ?
       ORDER BY recorded_at_ms DESC
       LIMIT ${safeLimit}`,
    )
    .bindParams(installationAri)
    .execute();

  return result.rows.map((row) => ({
    eventId: row.event_id,
    targetAccountId: row.target_account_id,
    actorAccountId: row.actor_account_id,
    eventType: row.event_type,
    reason: row.reason,
    recordedAtMs: Number(row.recorded_at_ms),
  }));
}

export type AuthorityOperationType =
  | 'GRANT'
  | 'REVOCATION'
  | 'LEGACY_MIGRATION';

export async function submitAuthorityOperation(
  operationId: string,
  installationAri: string,
  operationType: AuthorityOperationType,
  targetAccountId: string,
  actorAccountId: string,
  reason: string,
): Promise<AuthorityOperation> {
  if (
    !operationId.trim() ||
    !installationAri.startsWith('ari:') ||
    !targetAccountId.trim() ||
    !actorAccountId.trim() ||
    !reason.trim() ||
    reason.trim().length > 1000 ||
    !['GRANT', 'REVOCATION', 'LEGACY_MIGRATION'].includes(operationType)
  ) {
    throw new Error('Valid authority operation details are required.');
  }

  if (
    operationType === 'REVOCATION' &&
    targetAccountId === actorAccountId
  ) {
    throw new Error('Self-revocation is not allowed.');
  }

  const normalizedReason = reason.trim();
  const now = Date.now();

  await sql
    .prepare(
      `INSERT INTO pz_authority_operations
       (operation_id, installation_ari, operation_type,
        target_account_id, actor_account_id, reason, status,
        created_at_ms, updated_at_ms, failure_reason)
       VALUES (?, ?, ?, ?, ?, ?, 'QUEUED', ?, ?, NULL)
       ON DUPLICATE KEY UPDATE operation_id = operation_id`,
    )
    .bindParams(
      operationId,
      installationAri,
      operationType,
      targetAccountId,
      actorAccountId,
      normalizedReason,
      now,
      now,
    )
    .execute();

  const result = await sql
    .prepare<AuthorityOperationRow>(
      `SELECT operation_id, installation_ari, operation_type,
              target_account_id, actor_account_id, reason, status,
              created_at_ms, updated_at_ms, failure_reason
       FROM pz_authority_operations
       WHERE operation_id = ?
       LIMIT 1`,
    )
    .bindParams(operationId)
    .execute();

  const row = result.rows[0];

  if (!row) {
    throw new Error('Unable to retrieve the submitted authority operation.');
  }

  if (
    row.installation_ari !== installationAri ||
    row.operation_type !== operationType ||
    row.target_account_id !== targetAccountId ||
    row.actor_account_id !== actorAccountId ||
    row.reason !== normalizedReason
  ) {
    throw new Error(
      'Operation ID is already associated with different request details.',
    );
  }

  return {
    operationId: row.operation_id,
    installationAri: row.installation_ari,
    operationType: row.operation_type as AuthorityOperationType,
    targetAccountId: row.target_account_id,
    actorAccountId: row.actor_account_id,
    reason: row.reason,
    status: row.status as AuthorityOperation['status'],
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    failureReason: row.failure_reason,
  };
}

export async function getAuthorityOperation(
  operationId: string,
): Promise<AuthorityOperation | null> {
  const result = await sql
    .prepare<AuthorityOperationRow>(
      `SELECT operation_id, installation_ari, operation_type,
              target_account_id, actor_account_id, reason, status,
              created_at_ms, updated_at_ms, failure_reason
       FROM pz_authority_operations
       WHERE operation_id = ?
       LIMIT 1`,
    )
    .bindParams(operationId)
    .execute();

  const row = result.rows[0];
  if (!row) return null;

  return {
    operationId: row.operation_id,
    installationAri: row.installation_ari,
    operationType: row.operation_type as AuthorityOperationType,
    targetAccountId: row.target_account_id,
    actorAccountId: row.actor_account_id,
    reason: row.reason,
    status: row.status as AuthorityOperation['status'],
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    failureReason: row.failure_reason,
  };
}

export async function listQueuedAuthorityOperations(
  installationAri: string,
  limit = 50,
): Promise<AuthorityOperation[]> {
  if (!installationAri.startsWith('ari:')) {
    throw new Error('A verified installation identifier is required.');
  }

  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));

  const result = await sql
    .prepare<AuthorityOperationRow>(
      `SELECT operation_id, installation_ari, operation_type,
              target_account_id, actor_account_id, reason, status,
              created_at_ms, updated_at_ms, failure_reason
       FROM pz_authority_operations
       WHERE installation_ari = ?
         AND status = 'QUEUED'
       ORDER BY created_at_ms ASC
       LIMIT ${safeLimit}`,
    )
    .bindParams(installationAri)
    .execute();

  return result.rows.map((row) => ({
    operationId: row.operation_id,
    installationAri: row.installation_ari,
    operationType: row.operation_type as AuthorityOperationType,
    targetAccountId: row.target_account_id,
    actorAccountId: row.actor_account_id,
    reason: row.reason,
    status: row.status as AuthorityOperation['status'],
    createdAtMs: Number(row.created_at_ms),
    updatedAtMs: Number(row.updated_at_ms),
    failureReason: row.failure_reason,
  }));
}

interface AuthorityOperationUpdateResult {
  rows: {
    affectedRows: number;
  };
}

export async function markAuthorityOperationApplied(
  operationId: string,
): Promise<boolean> {
  const result = await sql
    .prepare(
      `UPDATE pz_authority_operations
       SET status = 'APPLIED',
           updated_at_ms = ?,
           failure_reason = NULL
       WHERE operation_id = ?
         AND status = 'QUEUED'`,
    )
    .bindParams(Date.now(), operationId)
    .execute() as unknown as AuthorityOperationUpdateResult;

  return result.rows.affectedRows === 1;
}

export async function markAuthorityOperationRejected(
  operationId: string,
  reason: string,
): Promise<boolean> {
  const normalizedReason = reason.trim();

  if (!operationId.trim() || !normalizedReason || normalizedReason.length > 1000) {
    throw new Error('A valid operation ID and rejection reason are required.');
  }

  const result = await sql
    .prepare(
      `UPDATE pz_authority_operations
       SET status = 'REJECTED',
           updated_at_ms = ?,
           failure_reason = ?
       WHERE operation_id = ?
         AND status = 'QUEUED'`,
    )
    .bindParams(Date.now(), normalizedReason, operationId)
    .execute() as unknown as AuthorityOperationUpdateResult;

  return result.rows.affectedRows === 1;
}