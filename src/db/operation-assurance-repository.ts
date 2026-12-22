import { createHash, randomUUID } from 'node:crypto';
import { sql } from '@forge/sql';
import { requireInstallationIdentity } from '../core/authorization/installation-identity';
import { AuthorizationRevocation } from '../core/domain/authorization-revocation';
import { validateAuthorizationRevocation } from '../core/domain/authorization-revocation.validation';
import { OperationAuthorization } from '../core/domain/authorization';
import { validateOperationAuthorization } from '../core/domain/authorization.validation';
import { Claim } from '../core/domain/claims';
import { validateClaim } from '../core/domain/claims.validation';
import { OperationDecision } from '../core/domain/decision';
import { validateOperationDecision } from '../core/domain/decision.validation';
import { EvidenceSource, Observation } from '../core/domain/evidence';
import {
  validateEvidenceSource,
  validateObservation,
} from '../core/domain/evidence.validation';
import { OperationAssessment } from '../core/domain/operation-assessment';
import { validateOperationAssessment } from '../core/domain/operation-assessment.validation';
import { SafetyCheck, SafetyRequirement } from '../core/domain/safety';
import { validateSafetyRegistry } from '../core/domain/safety.validation';
import {
  FeasibilityWindow,
  ResourceCapacity,
} from '../core/reasoning/feasibility';

export interface CoreOperationMeta {
  operationId: string;
  installationAri: string;
  createdBy: string;
  lastConfiguredBy: string | null;
  jiraProjectKey: string | null;
  linkedJiraKeys: string[];
  window: FeasibilityWindow | null;
  resourceCapacities: ResourceCapacity[];
  updatedAtMs: number;
}

export interface CoreSafetyConfig {
  operationId: string;
  safetyVersion: number;
  requirements: SafetyRequirement[];
  checks: SafetyCheck[];
  claims: Claim[];
  updatedBy: string;
  updatedAtMs: number;
}

export interface CoreObservationRecord {
  id: string;
  operationId: string;
  source: EvidenceSource;
  observation: Observation;
  recordedBy: string;
  recordedAtMs: number;
}

export interface CoreDecisionRecord {
  id: string;
  operationId: string;
  stateVersion: number;
  aggregateVersion: number;
  safetyVersion: number;
  assessment: OperationAssessment;
  decision: OperationDecision;
  createdBy: string;
  createdAtMs: number;
}

export interface CoreAuthorizationRecord {
  id: string;
  operationId: string;
  decisionId: string;
  stateVersion: number;
  aggregateVersion: number;
  safetyVersion: number;
  actorId: string;
  authorization: OperationAuthorization;
  revocations: AuthorizationRevocation[];
  createdAtMs: number;
}

interface MetaRow {
  operation_id: string;
  installation_ari: string;
  created_by: string;
  last_configured_by: string | null;
  jira_project_key: string | null;
  linked_jira_keys_json: string;
  window_json: string | null;
  resource_capacities_json: string;
  updated_at_ms: string | number;
}

function mapMetaRow(row: MetaRow): CoreOperationMeta {
  return {
    operationId: row.operation_id,
    installationAri: row.installation_ari,
    createdBy: row.created_by,
    lastConfiguredBy: row.last_configured_by,
    jiraProjectKey: row.jira_project_key,
    linkedJiraKeys: JSON.parse(row.linked_jira_keys_json) as string[],
    window: row.window_json ? (JSON.parse(row.window_json) as FeasibilityWindow) : null,
    resourceCapacities: JSON.parse(row.resource_capacities_json) as ResourceCapacity[],
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export async function upsertCoreOperationMeta(params: {
  operationId: string;
  installationAri: string;
  createdBy?: string;
  lastConfiguredBy?: string | null;
  jiraProjectKey?: string | null;
  linkedJiraKeys?: string[];
  window?: FeasibilityWindow | null;
  resourceCapacities?: ResourceCapacity[];
}): Promise<CoreOperationMeta> {
  const installationAri = requireInstallationIdentity(params.installationAri);
  const existing = await getCoreOperationMeta(params.operationId, installationAri);
  const nowStr = String(Date.now());

  const createdBy = existing?.createdBy ?? params.createdBy ?? 'unknown-actor';
  const lastConfiguredBy =
    params.lastConfiguredBy !== undefined
      ? params.lastConfiguredBy
      : existing?.lastConfiguredBy ?? null;
  const jiraProjectKey =
    params.jiraProjectKey !== undefined
      ? params.jiraProjectKey
      : existing?.jiraProjectKey ?? null;
  const linkedJiraKeys =
    params.linkedJiraKeys !== undefined
      ? [...new Set(params.linkedJiraKeys.map((k) => k.trim().toUpperCase()).filter(Boolean))]
      : existing?.linkedJiraKeys ?? [];
  const windowVal =
    params.window !== undefined ? params.window : existing?.window ?? null;
  const resourceCapacities =
    params.resourceCapacities !== undefined
      ? params.resourceCapacities
      : existing?.resourceCapacities ?? [];

  if (existing) {
    await sql
      .prepare(
        `UPDATE pz_core_operation_meta
         SET last_configured_by = ?, jira_project_key = ?, linked_jira_keys_json = ?,
             window_json = ?, resource_capacities_json = ?, updated_at_ms = ?
         WHERE operation_id = ? AND installation_ari = ?`,
      )
      .bindParams(
        lastConfiguredBy,
        jiraProjectKey,
        JSON.stringify(linkedJiraKeys),
        windowVal ? JSON.stringify(windowVal) : null,
        JSON.stringify(resourceCapacities),
        nowStr,
        params.operationId,
        installationAri,
      )
      .execute();
  } else {
    await sql
      .prepare(
        `INSERT INTO pz_core_operation_meta
         (operation_id, installation_ari, created_by, last_configured_by, jira_project_key,
          linked_jira_keys_json, window_json, resource_capacities_json, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bindParams(
        params.operationId,
        installationAri,
        createdBy,
        lastConfiguredBy,
        jiraProjectKey,
        JSON.stringify(linkedJiraKeys),
        windowVal ? JSON.stringify(windowVal) : null,
        JSON.stringify(resourceCapacities),
        nowStr,
      )
      .execute();
  }

  return (await getCoreOperationMeta(params.operationId, installationAri))!;
}

export async function getCoreOperationMeta(
  operationId: string,
  installationAri: string,
): Promise<CoreOperationMeta | null> {
  installationAri = requireInstallationIdentity(installationAri);
  const res = await sql
    .prepare<MetaRow>(
      `SELECT * FROM pz_core_operation_meta
       WHERE operation_id = ? AND installation_ari = ?
       LIMIT 1`,
    )
    .bindParams(operationId, installationAri)
    .execute();
  return res.rows[0] ? mapMetaRow(res.rows[0]) : null;
}

export async function listCoreOperationMetas(
  installationAri: string,
  limit = 100,
): Promise<CoreOperationMeta[]> {
  installationAri = requireInstallationIdentity(installationAri);
  const safeLimit = Math.max(1, Math.min(200, Math.floor(limit)));
  const res = await sql
    .prepare<MetaRow>(
      `SELECT * FROM pz_core_operation_meta
       WHERE installation_ari = ?
       ORDER BY updated_at_ms DESC
       LIMIT ${safeLimit}`,
    )
    .bindParams(installationAri)
    .execute();
  return res.rows.map(mapMetaRow);
}

export async function saveOperationSafetyConfig(params: {
  operationId: string;
  installationAri: string;
  requirements: SafetyRequirement[];
  checks: SafetyCheck[];
  claims: Claim[];
  updatedBy: string;
}): Promise<CoreSafetyConfig> {
  const installationAri = requireInstallationIdentity(params.installationAri);

  for (const req of params.requirements) {
    if (req.operationId !== params.operationId) {
      throw new Error(`Safety requirement "${req.id}" belongs to another operation.`);
    }
  }
  const safetyIssues = validateSafetyRegistry(params.requirements, params.checks);
  if (safetyIssues.length > 0) {
    throw new Error(
      `Invalid safety configuration: ${safetyIssues.map((i) => i.message).join('; ')}`,
    );
  }

  const claimIds = new Set<string>();
  for (const claim of params.claims) {
    if (claim.operationId !== params.operationId) {
      throw new Error(`Claim "${claim.id}" belongs to another operation.`);
    }
    if (claimIds.has(claim.id)) {
      throw new Error(`Duplicate claim ID: ${claim.id}`);
    }
    claimIds.add(claim.id);
    const issues = validateClaim(claim);
    if (issues.length > 0) {
      throw new Error(
        `Invalid claim "${claim.id}": ${issues.map((i) => i.message).join('; ')}`,
      );
    }
  }

  const latest = await getLatestOperationSafetyConfig(params.operationId, installationAri);
  const nextVersion = latest ? latest.safetyVersion + 1 : 1;
  const nowMs = Date.now();

  await sql
    .prepare(
      `INSERT INTO pz_core_operation_safety
       (operation_id, installation_ari, safety_version, requirements_json,
        checks_json, claims_json, updated_by, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bindParams(
      params.operationId,
      installationAri,
      nextVersion,
      JSON.stringify(params.requirements),
      JSON.stringify(params.checks),
      JSON.stringify(params.claims),
      params.updatedBy,
      String(nowMs),
    )
    .execute();

  return {
    operationId: params.operationId,
    safetyVersion: nextVersion,
    requirements: params.requirements,
    checks: params.checks,
    claims: params.claims,
    updatedBy: params.updatedBy,
    updatedAtMs: nowMs,
  };
}

export async function getLatestOperationSafetyConfig(
  operationId: string,
  installationAri: string,
): Promise<CoreSafetyConfig | null> {
  installationAri = requireInstallationIdentity(installationAri);
  const res = await sql
    .prepare<{
      operation_id: string;
      safety_version: string | number;
      requirements_json: string;
      checks_json: string;
      claims_json: string;
      updated_by: string;
      updated_at_ms: string | number;
    }>(
      `SELECT * FROM pz_core_operation_safety
       WHERE operation_id = ? AND installation_ari = ?
       ORDER BY safety_version DESC
       LIMIT 1`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  const row = res.rows[0];
  if (!row) return null;
  return {
    operationId: row.operation_id,
    safetyVersion: Number(row.safety_version),
    requirements: JSON.parse(row.requirements_json) as SafetyRequirement[],
    checks: JSON.parse(row.checks_json) as SafetyCheck[],
    claims: JSON.parse(row.claims_json) as Claim[],
    updatedBy: row.updated_by,
    updatedAtMs: Number(row.updated_at_ms),
  };
}

export async function appendOperationObservation(params: {
  operationId: string;
  installationAri: string;
  source: EvidenceSource;
  observation: Observation;
  recordedBy: string;
}): Promise<CoreObservationRecord> {
  const installationAri = requireInstallationIdentity(params.installationAri);

  const srcIssues = validateEvidenceSource(params.source);
  if (srcIssues.length > 0) {
    throw new Error(
      `Invalid evidence source: ${srcIssues.map((i) => i.message).join('; ')}`,
    );
  }
  if (params.observation.operationId !== params.operationId) {
    throw new Error('Observation operation ID mismatch.');
  }
  if (params.observation.sourceId !== params.source.id) {
    throw new Error('Observation sourceId must match source.id.');
  }
  const obsIssues = validateObservation(params.observation);
  if (obsIssues.length > 0) {
    throw new Error(
      `Invalid observation: ${obsIssues.map((i) => i.message).join('; ')}`,
    );
  }

  const nowMs = Date.now();
  await sql
    .prepare(
      `INSERT INTO pz_core_operation_observations
       (id, operation_id, installation_ari, source_json, observation_json, recorded_by, recorded_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    )
    .bindParams(
      params.observation.id,
      params.operationId,
      installationAri,
      JSON.stringify(params.source),
      JSON.stringify(params.observation),
      params.recordedBy,
      String(nowMs),
    )
    .execute();

  return {
    id: params.observation.id,
    operationId: params.operationId,
    source: params.source,
    observation: params.observation,
    recordedBy: params.recordedBy,
    recordedAtMs: nowMs,
  };
}

export async function listOperationObservations(
  operationId: string,
  installationAri: string,
): Promise<CoreObservationRecord[]> {
  installationAri = requireInstallationIdentity(installationAri);
  const res = await sql
    .prepare<{
      id: string;
      operation_id: string;
      source_json: string;
      observation_json: string;
      recorded_by: string;
      recorded_at_ms: string | number;
    }>(
      `SELECT * FROM pz_core_operation_observations
       WHERE operation_id = ? AND installation_ari = ?
       ORDER BY recorded_at_ms ASC`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  return res.rows.map((r) => ({
    id: r.id,
    operationId: r.operation_id,
    source: JSON.parse(r.source_json) as EvidenceSource,
    observation: JSON.parse(r.observation_json) as Observation,
    recordedBy: r.recorded_by,
    recordedAtMs: Number(r.recorded_at_ms),
  }));
}

export async function saveOperationDecisionRecord(params: {
  operationId: string;
  installationAri: string;
  stateVersion: number;
  aggregateVersion: number;
  safetyVersion: number;
  assessment: OperationAssessment;
  decision: OperationDecision;
  createdBy: string;
}): Promise<CoreDecisionRecord> {
  const installationAri = requireInstallationIdentity(params.installationAri);

  const aIssues = validateOperationAssessment(params.assessment);
  if (aIssues.length > 0) {
    throw new Error(`Invalid assessment: ${aIssues.map((i) => i.code).join(', ')}`);
  }
  const dIssues = validateOperationDecision(params.decision);
  if (dIssues.length > 0) {
    throw new Error(`Invalid decision: ${dIssues.map((i) => i.code).join(', ')}`);
  }

  const nowMs = Date.now();
  await sql
    .prepare(
      `INSERT INTO pz_core_operation_decisions
       (id, operation_id, installation_ari, state_version, aggregate_version, safety_version,
        assessment_json, decision_json, created_by, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bindParams(
      params.decision.id,
      params.operationId,
      installationAri,
      params.stateVersion,
      params.aggregateVersion,
      params.safetyVersion,
      JSON.stringify(params.assessment),
      JSON.stringify(params.decision),
      params.createdBy,
      String(nowMs),
    )
    .execute();

  return {
    id: params.decision.id,
    operationId: params.operationId,
    stateVersion: params.stateVersion,
    aggregateVersion: params.aggregateVersion,
    safetyVersion: params.safetyVersion,
    assessment: params.assessment,
    decision: params.decision,
    createdBy: params.createdBy,
    createdAtMs: nowMs,
  };
}

export async function listOperationDecisionRecords(
  operationId: string,
  installationAri: string,
): Promise<CoreDecisionRecord[]> {
  installationAri = requireInstallationIdentity(installationAri);
  const res = await sql
    .prepare<{
      id: string;
      operation_id: string;
      state_version: string | number;
      aggregate_version: string | number;
      safety_version: string | number;
      assessment_json: string;
      decision_json: string;
      created_by: string;
      created_at_ms: string | number;
    }>(
      `SELECT * FROM pz_core_operation_decisions
       WHERE operation_id = ? AND installation_ari = ?
       ORDER BY created_at_ms DESC`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  return res.rows.map((r) => ({
    id: r.id,
    operationId: r.operation_id,
    stateVersion: Number(r.state_version),
    aggregateVersion: Number(r.aggregate_version),
    safetyVersion: Number(r.safety_version),
    assessment: JSON.parse(r.assessment_json) as OperationAssessment,
    decision: JSON.parse(r.decision_json) as OperationDecision,
    createdBy: r.created_by,
    createdAtMs: Number(r.created_at_ms),
  }));
}

export async function saveOperationAuthorizationRecord(params: {
  operationId: string;
  installationAri: string;
  decisionId: string;
  stateVersion: number;
  aggregateVersion: number;
  safetyVersion: number;
  actorId: string;
  authorization: OperationAuthorization;
}): Promise<CoreAuthorizationRecord> {
  const installationAri = requireInstallationIdentity(params.installationAri);
  const issues = validateOperationAuthorization(params.authorization);
  if (issues.length > 0) {
    throw new Error(`Invalid authorization: ${issues.map((i) => i.code).join(', ')}`);
  }

  const nowMs = Date.now();
  await sql
    .prepare(
      `INSERT INTO pz_core_operation_authorizations
       (id, operation_id, installation_ari, decision_id, state_version,
        aggregate_version, safety_version, actor_id, authorization_json, revocations_json, created_at_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bindParams(
      params.authorization.id,
      params.operationId,
      installationAri,
      params.decisionId,
      params.stateVersion,
      params.aggregateVersion,
      params.safetyVersion,
      params.actorId,
      JSON.stringify(params.authorization),
      JSON.stringify([]),
      String(nowMs),
    )
    .execute();

  return {
    id: params.authorization.id,
    operationId: params.operationId,
    decisionId: params.decisionId,
    stateVersion: params.stateVersion,
    aggregateVersion: params.aggregateVersion,
    safetyVersion: params.safetyVersion,
    actorId: params.actorId,
    authorization: params.authorization,
    revocations: [],
    createdAtMs: nowMs,
  };
}

export async function listOperationAuthorizationRecords(
  operationId: string,
  installationAri: string,
): Promise<CoreAuthorizationRecord[]> {
  installationAri = requireInstallationIdentity(installationAri);
  const res = await sql
    .prepare<{
      id: string;
      operation_id: string;
      decision_id: string;
      state_version: string | number;
      aggregate_version: string | number;
      safety_version: string | number;
      actor_id: string;
      authorization_json: string;
      revocations_json: string;
      created_at_ms: string | number;
    }>(
      `SELECT * FROM pz_core_operation_authorizations
       WHERE operation_id = ? AND installation_ari = ?
       ORDER BY created_at_ms DESC`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  return res.rows.map((r) => ({
    id: r.id,
    operationId: r.operation_id,
    decisionId: r.decision_id,
    stateVersion: Number(r.state_version),
    aggregateVersion: Number(r.aggregate_version),
    safetyVersion: Number(r.safety_version),
    actorId: r.actor_id,
    authorization: JSON.parse(r.authorization_json) as OperationAuthorization,
    revocations: JSON.parse(r.revocations_json) as AuthorizationRevocation[],
    createdAtMs: Number(r.created_at_ms),
  }));
}

export async function appendAuthorizationRevocation(params: {
  operationId: string;
  installationAri: string;
  revocation: AuthorizationRevocation;
}): Promise<CoreAuthorizationRecord | null> {
  const installationAri = requireInstallationIdentity(params.installationAri);
  const issues = validateAuthorizationRevocation(params.revocation);
  if (issues.length > 0) {
    throw new Error(
      `Invalid authorization revocation: ${issues.map((i) => i.code).join(', ')}`,
    );
  }

  const records = await listOperationAuthorizationRecords(
    params.operationId,
    installationAri,
  );
  const target = records.find(
    (r) => r.authorization.id === params.revocation.authorizationId,
  );
  if (!target) return null;

  if (target.revocations.some((rv) => rv.id === params.revocation.id)) {
    return target;
  }

  const nextRevocations = [...target.revocations, params.revocation];
  await sql
    .prepare(
      `UPDATE pz_core_operation_authorizations
       SET revocations_json = ?
       WHERE id = ? AND operation_id = ? AND installation_ari = ?`,
    )
    .bindParams(
      JSON.stringify(nextRevocations),
      target.id,
      params.operationId,
      installationAri,
    )
    .execute();

  return {
    ...target,
    revocations: nextRevocations,
  };
}

export interface CoreAssuranceLedgerRow {
  id: string;
  operationId: string;
  installationAri: string;
  eventType: string;
  actorId: string;
  operationStateVersion: number;
  payloadJson: string;
  prevHash: string;
  entryHash: string;
  createdAtMs: number;
}

export interface VerifiedCoreLedgerEntry extends CoreAssuranceLedgerRow {
  valid: boolean;
}

export interface CoreChainVerificationResult {
  valid: boolean;
  totalEvents: number;
  verifiedCount: number;
  brokenAtEventId: string | null;
  chainHead: string;
  events: VerifiedCoreLedgerEntry[];
}

export function computeCoreLedgerEntryHash(params: {
  prevHash: string;
  operationId: string;
  eventType: string;
  actorId: string;
  stateVersion: number;
  payloadJson: string;
}): string {
  return createHash('sha256')
    .update(
      `${params.prevHash}|${params.operationId}|${params.eventType}|${params.actorId}|${params.stateVersion}|${params.payloadJson}`,
    )
    .digest('hex');
}

function isDuplicateLedgerKey(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err).toLowerCase();
  return msg.includes('duplicate') || msg.includes('unique') || msg.includes('er_dup_entry');
}

export async function appendCoreAssuranceLedgerEvent(params: {
  operationId: string;
  installationAri: string;
  eventType: string;
  actorId: string;
  stateVersion: number;
  payload: Record<string, unknown>;
}): Promise<CoreAssuranceLedgerRow> {
  const installationAri = requireInstallationIdentity(params.installationAri);
  const payloadJson = JSON.stringify(params.payload ?? {});
  const maxAttempts = 6;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const latest = await sql
      .prepare<{ entry_hash: string; created_at_ms: string | number }>(
        `SELECT entry_hash, created_at_ms FROM pz_core_assurance_ledger
         WHERE operation_id = ? AND installation_ari = ?
         ORDER BY created_at_ms DESC
         LIMIT 1`,
      )
      .bindParams(params.operationId, installationAri)
      .execute();

    const latestRow = latest.rows[0];
    const prevHash = latestRow?.entry_hash ?? 'GENESIS';
    const lastTs = latestRow ? Number(latestRow.created_at_ms) : 0;
    const createdAtMs = Math.max(Date.now(), lastTs + 1);
    const id = `ledger-${randomUUID()}`;
    const entryHash = computeCoreLedgerEntryHash({
      prevHash,
      operationId: params.operationId,
      eventType: params.eventType,
      actorId: params.actorId,
      stateVersion: params.stateVersion,
      payloadJson,
    });

    try {
      await sql
        .prepare(
          `INSERT INTO pz_core_assurance_ledger
           (id, operation_id, installation_ari, event_type, actor_id,
            operation_state_version, payload_json, prev_hash, entry_hash, created_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .bindParams(
          id,
          params.operationId,
          installationAri,
          params.eventType,
          params.actorId,
          params.stateVersion,
          payloadJson,
          prevHash,
          entryHash,
          String(createdAtMs),
        )
        .execute();

      return {
        id,
        operationId: params.operationId,
        installationAri,
        eventType: params.eventType,
        actorId: params.actorId,
        operationStateVersion: params.stateVersion,
        payloadJson,
        prevHash,
        entryHash,
        createdAtMs,
      };
    } catch (err) {
      if (isDuplicateLedgerKey(err) && attempt < maxAttempts) {
        await new Promise((r) => setTimeout(r, 15 + Math.floor(Math.random() * 45)));
        continue;
      }
      throw err;
    }
  }

  throw new Error('Failed to append Core Operation assurance ledger event.');
}

export async function verifyCoreOperationChain(
  operationId: string,
  installationAri: string,
): Promise<CoreChainVerificationResult> {
  installationAri = requireInstallationIdentity(installationAri);
  const res = await sql
    .prepare<{
      id: string;
      operation_id: string;
      installation_ari: string;
      event_type: string;
      actor_id: string;
      operation_state_version: string | number;
      payload_json: string;
      prev_hash: string;
      entry_hash: string;
      created_at_ms: string | number;
    }>(
      `SELECT * FROM pz_core_assurance_ledger
       WHERE operation_id = ? AND installation_ari = ?
       ORDER BY created_at_ms ASC`,
    )
    .bindParams(operationId, installationAri)
    .execute();

  let expectedPrev = 'GENESIS';
  let chainValid = true;
  let verifiedCount = 0;
  let brokenAtEventId: string | null = null;

  const events: VerifiedCoreLedgerEntry[] = res.rows.map((r) => {
    const stateVersion = Number(r.operation_state_version);
    const recomputed = computeCoreLedgerEntryHash({
      prevHash: r.prev_hash,
      operationId: r.operation_id,
      eventType: r.event_type,
      actorId: r.actor_id,
      stateVersion,
      payloadJson: r.payload_json,
    });
    const linkOk = r.prev_hash === expectedPrev && recomputed === r.entry_hash;
    if (linkOk) {
      verifiedCount++;
    } else if (chainValid) {
      chainValid = false;
      brokenAtEventId = r.id;
    }
    expectedPrev = r.entry_hash;

    return {
      id: r.id,
      operationId: r.operation_id,
      installationAri: r.installation_ari,
      eventType: r.event_type,
      actorId: r.actor_id,
      operationStateVersion: stateVersion,
      payloadJson: r.payload_json,
      prevHash: r.prev_hash,
      entryHash: r.entry_hash,
      createdAtMs: Number(r.created_at_ms),
      valid: linkOk,
    };
  });

  const chainHead =
    events.length > 0 ? events[events.length - 1].entryHash : 'GENESIS';

  return {
    valid: chainValid,
    totalEvents: events.length,
    verifiedCount,
    brokenAtEventId,
    chainHead,
    events,
  };
}
