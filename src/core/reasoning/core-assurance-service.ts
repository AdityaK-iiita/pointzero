import { randomUUID } from 'node:crypto';
import {
  AuthorizationRevocation,
} from '../domain/authorization-revocation';
import { OperationAuthorization } from '../domain/authorization';
import { Claim } from '../domain/claims';
import { OperationDecision } from '../domain/decision';
import { EvidenceReference, EvidenceSource, Observation } from '../domain/evidence';
import { Operation } from '../domain/operation';
import { OperationAssessment } from '../domain/operation-assessment';
import { OperationTransitionEvent } from '../domain/operation-transition-event';
import { RecoveryPath, RecoveryPrerequisiteCheck } from '../domain/recovery';
import { SafetyCheck, SafetyRequirement } from '../domain/safety';
import { OperationalTask } from '../domain/task';
import { evaluateAuthorization } from './authorization-evaluator';
import {
  AuthorizationStatus,
  evaluateAuthorizationStatus,
} from './authorization-status-evaluator';
import { evaluateDecision } from './decision-evaluator';
import { FeasibilityWindow, ResourceCapacity } from './feasibility';
import { evaluateOperation } from './operation-evaluator';
import { OperationalApprover } from '../../db/operational-approver-repository';
import {
  appendAuthorizationRevocation,
  appendCoreAssuranceLedgerEvent,
  CoreAuthorizationRecord,
  CoreChainVerificationResult,
  CoreDecisionRecord,
  CoreObservationRecord,
  CoreOperationMeta,
  CoreSafetyConfig,
  getCoreOperationMeta,
  getLatestOperationSafetyConfig,
  listOperationAuthorizationRecords,
  listOperationDecisionRecords,
  listOperationObservations,
  saveOperationAuthorizationRecord,
  saveOperationDecisionRecord,
  verifyCoreOperationChain,
} from '../../db/operation-assurance-repository';
import { OperationAggregate } from '../../db/operation-aggregate-repository';

export const CORE_REASONING_VERSION = '1.0.0';
export const DEFAULT_MAX_EVIDENCE_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export interface LinkedJiraIssueSummary {
  key: string;
  id?: string;
  summary: string;
  statusName: string;
  assigneeName: string;
}

export interface CoreOperationBundle {
  operation: Operation;
  aggregate: OperationAggregate | null;
  transitionEvents: OperationTransitionEvent[];
  meta: CoreOperationMeta | null;
  safetyConfig: CoreSafetyConfig | null;
  observations: CoreObservationRecord[];
  latestAssessment: OperationAssessment | null;
  latestDecision: OperationDecision | null;
  decisionRecord: CoreDecisionRecord | null;
  latestAuthorization: OperationAuthorization | null;
  authorizationStatus: AuthorizationStatus | 'NONE';
  revocations: AuthorizationRevocation[];
  assessmentIsCurrent: boolean;
  linkedJiraIssues?: LinkedJiraIssueSummary[];
  ledgerVerification?: CoreChainVerificationResult;
}

export function isStateVersionCurrentForExecution(params: {
  operation: Operation;
  recordedStateVersion: number;
  ledgerEvents?: Array<{ eventType: string; operationStateVersion: number; payloadJson: string }>;
}): boolean {
  const { operation, recordedStateVersion, ledgerEvents } = params;
  if (recordedStateVersion === operation.stateVersion) return true;
  if (
    recordedStateVersion < 0 ||
    operation.stateVersion <= recordedStateVersion ||
    !ledgerEvents ||
    ledgerEvents.length === 0
  ) {
    return false;
  }
  if (operation.lifecycle !== 'IN_PROGRESS' && operation.lifecycle !== 'PAUSED') {
    return false;
  }

  const executionTransitions = new Map<number, { from?: string; to?: string }>();
  for (const ev of ledgerEvents) {
    if (ev.operationStateVersion <= recordedStateVersion) continue;
    if (ev.eventType === 'CONFIGURATION_SAVED' || ev.eventType === 'SAFETY_CONFIGURED') {
      return false;
    }
    if (ev.eventType === 'LIFECYCLE_TRANSITIONED') {
      try {
        const parsed = JSON.parse(ev.payloadJson) as { from?: string; to?: string };
        executionTransitions.set(ev.operationStateVersion, parsed);
      } catch {
        return false;
      }
    }
  }

  for (let sv = recordedStateVersion + 1; sv <= operation.stateVersion; sv += 1) {
    const tr = executionTransitions.get(sv);
    if (!tr) return false;
    const isForwardExecution =
      (tr.from === 'READY' && tr.to === 'IN_PROGRESS') ||
      (tr.from === 'IN_PROGRESS' && tr.to === 'PAUSED') ||
      (tr.from === 'PAUSED' && tr.to === 'IN_PROGRESS');
    if (!isForwardExecution) return false;
  }
  return true;
}

export function isAggregateVersionCurrentForExecution(params: {
  recordedAggregateVersion: number;
  currentAggregateVersion: number;
  ledgerEvents?: Array<{ eventType: string; payloadJson: string }>;
}): boolean {
  const { recordedAggregateVersion, currentAggregateVersion, ledgerEvents } = params;
  if (recordedAggregateVersion === currentAggregateVersion) return true;
  if (recordedAggregateVersion < 0 || currentAggregateVersion <= recordedAggregateVersion) {
    return false;
  }
  if (!ledgerEvents || ledgerEvents.length === 0) return false;

  const taskLifecycleVersions = new Set<number>();
  for (const ev of ledgerEvents) {
    let aggVer: number | null = null;
    try {
      const parsed = JSON.parse(ev.payloadJson) as { aggregateVersion?: unknown };
      if (typeof parsed.aggregateVersion === 'number') {
        aggVer = parsed.aggregateVersion;
      }
    } catch {
      aggVer = null;
    }
    if (aggVer === null || aggVer <= recordedAggregateVersion) continue;
    if (ev.eventType === 'CONFIGURATION_SAVED') {
      return false;
    }
    if (ev.eventType === 'TASK_LIFECYCLE_UPDATED') {
      taskLifecycleVersions.add(aggVer);
    }
  }

  for (let v = recordedAggregateVersion + 1; v <= currentAggregateVersion; v += 1) {
    if (!taskLifecycleVersions.has(v)) {
      return false;
    }
  }
  return true;
}

export function computeAuthorizationStatusForBundle(params: {
  operation: Operation;
  aggregateVersion: number;
  safetyVersion: number;
  authRecord: CoreAuthorizationRecord | null;
  ledgerEvents?: Array<{ eventType: string; operationStateVersion: number; payloadJson: string }>;
}): AuthorizationStatus | 'NONE' {
  const { operation, aggregateVersion, safetyVersion, authRecord, ledgerEvents } = params;
  if (!authRecord) return 'NONE';

  const domainStatus = evaluateAuthorizationStatus({
    operation,
    authorization: authRecord.authorization,
    revocations: authRecord.revocations,
  });

  if (domainStatus === 'REVOKED') return 'REVOKED';
  if (domainStatus === 'STALE') {
    const validAcrossExecution = isStateVersionCurrentForExecution({
      operation,
      recordedStateVersion: authRecord.authorization.operationStateVersion,
      ledgerEvents,
    });
    if (!validAcrossExecution) return 'STALE';
  }

  if (
    !isAggregateVersionCurrentForExecution({
      recordedAggregateVersion: authRecord.aggregateVersion,
      currentAggregateVersion: aggregateVersion,
      ledgerEvents,
    }) ||
    authRecord.safetyVersion !== safetyVersion
  ) {
    return 'STALE';
  }

  return 'ACTIVE';
}

export async function assembleCoreOperationBundle(params: {
  operation: Operation;
  aggregate: OperationAggregate | null;
  transitionEvents: OperationTransitionEvent[];
  installationAri: string;
  linkedJiraIssues?: LinkedJiraIssueSummary[];
}): Promise<CoreOperationBundle> {
  const {
    operation,
    aggregate,
    transitionEvents,
    installationAri,
    linkedJiraIssues,
  } = params;
  const [meta, safetyConfig, observations, decisions, authorizations, ledgerVerification] =
    await Promise.all([
      getCoreOperationMeta(operation.id, installationAri),
      getLatestOperationSafetyConfig(operation.id, installationAri),
      listOperationObservations(operation.id, installationAri),
      listOperationDecisionRecords(operation.id, installationAri),
      listOperationAuthorizationRecords(operation.id, installationAri),
      verifyCoreOperationChain(operation.id, installationAri).catch(() => undefined),
    ]);

  const aggregateVersion = aggregate?.aggregateVersion ?? -1;
  const safetyVersion = safetyConfig?.safetyVersion ?? 0;

  const latestDecisionRec = decisions[0] ?? null;
  const latestAuthRec = authorizations[0] ?? null;

  const assessmentIsCurrent = Boolean(
    latestDecisionRec &&
      isStateVersionCurrentForExecution({
        operation,
        recordedStateVersion: latestDecisionRec.stateVersion,
        ledgerEvents: ledgerVerification?.events,
      }) &&
      isAggregateVersionCurrentForExecution({
        recordedAggregateVersion: latestDecisionRec.aggregateVersion,
        currentAggregateVersion: aggregateVersion,
        ledgerEvents: ledgerVerification?.events,
      }) &&
      latestDecisionRec.safetyVersion === safetyVersion,
  );

  const authorizationStatus = computeAuthorizationStatusForBundle({
    operation,
    aggregateVersion,
    safetyVersion,
    authRecord: latestAuthRec,
    ledgerEvents: ledgerVerification?.events,
  });

  return {
    operation,
    aggregate,
    transitionEvents,
    meta,
    safetyConfig,
    observations,
    latestAssessment: latestDecisionRec?.assessment ?? null,
    latestDecision: latestDecisionRec?.decision ?? null,
    decisionRecord: latestDecisionRec,
    latestAuthorization: latestAuthRec?.authorization ?? null,
    authorizationStatus,
    revocations: latestAuthRec?.revocations ?? [],
    assessmentIsCurrent,
    linkedJiraIssues: linkedJiraIssues ?? [],
    ...(ledgerVerification ? { ledgerVerification } : {}),
  };
}

/**
 * Resolves the authoritative claim reference and latest non-superseded observation
 * for a newly submitted observation so Stage 2 field anomalies cleanly supersede
 * baseline assumptions when callers omit explicit target or supersede IDs.
 */
export function resolveObservationTargetAndSupersede(params: {
  operationId: string;
  subject: string;
  requestedReference?: EvidenceReference | null;
  requestedSupersedesId?: string | null;
  safetyConfig: CoreSafetyConfig | null;
  existingObservations: CoreObservationRecord[];
}): { reference: EvidenceReference; supersedesObservationId: string | null } {
  const {
    operationId,
    subject,
    requestedReference,
    requestedSupersedesId,
    safetyConfig,
    existingObservations,
  } = params;

  const trimmedSupersedes = requestedSupersedesId?.trim() || null;
  const supersededTarget = trimmedSupersedes
    ? existingObservations.find((o) => o.id === trimmedSupersedes)
    : undefined;

  let reference: EvidenceReference =
    requestedReference ?? { entityType: 'OPERATION', entityId: operationId };

  if (supersededTarget) {
    reference = supersededTarget.observation.reference;
  } else {
    const claims = safetyConfig?.claims ?? [];
    const exactClaim = claims.find(
      (c) =>
        c.subject === subject &&
        c.reference.entityType === reference.entityType &&
        c.reference.entityId === reference.entityId,
    );
    if (!exactClaim && reference.entityType === 'OPERATION') {
      const subjectClaim = claims.find((c) => c.subject === subject);
      if (subjectClaim) {
        reference = subjectClaim.reference;
      }
    }
  }

  if (trimmedSupersedes) {
    return { reference, supersedesObservationId: trimmedSupersedes };
  }

  const alreadySuperseded = new Set(
    existingObservations
      .map((o) => o.observation.supersedesObservationId)
      .filter((id): id is string => Boolean(id)),
  );

  const matchingActive = existingObservations
    .filter(
      (o) =>
        !alreadySuperseded.has(o.id) &&
        o.observation.subject === subject &&
        o.observation.reference.entityType === reference.entityType &&
        o.observation.reference.entityId === reference.entityId,
    )
    .sort((a, b) => b.recordedAtMs - a.recordedAtMs);

  return {
    reference,
    supersedesObservationId: matchingActive[0]?.id ?? null,
  };
}

export async function evaluateAndPersistCoreDecision(params: {
  operation: Operation;
  aggregate: OperationAggregate | null;
  installationAri: string;
  actorId: string;
  window?: FeasibilityWindow | null;
  resourceCapacities?: ResourceCapacity[];
  safetyConfig?: CoreSafetyConfig | null;
  observations?: CoreObservationRecord[];
}): Promise<CoreDecisionRecord> {
  const { operation, aggregate, installationAri, actorId } = params;
  const [meta, safetyConfig, obsRecords] = await Promise.all([
    getCoreOperationMeta(operation.id, installationAri),
    params.safetyConfig !== undefined
      ? Promise.resolve(params.safetyConfig)
      : getLatestOperationSafetyConfig(operation.id, installationAri),
    params.observations !== undefined
      ? Promise.resolve(params.observations)
      : listOperationObservations(operation.id, installationAri),
  ]);

  const tasks: OperationalTask[] = aggregate?.tasks ?? [];
  const recoveryPaths: RecoveryPath[] = aggregate?.recoveryPaths ?? [];
  const evaluatedAt = new Date().toISOString();
  const assessmentId = `assess-${randomUUID()}`;
  const toRuntimeClaimId = (id: string) =>
    id.includes(':CLAIM:') ? id : `${assessmentId}:CLAIM:${id}`;

  const recoveryPrerequisiteChecks: RecoveryPrerequisiteCheck[] = (
    aggregate?.prerequisiteChecks ?? []
  ).map((chk) => ({
    ...chk,
    requiredClaimAssessmentIds: chk.requiredClaimAssessmentIds.map(toRuntimeClaimId),
  }));

  const requirements: SafetyRequirement[] = safetyConfig?.requirements ?? [];
  const checks: SafetyCheck[] = (safetyConfig?.checks ?? []).map((chk) => ({
    ...chk,
    requiredClaimAssessmentIds: chk.requiredClaimAssessmentIds.map(toRuntimeClaimId),
  }));
  const claims: Claim[] = safetyConfig?.claims ?? [];
  const observations: Observation[] = obsRecords.map((o) => o.observation);

  const assessment = evaluateOperation({
    assessmentId,
    evaluatedAt,
    reasoningVersion: CORE_REASONING_VERSION,
    operation,
    tasks,
    resourceCapacities: params.resourceCapacities ?? meta?.resourceCapacities ?? [],
    window: params.window !== undefined ? params.window : meta?.window ?? null,
    safetyRequirements: requirements,
    safetyChecks: checks,
    recoveryPaths,
    recoveryPrerequisiteChecks,
    claims,
    observations,
    maxEvidenceAgeMs: DEFAULT_MAX_EVIDENCE_AGE_MS,
  });

  const decision = evaluateDecision({
    decisionId: `dec-${randomUUID()}`,
    decidedAt: evaluatedAt,
    reasoningVersion: CORE_REASONING_VERSION,
    operation,
    assessment,
  });

  const saved = await saveOperationDecisionRecord({
    operationId: operation.id,
    installationAri,
    stateVersion: operation.stateVersion,
    aggregateVersion: aggregate?.aggregateVersion ?? -1,
    safetyVersion: safetyConfig?.safetyVersion ?? 0,
    assessment,
    decision,
    createdBy: actorId,
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'ASSESSMENT_DECIDED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      decisionId: decision.id,
      outcome: decision.outcome,
      assessmentStatus: assessment.status,
      aggregateVersion: aggregate?.aggregateVersion ?? -1,
      safetyVersion: safetyConfig?.safetyVersion ?? 0,
    },
  });

  return saved;
}

export async function revokeActiveAuthorizationIfPresent(params: {
  operation: Operation;
  installationAri: string;
  actorId: string;
  reason: string;
}): Promise<void> {
  const records = await listOperationAuthorizationRecords(
    params.operation.id,
    params.installationAri,
  );
  const latest = records[0];
  if (!latest) return;

  const status = evaluateAuthorizationStatus({
    operation: params.operation,
    authorization: latest.authorization,
    revocations: latest.revocations,
  });

  // Revoke any un-revoked prior authorization (even if execution transitions already advanced
  // stateVersion to IN_PROGRESS / STALE) so the triggering reason and audit ledger event persist.
  if (status === 'REVOKED') return;

  const revocation: AuthorizationRevocation = {
    id: `rev-${randomUUID()}`,
    authorizationId: latest.authorization.id,
    operationId: params.operation.id,
    actorId: params.actorId,
    reason: params.reason,
    revokedAt: new Date().toISOString(),
    operationStateVersion: params.operation.stateVersion,
  };

  await appendAuthorizationRevocation({
    operationId: params.operation.id,
    installationAri: params.installationAri,
    revocation,
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: params.operation.id,
    installationAri: params.installationAri,
    eventType: 'AUTHORIZATION_REVOKED',
    actorId: params.actorId,
    stateVersion: params.operation.stateVersion,
    payload: {
      authorizationId: latest.authorization.id,
      revocationId: revocation.id,
      reason: params.reason,
    },
  });
}

export async function authorizeCoreOperationWithSoD(params: {
  operation: Operation;
  aggregate: OperationAggregate | null;
  installationAri: string;
  actorId: string;
  explanation: string;
  approvers: OperationalApprover[];
}): Promise<CoreAuthorizationRecord> {
  const { operation, aggregate, installationAri, actorId, explanation, approvers } =
    params;

  const [meta, safetyConfig, decisions] = await Promise.all([
    getCoreOperationMeta(operation.id, installationAri),
    getLatestOperationSafetyConfig(operation.id, installationAri),
    listOperationDecisionRecords(operation.id, installationAri),
  ]);

  // Strict Separation of Duties: operation creator or last configurer cannot self-authorize.
  if (meta?.createdBy && meta.createdBy === actorId) {
    throw new Error(
      'Separation of duties violation: the operation creator cannot authorize their own operation.',
    );
  }
  if (meta?.lastConfiguredBy && meta.lastConfiguredBy === actorId) {
    throw new Error(
      'Separation of duties violation: the actor who last configured tasks or recovery cannot authorize this operation.',
    );
  }
  if (safetyConfig?.updatedBy && safetyConfig.updatedBy === actorId) {
    throw new Error(
      'Separation of duties violation: the actor who last updated safety requirements cannot authorize this operation.',
    );
  }

  const aggregateVersion = aggregate?.aggregateVersion ?? -1;
  const safetyVersion = safetyConfig?.safetyVersion ?? 0;
  const latestDecisionRec = decisions[0];

  if (
    !latestDecisionRec ||
    latestDecisionRec.stateVersion !== operation.stateVersion ||
    latestDecisionRec.aggregateVersion !== aggregateVersion ||
    latestDecisionRec.safetyVersion !== safetyVersion
  ) {
    throw new Error(
      'No current assessment/decision exists for this operation version and configuration. Run Evaluate Operation first.',
    );
  }

  const authorization = evaluateAuthorization({
    authorizationId: `auth-${randomUUID()}`,
    authorizedAt: new Date().toISOString(),
    actorId,
    explanation: explanation.trim(),
    operation,
    decision: latestDecisionRec.decision,
    approverRegistry: {
      approvers: approvers.map((a) => ({
        actorId: a.accountId,
        active: true,
        designatedAt: new Date(a.grantedAtMs).toISOString(),
      })),
    },
  });

  const savedAuth = await saveOperationAuthorizationRecord({
    operationId: operation.id,
    installationAri,
    decisionId: latestDecisionRec.id,
    stateVersion: operation.stateVersion,
    aggregateVersion,
    safetyVersion,
    actorId,
    authorization,
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'AUTHORIZATION_GRANTED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      authorizationId: authorization.id,
      decisionId: latestDecisionRec.id,
      aggregateVersion,
      safetyVersion,
    },
  });

  return savedAuth;
}

export function buildEvidenceSource(params: {
  sourceType: EvidenceSource['type'];
  sourceName: string;
  actorId: string;
}): EvidenceSource {
  return {
    id: `src-${randomUUID()}`,
    type: params.sourceType,
    name: params.sourceName.trim() || `User ${params.actorId}`,
    description: `Submitted by ${params.actorId}`,
  };
}
