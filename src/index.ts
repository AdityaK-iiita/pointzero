import { createHash, randomUUID } from 'node:crypto';
import { requireOperationalApprover } from './core/authorization/operational-approver-guard';
import { createDraftOperation } from './core/domain/operation.factory';
import {
  getAuthorityOperation,
  isOperationalApprover,
  listApproverAuditEvents,
  listOperationalApprovers,
  submitAuthorityOperation,
} from './db/operational-approver-repository';

import { enqueueAuthorityOperation } from './db/authority-operations-queue';
import { requireInstallationIdentity } from './core/authorization/installation-identity';
import Resolver from '@forge/resolver';
import { applyMigrationsWithRetry, ensureMigrationsOnce } from './db/migrations';
import {
  appendExecutionEvent,
  clearTaskActuals,
  getLiveSessionState,
  getPlanById,
  getPlanBySlug,
  listExecutionEvents,
  listPlans,
  updatePlanLifecycle,
  upsertPlanHeader,
  upsertTaskActual,
  verifyExecutionChain,
} from './db/repository';
import {
  addJiraIssueComment,
  assertGlobalAdminPermission,
  assertProjectPermission,
  assignJiraIssue,
  bulkFetchIssuesByKeys,
  createBlocksLink,
  createIssuesBulk,
  deleteIssueLink,
  getAssignableUsers,
  getBlocksLinkTypeName,
  getIssueOpsProperty,
  getSingleIssue,
  getStandardIssueTypeId,
  hasGlobalAdminPermission,
  listProjects,
  runInBatches,
  searchPlanIssuesByLabel,
  setIssueOpsProperty,
  transitionIssueByCategory,
} from './jira/client';
import { loadAndEvaluatePlan } from './jira/graphLoader';
import {
  defaultOpsProperty,
  parsePointZeroOps,
  PointZeroOpsSchema,
} from './jira/opsProperty';
import { seedCoreBankingDemoPlan } from './jira/seeder';
import { addLabelsToIssue } from './jira/client';
import { searchIssuesByJql } from './jira/client';

import { Operation, OperationLifecycle } from './core/domain/operation';
import { OperationalTask, TaskLifecycle } from './core/domain/task';
import { RecoveryPath, RecoveryPrerequisiteCheck } from './core/domain/recovery';
import { SafetyCheck, SafetyRequirement } from './core/domain/safety';
import { Claim } from './core/domain/claims';
import { EvidenceSourceType, EvidenceReference, ObservationValue } from './core/domain/evidence';
import { AuthorizationRevocation } from './core/domain/authorization-revocation';
import { FeasibilityWindow, ResourceCapacity } from './core/reasoning/feasibility';
import { evaluateClaim } from './core/reasoning/claim-evaluator';
import { evaluateRecoverability } from './core/reasoning/recoverability-evaluator';
import { evaluateOperationTransitionEvent } from './core/reasoning/operation-transition-event-evaluator';
import {
  assembleCoreOperationBundle,
  authorizeCoreOperationWithSoD,
  buildEvidenceSource,
  CORE_REASONING_VERSION,
  computeAuthorizationStatusForBundle,
  DEFAULT_MAX_EVIDENCE_AGE_MS,
  evaluateAndPersistCoreDecision,
  isAggregateVersionCurrentForExecution,
  isStateVersionCurrentForExecution,
  LinkedJiraIssueSummary,
  resolveObservationTargetAndSupersede,
  revokeActiveAuthorizationIfPresent,
} from './core/reasoning/core-assurance-service';
import {
  createOperationSnapshot,
  getOperationById,
  appendOperationTransition,
  listOperationTransitionEvents,
} from './db/operation-repository';
import {
  createOperationAggregate,
  updateOperationAggregate,
  getOperationAggregate,
  getOperationAggregateHistory,
} from './db/operation-aggregate-repository';
import {
  appendAuthorizationRevocation,
  appendCoreAssuranceLedgerEvent,
  appendOperationObservation,
  getCoreOperationMeta,
  getLatestOperationSafetyConfig,
  listCoreOperationMetas,
  listOperationAuthorizationRecords,
  listOperationDecisionRecords,
  listOperationObservations,
  saveOperationSafetyConfig,
  upsertCoreOperationMeta,
  verifyCoreOperationChain,
} from './db/operation-assurance-repository';


const resolver = new Resolver();

function getActorId(context: { accountId?: string }): string {
  return context.accountId ?? 'unknown-actor';
}

function getInstallationAri(context: { installContext?: string }): string {
  return requireInstallationIdentity(context.installContext);
}

async function hydrateLinkedJiraIssues(
  keys: string[],
): Promise<LinkedJiraIssueSummary[]> {
  const cleanKeys = [...new Set(keys.map((k) => k.trim().toUpperCase()).filter(Boolean))];
  if (cleanKeys.length === 0) return [];
  try {
    const rawIssues = await bulkFetchIssuesByKeys(cleanKeys);
    return rawIssues.map((issue) => ({
      key: issue.key,
      summary: issue.fields.summary,
      statusName: issue.fields.status?.name ?? 'Unknown',
      assigneeName: issue.fields.assignee?.displayName ?? 'Unassigned',
    }));
  } catch {
    return [];
  }
}

async function assertIssueBelongsToProject(
  issueKey: string,
  expectedProjectKey: string,
): Promise<void> {
  const cleanKey = issueKey.trim().toUpperCase();
  if (!cleanKey) throw new Error('Jira issue key is required.');
  const issue = await getSingleIssue(cleanKey, ['project']);
  const actualProject = issue.fields.project?.key?.toUpperCase();
  if (actualProject !== expectedProjectKey.trim().toUpperCase()) {
    throw new Error(
      `Jira issue ${cleanKey} belongs to project ${actualProject ?? 'unknown'}, not plan project ${expectedProjectKey}.`,
    );
  }
}

type LoadPlanArgs = Parameters<typeof loadAndEvaluatePlan>[0];

/**
 * Resolves the active Live War-Room T0 session (if running) so every evaluation
 * automatically uses real wall-clock elapsed minutes unless an explicit Dry-Run
 * currentTimeMin override is provided.
 */
async function evaluatePlanWithLiveSession(args: LoadPlanArgs) {
  const liveSession = await getLiveSessionState(args.plan.id);
  const effectiveTimeMin =
    typeof args.currentTimeMin === 'number'
      ? args.currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  const bundle = await loadAndEvaluatePlan({
    ...args,
    currentTimeMin: effectiveTimeMin,
  });

  return {
    ...bundle,
    liveSession,
    evaluatedTimeMin: effectiveTimeMin,
  };
}

resolver.define('ping', async () => ({
  ok: true,
  app: 'PointZero',
  ts: Date.now(),
}));

resolver.define('ensureMigrations', async () => {
  const applied = await applyMigrationsWithRetry(1);
  return { ok: true, applied };
});

resolver.define('createOperation', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);
  if (!actorId || actorId === 'unknown-actor') {
    throw new Error('Unauthorized: a verified user identity is required to create an Operation.');
  }
  const extra = (payload ?? {}) as {
    jiraProjectKey?: string | null;
    linkedJiraKeys?: string[];
    window?: FeasibilityWindow | null;
    resourceCapacities?: ResourceCapacity[];
  };
  const operation = createDraftOperation(payload);
  await ensureMigrationsOnce();
  const created = await createOperationSnapshot(operation, installationAri);
  await upsertCoreOperationMeta({
    operationId: created.id,
    installationAri,
    createdBy: actorId,
    jiraProjectKey: extra.jiraProjectKey ? extra.jiraProjectKey.trim().toUpperCase() : null,
    linkedJiraKeys: Array.isArray(extra.linkedJiraKeys) ? extra.linkedJiraKeys : [],
    window: extra.window ?? null,
    resourceCapacities: Array.isArray(extra.resourceCapacities) ? extra.resourceCapacities : [],
  });
  await appendCoreAssuranceLedgerEvent({
    operationId: created.id,
    installationAri,
    eventType: 'OPERATION_CREATED',
    actorId,
    stateVersion: created.stateVersion,
    payload: { name: created.name, jiraProjectKey: extra.jiraProjectKey ?? null },
  });
  return created;
});

resolver.define('listOperations', async ({ context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const metas = await listCoreOperationMetas(installationAri, 100);
  const allLinkedKeys = metas.flatMap((m) => m.linkedJiraKeys);
  const allHydrated = await hydrateLinkedJiraIssues(allLinkedKeys);
  const byKey = new Map(allHydrated.map((item) => [item.key, item]));

  const bundles = await Promise.all(
    metas.map(async (meta) => {
      const operation = await getOperationById(meta.operationId, installationAri);
      if (!operation) return null;
      const [aggregate, transitionEvents] = await Promise.all([
        getOperationAggregate(meta.operationId, installationAri),
        listOperationTransitionEvents(meta.operationId, installationAri),
      ]);
      const linkedJiraIssues = meta.linkedJiraKeys
        .map((k) => byKey.get(k))
        .filter((x): x is LinkedJiraIssueSummary => Boolean(x));
      return assembleCoreOperationBundle({
        operation,
        aggregate,
        transitionEvents,
        installationAri,
        linkedJiraIssues,
      });
    }),
  );
  return {
    operations: bundles.filter((b): b is NonNullable<typeof b> => Boolean(b)),
  };
});

resolver.define('getOperation', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const { operationId } = payload as { operationId: string };

  const operation = await getOperationById(operationId, installationAri);
  if (!operation) {
    throw new Error('Operation not found.');
  }

  const [aggregate, transitionEvents, meta] = await Promise.all([
    getOperationAggregate(operationId, installationAri),
    listOperationTransitionEvents(operationId, installationAri),
    getCoreOperationMeta(operationId, installationAri),
  ]);
  const linkedJiraIssues = await hydrateLinkedJiraIssues(meta?.linkedJiraKeys ?? []);

  return assembleCoreOperationBundle({
    operation,
    aggregate,
    transitionEvents,
    installationAri,
    linkedJiraIssues,
  });
});

resolver.define('configureOperation', async ({ payload, context }) => {
  await ensureMigrationsOnce();

  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);

  await requireOperationalApprover(actorId, installationAri);

  const input = payload as {
    operationId: string;
    expectedAggregateVersion?: number;
    tasks: OperationalTask[];
    recoveryPaths: RecoveryPath[];
    prerequisiteChecks: RecoveryPrerequisiteCheck[];
    jiraProjectKey?: string | null;
    linkedJiraKeys?: string[];
    window?: FeasibilityWindow | null;
    resourceCapacities?: ResourceCapacity[];
  };

  const operation = await getOperationById(input.operationId, installationAri);
  if (!operation) {
    throw new Error('Operation not found.');
  }

  const existing = await getOperationAggregate(
    input.operationId,
    installationAri,
  );

  let savedAggregate;
  if (!existing) {
    savedAggregate = await createOperationAggregate(
      input.operationId,
      installationAri,
      input.tasks,
      input.recoveryPaths,
      input.prerequisiteChecks,
    );
  } else {
    if (input.expectedAggregateVersion === undefined) {
      throw new Error('expectedAggregateVersion is required when updating configuration.');
    }
    savedAggregate = await updateOperationAggregate(
      input.operationId,
      installationAri,
      input.expectedAggregateVersion,
      input.tasks,
      input.recoveryPaths,
      input.prerequisiteChecks,
    );
  }

  await upsertCoreOperationMeta({
    operationId: input.operationId,
    installationAri,
    lastConfiguredBy: actorId,
    ...(input.jiraProjectKey !== undefined ? { jiraProjectKey: input.jiraProjectKey } : {}),
    ...(input.linkedJiraKeys !== undefined ? { linkedJiraKeys: input.linkedJiraKeys } : {}),
    ...(input.window !== undefined ? { window: input.window } : {}),
    ...(input.resourceCapacities !== undefined
      ? { resourceCapacities: input.resourceCapacities }
      : {}),
  });

  await revokeActiveAuthorizationIfPresent({
    operation,
    installationAri,
    actorId,
    reason: `Operation configuration updated to aggregate v${savedAggregate.aggregateVersion}; re-assessment and re-authorization required.`,
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'CONFIGURATION_SAVED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      aggregateVersion: savedAggregate.aggregateVersion,
      taskCount: savedAggregate.tasks.length,
      recoveryPathCount: savedAggregate.recoveryPaths.length,
    },
  });

  return savedAggregate;
});

resolver.define('configureOperationSafety', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);

  await requireOperationalApprover(actorId, installationAri);

  const input = payload as {
    operationId: string;
    requirements: SafetyRequirement[];
    checks: SafetyCheck[];
    claims: Claim[];
  };

  const operation = await getOperationById(input.operationId, installationAri);
  if (!operation) {
    throw new Error('Operation not found.');
  }

  const savedSafety = await saveOperationSafetyConfig({
    operationId: input.operationId,
    installationAri,
    requirements: input.requirements ?? [],
    checks: input.checks ?? [],
    claims: input.claims ?? [],
    updatedBy: actorId,
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'SAFETY_CONFIGURED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      safetyVersion: savedSafety.safetyVersion,
      requirementCount: savedSafety.requirements.length,
      claimCount: savedSafety.claims.length,
    },
  });

  await upsertCoreOperationMeta({
    operationId: input.operationId,
    installationAri,
    lastConfiguredBy: actorId,
  });

  await revokeActiveAuthorizationIfPresent({
    operation,
    installationAri,
    actorId,
    reason: `Safety requirements or claims updated (safety v${savedSafety.safetyVersion}); re-assessment and re-authorization required.`,
  });

  const aggregate = await getOperationAggregate(input.operationId, installationAri);
  const decisionRecord = await evaluateAndPersistCoreDecision({
    operation,
    aggregate,
    installationAri,
    actorId,
    safetyConfig: savedSafety,
  });

  return { safetyConfig: savedSafety, decisionRecord };
});

resolver.define('recordOperationObservation', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);
  if (!actorId || actorId === 'unknown-actor') {
    throw new Error('Unauthorized: a verified user identity is required to record observations.');
  }

  const input = payload as {
    operationId: string;
    sourceType?: EvidenceSourceType;
    sourceName?: string;
    reference: EvidenceReference;
    subject: string;
    value: ObservationValue;
    observedAt?: string;
    supersedesObservationId?: string | null;
  };

  const operation = await getOperationById(input.operationId, installationAri);
  if (!operation) {
    throw new Error('Operation not found.');
  }

  const [meta, safetyConfig, existingObservations] = await Promise.all([
    getCoreOperationMeta(input.operationId, installationAri),
    getLatestOperationSafetyConfig(input.operationId, installationAri),
    listOperationObservations(input.operationId, installationAri),
  ]);
  if (meta?.jiraProjectKey) {
    await assertProjectPermission(meta.jiraProjectKey, 'EDIT_ISSUES');
  }

  const resolvedTarget = resolveObservationTargetAndSupersede({
    operationId: input.operationId,
    subject: input.subject,
    requestedReference: input.reference ?? null,
    requestedSupersedesId: input.supersedesObservationId ?? null,
    safetyConfig,
    existingObservations,
  });

  const nowIso = new Date().toISOString();
  const observedAt = input.observedAt && Number.isFinite(Date.parse(input.observedAt))
    ? input.observedAt
    : nowIso;
  const recordedAt = Date.parse(nowIso) >= Date.parse(observedAt) ? nowIso : observedAt;

  const source = buildEvidenceSource({
    sourceType: input.sourceType ?? 'HUMAN',
    sourceName: input.sourceName ?? `Field Report (${actorId})`,
    actorId,
  });

  const observationRecord = await appendOperationObservation({
    operationId: input.operationId,
    installationAri,
    source,
    observation: {
      id: `obs-${randomUUID()}`,
      sourceId: source.id,
      operationId: input.operationId,
      reference: resolvedTarget.reference,
      subject: input.subject,
      value: input.value,
      observedAt,
      recordedAt,
      supersedesObservationId: resolvedTarget.supersedesObservationId,
    },
    recordedBy: actorId,
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'OBSERVATION_RECORDED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      observationId: observationRecord.id,
      subject: input.subject,
      valueType: input.value.type,
      supersedesObservationId: resolvedTarget.supersedesObservationId,
    },
  });

  const aggregate = await getOperationAggregate(input.operationId, installationAri);
  const decisionRecord = await evaluateAndPersistCoreDecision({
    operation,
    aggregate,
    installationAri,
    actorId,
  });

  if (decisionRecord.decision.outcome !== 'PERMIT') {
    await revokeActiveAuthorizationIfPresent({
      operation,
      installationAri,
      actorId,
      reason: `Observation "${input.subject}" changed operational decision to ${decisionRecord.decision.outcome}.`,
    });
  }

  return { observationRecord, decisionRecord };
});

resolver.define('evaluateCoreOperation', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);
  if (!actorId || actorId === 'unknown-actor') {
    throw new Error('Unauthorized: a verified user identity is required.');
  }

  const { operationId } = payload as { operationId: string };
  const operation = await getOperationById(operationId, installationAri);
  if (!operation) {
    throw new Error('Operation not found.');
  }
  const aggregate = await getOperationAggregate(operationId, installationAri);
  return evaluateAndPersistCoreDecision({
    operation,
    aggregate,
    installationAri,
    actorId,
  });
});

resolver.define('authorizeCoreOperation', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);

  await requireOperationalApprover(actorId, installationAri);

  const input = payload as {
    operationId: string;
    explanation: string;
  };
  if (!input?.explanation || !input.explanation.trim()) {
    throw new Error('An authorization explanation is required.');
  }

  const [operation, aggregate, approvers] = await Promise.all([
    getOperationById(input.operationId, installationAri),
    getOperationAggregate(input.operationId, installationAri),
    listOperationalApprovers(installationAri),
  ]);

  if (!operation) {
    throw new Error('Operation not found.');
  }

  return authorizeCoreOperationWithSoD({
    operation,
    aggregate,
    installationAri,
    actorId,
    explanation: input.explanation,
    approvers,
  });
});

resolver.define('revokeCoreOperationAuthorization', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);

  await requireOperationalApprover(actorId, installationAri);

  const input = payload as {
    operationId: string;
    authorizationId: string;
    reason: string;
  };

  const operation = await getOperationById(input.operationId, installationAri);
  if (!operation) {
    throw new Error('Operation not found.');
  }

  const revocation: AuthorizationRevocation = {
    id: `rev-${randomUUID()}`,
    authorizationId: input.authorizationId,
    operationId: operation.id,
    actorId,
    reason: input.reason,
    revokedAt: new Date().toISOString(),
    operationStateVersion: operation.stateVersion,
  };

  const updated = await appendAuthorizationRevocation({
    operationId: operation.id,
    installationAri,
    revocation,
  });
  if (!updated) {
    throw new Error('Target authorization record not found.');
  }
  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'AUTHORIZATION_REVOKED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      authorizationId: input.authorizationId,
      revocationId: revocation.id,
      reason: input.reason,
    },
  });
  return updated;
});

resolver.define('updateCoreTaskStatus', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);
  if (!actorId || actorId === 'unknown-actor') {
    throw new Error('Unauthorized: a verified user identity is required.');
  }

  const input = payload as {
    operationId: string;
    taskId: string;
    targetLifecycle: TaskLifecycle;
    expectedAggregateVersion: number;
    overrideReason?: string;
  };

  const [operation, aggregate, meta] = await Promise.all([
    getOperationById(input.operationId, installationAri),
    getOperationAggregate(input.operationId, installationAri),
    getCoreOperationMeta(input.operationId, installationAri),
  ]);

  if (!operation) throw new Error('Operation not found.');
  if (!aggregate) throw new Error('Operation aggregate is not configured.');

  const isApprover = await isOperationalApprover(installationAri, actorId);
  if (!isApprover) {
    if (meta?.jiraProjectKey) {
      await assertProjectPermission(meta.jiraProjectKey, 'EDIT_ISSUES');
    } else {
      throw new Error('Unauthorized: Operational Approver or project EDIT_ISSUES permission required.');
    }
  }

  if (!['READY', 'IN_PROGRESS', 'RECOVERING', 'PAUSED'].includes(operation.lifecycle)) {
    throw new Error(`Cannot update task execution while operation is in ${operation.lifecycle}.`);
  }

  const targetTask = aggregate.tasks.find((t) => t.id === input.taskId);
  if (!targetTask) throw new Error(`Task "${input.taskId}" not found.`);

  if (
    operation.lifecycle !== 'RECOVERING' &&
    (input.targetLifecycle === 'IN_PROGRESS' || input.targetLifecycle === 'COMPLETED')
  ) {
    const [decisions, authorizations] = await Promise.all([
      listOperationDecisionRecords(operation.id, installationAri),
      listOperationAuthorizationRecords(operation.id, installationAri),
    ]);
    const latestDecision = decisions[0] ?? null;
    if (latestDecision && latestDecision.decision.outcome !== 'PERMIT') {
      throw new Error(
        `Execution paused: operational decision is ${latestDecision.decision.outcome}; forward task progression requires PERMIT or activation of a recovery path.`,
      );
    }
    const latestAuth = authorizations[0] ?? null;
    if (
      latestAuth &&
      latestAuth.revocations.some((r) => r.authorizationId === latestAuth.authorization.id)
    ) {
      throw new Error(
        'Execution paused: operational authorization has been REVOKED; re-verify safety and re-authorize before progressing tasks.',
      );
    }
  }

  if (input.targetLifecycle === 'IN_PROGRESS') {
    const incompletePreds = targetTask.dependencies
      .map((d) => d.predecessorTaskId)
      .filter((pid) => {
        const pred = aggregate.tasks.find((t) => t.id === pid);
        return pred && pred.lifecycle !== 'COMPLETED' && pred.lifecycle !== 'SKIPPED';
      });
    if (incompletePreds.length > 0 && !input.overrideReason?.trim()) {
      throw new Error(
        `Predecessor task(s) ${incompletePreds.join(', ')} are incomplete. Provide an override reason to proceed.`,
      );
    }
  }

  const updatedTasks = aggregate.tasks.map((t) =>
    t.id === input.taskId ? { ...t, lifecycle: input.targetLifecycle } : t,
  );

  const savedAggregate = await updateOperationAggregate(
    input.operationId,
    installationAri,
    input.expectedAggregateVersion,
    updatedTasks,
    aggregate.recoveryPaths,
    aggregate.prerequisiteChecks,
  );

  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'TASK_LIFECYCLE_UPDATED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      taskId: input.taskId,
      fromLifecycle: targetTask.lifecycle,
      toLifecycle: input.targetLifecycle,
      aggregateVersion: savedAggregate.aggregateVersion,
    },
  });

  // Re-evaluate if a task failed or became blocked; revoke authorization if assessment is no longer PERMIT
  if (input.targetLifecycle === 'FAILED' || input.targetLifecycle === 'BLOCKED') {
    const decisionRec = await evaluateAndPersistCoreDecision({
      operation,
      aggregate: savedAggregate,
      installationAri,
      actorId,
    });
    if (decisionRec.decision.outcome !== 'PERMIT') {
      await revokeActiveAuthorizationIfPresent({
        operation,
        installationAri,
        actorId,
        reason: `Task "${targetTask.name}" transitioned to ${input.targetLifecycle}.`,
      });
    }
  }

  return savedAggregate;
});

resolver.define('transitionOperation', async ({ payload, context }) => {
  await ensureMigrationsOnce();

  const installationAri = getInstallationAri(context);

  const input = payload as {
    operationId: string;
    targetLifecycle: OperationLifecycle;
    expectedStateVersion: number;
    reason: string;
  };

  const operation = await getOperationById(
    input.operationId,
    installationAri,
  );

  if (!operation) {
    throw new Error('Operation not found.');
  }

  const actorId = getActorId(context);

  await requireOperationalApprover(actorId, installationAri);

  // Enforce deterministic assurance & authorization gates on forward progression
  let preTransitionAssessmentCurrent = false;
  let preAggregate = null;
  let preSafetyConfig = null;

  if (
    input.targetLifecycle === 'PLANNED' ||
    input.targetLifecycle === 'READY' ||
    input.targetLifecycle === 'IN_PROGRESS' ||
    input.targetLifecycle === 'COMPLETED'
  ) {
    const [aggregate, safetyConfig, decisions, authorizations, chain] = await Promise.all([
      getOperationAggregate(operation.id, installationAri),
      getLatestOperationSafetyConfig(operation.id, installationAri),
      listOperationDecisionRecords(operation.id, installationAri),
      listOperationAuthorizationRecords(operation.id, installationAri),
      verifyCoreOperationChain(operation.id, installationAri).catch(() => undefined),
    ]);
    preAggregate = aggregate;
    preSafetyConfig = safetyConfig;

    const aggregateVersion = aggregate?.aggregateVersion ?? -1;
    const safetyVersion = safetyConfig?.safetyVersion ?? 0;
    const latestDec = decisions[0];
    preTransitionAssessmentCurrent = Boolean(
      latestDec &&
        isStateVersionCurrentForExecution({
          operation,
          recordedStateVersion: latestDec.stateVersion,
          ledgerEvents: chain?.events,
        }) &&
        isAggregateVersionCurrentForExecution({
          recordedAggregateVersion: latestDec.aggregateVersion,
          currentAggregateVersion: aggregateVersion,
          ledgerEvents: chain?.events,
        }) &&
        latestDec.safetyVersion === safetyVersion,
    );

    if (input.targetLifecycle === 'READY' && operation.lifecycle === 'PLANNED') {
      if (!aggregate || aggregate.tasks.length === 0) {
        throw new Error('Cannot transition to READY without at least one configured operational task.');
      }
      if (!preTransitionAssessmentCurrent || !latestDec) {
        throw new Error('Cannot transition to READY: a current backend assessment is required.');
      }
      if (latestDec.decision.outcome !== 'PERMIT') {
        throw new Error(
          `Cannot transition to READY: operational decision is ${latestDec.decision.outcome}. Resolve blockers or missing evidence first.`,
        );
      }
    }

    if (input.targetLifecycle === 'IN_PROGRESS') {
      if (!preTransitionAssessmentCurrent || !latestDec || latestDec.decision.outcome !== 'PERMIT') {
        throw new Error(
          'Cannot transition to IN_PROGRESS without a current PERMIT decision for this operation version.',
        );
      }

      const authStatus = computeAuthorizationStatusForBundle({
        operation,
        aggregateVersion,
        safetyVersion,
        authRecord: authorizations[0] ?? null,
        ledgerEvents: chain?.events,
      });

      if (authStatus !== 'ACTIVE') {
        throw new Error(
          `Cannot transition to IN_PROGRESS: authorization status is ${authStatus}. An independent Operational Approver must authorize v${operation.stateVersion}.`,
        );
      }
    }

    if (input.targetLifecycle === 'COMPLETED' && aggregate && aggregate.tasks.length > 0) {
      const unfinished = aggregate.tasks.filter(
        (t) => t.lifecycle !== 'COMPLETED' && t.lifecycle !== 'SKIPPED',
      );
      if (unfinished.length > 0) {
        throw new Error(
          `Cannot complete operation while ${unfinished.length} task(s) remain unfinished (${unfinished.map((t) => t.name).join(', ')}).`,
        );
      }
    }
  }

  const result = evaluateOperationTransitionEvent({
    eventId: randomUUID(),
    actorId,
    reason: input.reason,
    transitionedAt: new Date().toISOString(),
    operation,
    targetLifecycle: input.targetLifecycle,
    expectedStateVersion: input.expectedStateVersion,
  });

  const transitioned = await appendOperationTransition(
    result,
    input.expectedStateVersion,
    installationAri,
  );

  await appendCoreAssuranceLedgerEvent({
    operationId: transitioned.id,
    installationAri,
    eventType: 'LIFECYCLE_TRANSITIONED',
    actorId,
    stateVersion: transitioned.stateVersion,
    payload: {
      from: operation.lifecycle,
      to: transitioned.lifecycle,
      reason: input.reason,
    },
  });

  // Preserve verified assessment currency across pre-execution staging transitions
  // (DRAFT -> PLANNED and PLANNED -> READY) when configuration & safety rules did not change.
  const isPreExecutionStaging =
    (operation.lifecycle === 'DRAFT' && transitioned.lifecycle === 'PLANNED') ||
    (operation.lifecycle === 'PLANNED' && transitioned.lifecycle === 'READY');

  if (isPreExecutionStaging && preTransitionAssessmentCurrent) {
    await evaluateAndPersistCoreDecision({
      operation: transitioned,
      aggregate: preAggregate,
      installationAri,
      actorId,
      safetyConfig: preSafetyConfig,
    });
  }

  return transitioned;
});

resolver.define('executeCoreRecoveryPath', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);
  await requireOperationalApprover(actorId, installationAri);

  const input = payload as {
    operationId: string;
    recoveryPathId: string;
    expectedStateVersion: number;
    reason: string;
  };

  if (!input.reason?.trim()) {
    throw new Error('Recovery activation reason is required.');
  }

  const [operation, aggregate, safetyConfig, obsRecords] = await Promise.all([
    getOperationById(input.operationId, installationAri),
    getOperationAggregate(input.operationId, installationAri),
    getLatestOperationSafetyConfig(input.operationId, installationAri),
    listOperationObservations(input.operationId, installationAri),
  ]);
  if (!operation) {
    throw new Error('Operation not found.');
  }

  if (!aggregate) {
    throw new Error('Operation has no configured tasks or recovery paths.');
  }

  const path = aggregate.recoveryPaths.find((rp) => rp.id === input.recoveryPathId);
  if (!path) {
    throw new Error(`Recovery path "${input.recoveryPathId}" was not found.`);
  }

  // Evaluate recovery path dynamically against latest observations & claim assessments
  const evalNow = new Date().toISOString();
  const evalId = `rec-check-${randomUUID()}`;
  const claims = safetyConfig?.claims ?? [];
  const observations = obsRecords.map((o) => o.observation);
  const claimAssessments = claims.map((claim) =>
    evaluateClaim(claim, observations, {
      assessmentId: `${evalId}:CLAIM:${claim.id}`,
      evaluatedAt: evalNow,
      maxAgeMs: DEFAULT_MAX_EVIDENCE_AGE_MS,
      operationStateVersion: operation.stateVersion,
      reasoningVersion: CORE_REASONING_VERSION,
    }),
  );
  const toRuntimeClaimId = (id: string) =>
    id.includes(':CLAIM:') ? id : `${evalId}:CLAIM:${id}`;
  const pathPrereqChecks = aggregate.prerequisiteChecks
    .filter((chk) => chk.recoveryPathId === path.id)
    .map((chk) => ({
      ...chk,
      requiredClaimAssessmentIds: chk.requiredClaimAssessmentIds.map(toRuntimeClaimId),
    }));

  const pathAssessment = evaluateRecoverability({
    assessmentId: evalId,
    evaluatedAt: evalNow,
    reasoningVersion: CORE_REASONING_VERSION,
    operation,
    tasks: aggregate.tasks,
    recoveryPaths: [path],
    prerequisiteChecks: pathPrereqChecks,
    claimAssessments,
  });

  if (pathAssessment.status === 'VIOLATED' || pathAssessment.status === 'UNKNOWN') {
    const blockingMsgs = pathAssessment.findings
      .filter((f) => f.status === 'VIOLATED' || f.status === 'UNKNOWN')
      .map((f) => f.message)
      .join('; ');
    throw new Error(
      `Cannot activate recovery path "${path.name}": recovery path status is ${pathAssessment.status} (${blockingMsgs || 'unverified prerequisites'}).`,
    );
  }

  const result = evaluateOperationTransitionEvent({
    eventId: randomUUID(),
    actorId,
    reason: `[Recovery: ${path.name}] ${input.reason.trim()}`,
    transitionedAt: new Date().toISOString(),
    operation,
    targetLifecycle: 'RECOVERING',
    expectedStateVersion: input.expectedStateVersion,
  });

  // Revoke any active authorization on pre-transition operation state BEFORE incrementing stateVersion
  await revokeActiveAuthorizationIfPresent({
    operation,
    installationAri,
    actorId,
    reason: `Recovery path "${path.name}" activated: ${input.reason.trim()}`,
  });

  const transitioned = await appendOperationTransition(
    result,
    input.expectedStateVersion,
    installationAri,
  );

  await appendCoreAssuranceLedgerEvent({
    operationId: transitioned.id,
    installationAri,
    eventType: 'LIFECYCLE_TRANSITIONED',
    actorId,
    stateVersion: transitioned.stateVersion,
    payload: {
      from: operation.lifecycle,
      to: transitioned.lifecycle,
      reason: `[Recovery: ${path.name}] ${input.reason.trim()}`,
    },
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: transitioned.id,
    installationAri,
    eventType: 'RECOVERY_PATH_ACTIVATED',
    actorId,
    stateVersion: transitioned.stateVersion,
    payload: {
      recoveryPathId: path.id,
      recoveryPathName: path.name,
      reason: input.reason.trim(),
    },
  });

  return transitioned;
});

resolver.define('seedFlagshipFirmwareScenario', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);
  if (!actorId || actorId === 'unknown-actor') {
    throw new Error('Unauthorized: verified Atlassian identity required.');
  }
  const [approverAllowed, adminAllowed] = await Promise.all([
    isOperationalApprover(installationAri, actorId),
    hasGlobalAdminPermission().catch(() => false),
  ]);
  if (!approverAllowed && !adminAllowed) {
    throw new Error(
      'Forbidden: an Operational Approver or Jira Administrator is required to seed the Flagship scenario.',
    );
  }

  const projectKey = (payload as { projectKey?: string } | undefined)?.projectKey
    ?.trim()
    .toUpperCase() || null;

  const opInput = {
    name: 'Industrial Controller Firmware v4.2 Rollout',
    description:
      'Coordinated three-stage production firmware v4.2 deployment across Controller Groups 1, 2, and 3 with hardware compatibility verification and rollback protection.',
    outcome: {
      description:
        'All three controller groups running validated firmware v4.2 with telemetry nominal and safety boundaries intact.',
      successCriteria: [
        'Controller Group 1 deployed and telemetry verified',
        'Controller Group 2 hardware revision compatibility verified prior to cutover',
        'Controller Group 3 production verification completed within 180m window',
      ],
    },
    scope: {
      included: [
        'Controller Group 1 (Line A)',
        'Controller Group 2 (Line B)',
        'Controller Group 3 (Line C)',
        'Firmware Engineering & Controls Hardware Engineering',
      ],
      excluded: ['Legacy PLC Line D (separate maintenance cycle)'],
    },
  };

  const draft = createDraftOperation(opInput);
  const operation = await createOperationSnapshot(draft, installationAri);
  const startIso = new Date().toISOString();
  const endIso = new Date(Date.now() + 3 * 60 * 60 * 1000).toISOString();

  // Optionally create 3 linked Jira issues in the selected project for live Jira <-> PointZero sync
  const linkedJiraKeys: string[] = [];
  let jiraSyncWarning: string | undefined;
  if (projectKey) {
    try {
      await assertProjectPermission(projectKey, 'EDIT_ISSUES');
      const [issueTypeId, blocksLinkType] = await Promise.all([
        getStandardIssueTypeId(projectKey),
        getBlocksLinkTypeName(),
      ]);
      const opTag = `pz-op-${operation.id.slice(0, 8)}`;
      const createdIssues = await createIssuesBulk([
        {
          fields: {
            project: { key: projectKey },
            issuetype: { id: issueTypeId },
            summary: '[Stage 1] Deploy Firmware v4.2 to Controller Group 1 & Validate',
            labels: [opTag, 'pz-firmware-v42'],
          },
        },
        {
          fields: {
            project: { key: projectKey },
            issuetype: { id: issueTypeId },
            summary: '[Stage 2] Expand Firmware v4.2 to Controller Group 2 (Verify HW Matrix)',
            labels: [opTag, 'pz-firmware-v42'],
          },
        },
        {
          fields: {
            project: { key: projectKey },
            issuetype: { id: issueTypeId },
            summary: '[Stage 3] Complete Firmware v4.2 Rollout to Controller Group 3 & Verify',
            labels: [opTag, 'pz-firmware-v42'],
          },
        },
      ]);
      createdIssues.forEach((ci) => linkedJiraKeys.push(ci.key));
      if (createdIssues.length === 3) {
        await createBlocksLink(createdIssues[0].key, createdIssues[1].key, blocksLinkType);
        await createBlocksLink(createdIssues[1].key, createdIssues[2].key, blocksLinkType);
      }
    } catch (err) {
      jiraSyncWarning =
        err instanceof Error
          ? `Seeded Firmware v4.2 operation cleanly, but Jira issue linking was skipped: ${err.message}`
          : 'Seeded Firmware v4.2 operation cleanly, but Jira issue creation was skipped.';
    }
  }

  // Seed authoring provenance to the Firmware & Controls team so an independent approver
  // can review and authorize in single-account Jira evaluation sandboxes; any subsequent
  // user edits stamp actorId and enforce Strict SoD dynamically.
  await upsertCoreOperationMeta({
    operationId: operation.id,
    installationAri,
    createdBy: 'firmware-ops-lead',
    lastConfiguredBy: 'controls-hw-eng',
    jiraProjectKey: projectKey,
    linkedJiraKeys,
    window: { earliestStartAt: startIso, latestFinishAt: endIso },
    resourceCapacities: [
      { resourceId: 'firmware-engineering', availableUnits: 1 },
      { resourceId: 'controls-hardware-eng', availableUnits: 1 },
    ],
  });

  const t1Id = 'stage-1-group-1';
  const t2Id = 'stage-2-group-2';
  const t3Id = 'stage-3-group-3';
  const recId = 'rec-fw-v41-rollback';
  const prereqId = 'prereq-fw-v41-image';

  const tasks: OperationalTask[] = [
    {
      id: t1Id,
      operationId: operation.id,
      name: 'Stage 1: Deploy v4.2 to Controller Group 1 & Validate',
      description: 'Flash firmware v4.2 on Controller Group 1 and verify telemetry heartbeat.',
      lifecycle: 'NOT_STARTED',
      dependencies: [],
      requiredResources: [
        { resourceId: 'firmware-engineering', requiredUnits: 1 },
        { resourceId: 'controls-hardware-eng', requiredUnits: 1 },
      ],
      duration: { minimumMinutes: 25, expectedMinutes: 35, maximumMinutes: 45 },
      reversibility: 'REVERSIBLE',
    },
    {
      id: t2Id,
      operationId: operation.id,
      name: 'Stage 2: Expand Deployment to Controller Group 2',
      description: 'Verify hardware revision matrix and deploy v4.2 to Controller Group 2.',
      lifecycle: 'NOT_STARTED',
      dependencies: [{ predecessorTaskId: t1Id, relationship: 'FINISH_TO_START' }],
      requiredResources: [
        { resourceId: 'firmware-engineering', requiredUnits: 1 },
        { resourceId: 'controls-hardware-eng', requiredUnits: 1 },
      ],
      duration: { minimumMinutes: 30, expectedMinutes: 40, maximumMinutes: 55 },
      reversibility: 'COMPENSATABLE',
    },
    {
      id: t3Id,
      operationId: operation.id,
      name: 'Stage 3: Complete Rollout to Controller Group 3 & Verify Production',
      description: 'Commit production firmware v4.2 to Controller Group 3 and run end-to-end checks.',
      lifecycle: 'NOT_STARTED',
      dependencies: [{ predecessorTaskId: t2Id, relationship: 'FINISH_TO_START' }],
      requiredResources: [{ resourceId: 'firmware-engineering', requiredUnits: 1 }],
      duration: { minimumMinutes: 30, expectedMinutes: 45, maximumMinutes: 60 },
      reversibility: 'IRREVERSIBLE',
    },
  ];

  const recoveryPaths: RecoveryPath[] = [
    {
      id: recId,
      operationId: operation.id,
      name: 'Rollback Controller Groups to Signed Firmware v4.1',
      trigger: {
        id: 'trig-hw-or-abort',
        type: 'CONSTRAINT_VIOLATION',
        description:
          'Triggered on unvalidated hardware revision, validation failure, or manual operator abort before Stage 3 PNR.',
        sourceTaskIds: [t1Id, t2Id],
      },
      prerequisites: [
        {
          id: prereqId,
          description: 'Signed firmware v4.1 fallback image staged on local controller gateway',
          required: true,
        },
      ],
      recoveryTaskIds: [],
      outcome: {
        description: 'Controller Groups 1 and 2 restored to validated v4.1 baseline.',
        acceptableStateCriteria: [
          'Controller firmware checksum matches v4.1 manifest',
          'Production safety interlocks verified',
        ],
      },
      durationEstimate: { minimumMinutes: 10, expectedMinutes: 20, maximumMinutes: 30 },
      maximumDurationMinutes: 45,
    },
  ];

  const prereqClaimId = 'claim-fw-v41-staged';
  const hwClaimId = 'claim-hw-rev-validated';
  const nowIso = new Date().toISOString();

  const prerequisiteChecks: RecoveryPrerequisiteCheck[] = [
    {
      id: 'chk-prereq-fw-v41',
      recoveryPathId: recId,
      prerequisiteId: prereqId,
      status: 'SATISFIED',
      explanation: 'Signed v4.1 image verified on local gateway cache.',
      evidenceObservationIds: [],
      requiredClaimAssessmentIds: [prereqClaimId],
    },
  ];

  const aggregate = await createOperationAggregate(
    operation.id,
    installationAri,
    tasks,
    recoveryPaths,
    prerequisiteChecks,
  );

  const safetyConfig = await saveOperationSafetyConfig({
    operationId: operation.id,
    installationAri,
    requirements: [
      {
        id: 'req-hw-compat',
        operationId: operation.id,
        name: 'Controller Hardware Revision Compatibility',
        description:
          'All target controller hardware revisions must be covered by validated v4.2 compatibility evidence.',
        category: 'PREFLIGHT',
      },
    ],
    checks: [
      {
        id: 'chk-hw-compat',
        requirementId: 'req-hw-compat',
        status: 'SATISFIED',
        explanation: 'Evaluated from hardware compatibility observations.',
        evidenceObservationIds: [],
        requiredClaimAssessmentIds: [hwClaimId],
      },
    ],
    claims: [
      {
        id: hwClaimId,
        operationId: operation.id,
        statement: 'Target controller hardware revisions are covered by validated v4.2 compatibility matrix.',
        reference: { entityType: 'TASK', entityId: t2Id },
        subject: 'controller_hw_revision_validated',
        expectedValue: { type: 'BOOLEAN', value: true },
        createdAt: nowIso,
      },
      {
        id: prereqClaimId,
        operationId: operation.id,
        statement: 'Signed firmware v4.1 fallback image is staged and checksum-verified.',
        reference: { entityType: 'RECOVERY_PATH', entityId: recId },
        subject: 'fallback_image_staged',
        expectedValue: { type: 'BOOLEAN', value: true },
        createdAt: nowIso,
      },
    ],
    updatedBy: 'controls-hw-eng',
  });

  const hwSource = buildEvidenceSource({
    sourceType: 'CI_CD',
    sourceName: 'Firmware Lab Qualification Matrix',
    actorId: 'controls-hw-eng',
  });
  await appendOperationObservation({
    operationId: operation.id,
    installationAri,
    source: hwSource,
    observation: {
      id: `obs-${randomUUID()}`,
      sourceId: hwSource.id,
      operationId: operation.id,
      reference: { entityType: 'TASK', entityId: t2Id },
      subject: 'controller_hw_revision_validated',
      value: { type: 'BOOLEAN', value: true },
      observedAt: nowIso,
      recordedAt: nowIso,
      supersedesObservationId: null,
    },
    recordedBy: actorId,
  });

  const fbSource = buildEvidenceSource({
    sourceType: 'CI_CD',
    sourceName: 'Gateway Fallback Cache Check',
    actorId,
  });
  await appendOperationObservation({
    operationId: operation.id,
    installationAri,
    source: fbSource,
    observation: {
      id: `obs-${randomUUID()}`,
      sourceId: fbSource.id,
      operationId: operation.id,
      reference: { entityType: 'RECOVERY_PATH', entityId: recId },
      subject: 'fallback_image_staged',
      value: { type: 'BOOLEAN', value: true },
      observedAt: nowIso,
      recordedAt: nowIso,
      supersedesObservationId: null,
    },
    recordedBy: actorId,
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'FLAGSHIP_SCENARIO_SEEDED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      name: operation.name,
      linkedJiraKeys,
      aggregateVersion: aggregate.aggregateVersion,
      safetyVersion: safetyConfig.safetyVersion,
      fixtureProvenance: 'FLAGSHIP_DEMO_FIXTURE',
      seededByActor: actorId,
      fixtureAuthoringRoles: ['firmware-ops-lead', 'controls-hw-eng'],
    },
  });

  // Transition cleanly DRAFT (v0) -> PLANNED (v1) -> READY (v2) with auditable events
  // and bind the deterministic PERMIT decision to READY v2 so an independent approver can sign off immediately.
  const plannedTransition = evaluateOperationTransitionEvent({
    eventId: randomUUID(),
    actorId,
    reason: 'Initial Firmware v4.2 configuration and safety boundaries completed.',
    transitionedAt: new Date().toISOString(),
    operation,
    targetLifecycle: 'PLANNED',
    expectedStateVersion: operation.stateVersion,
  });
  const plannedOp = await appendOperationTransition(
    plannedTransition,
    operation.stateVersion,
    installationAri,
  );
  await appendCoreAssuranceLedgerEvent({
    operationId: plannedOp.id,
    installationAri,
    eventType: 'LIFECYCLE_TRANSITIONED',
    actorId,
    stateVersion: plannedOp.stateVersion,
    payload: {
      from: operation.lifecycle,
      to: plannedOp.lifecycle,
      reason: 'Initial Firmware v4.2 configuration and safety boundaries completed.',
    },
  });

  const readyTransition = evaluateOperationTransitionEvent({
    eventId: randomUUID(),
    actorId,
    reason: 'Baseline evidence and recovery fallback verified; ready for Approver sign-off.',
    transitionedAt: new Date().toISOString(),
    operation: plannedOp,
    targetLifecycle: 'READY',
    expectedStateVersion: plannedOp.stateVersion,
  });
  const readyOp = await appendOperationTransition(
    readyTransition,
    plannedOp.stateVersion,
    installationAri,
  );
  await appendCoreAssuranceLedgerEvent({
    operationId: readyOp.id,
    installationAri,
    eventType: 'LIFECYCLE_TRANSITIONED',
    actorId,
    stateVersion: readyOp.stateVersion,
    payload: {
      from: plannedOp.lifecycle,
      to: readyOp.lifecycle,
      reason: 'Baseline evidence and recovery fallback verified; ready for Approver sign-off.',
    },
  });

  const decisionRecord = await evaluateAndPersistCoreDecision({
    operation: readyOp,
    aggregate,
    installationAri,
    actorId,
    safetyConfig,
  });

  return {
    operation: readyOp,
    aggregate,
    safetyConfig,
    decisionRecord,
    linkedJiraKeys,
    ...(jiraSyncWarning ? { jiraSyncWarning } : {}),
  };
});

resolver.define('exportCoreOperationMarkdown', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const installationAri = getInstallationAri(context);
  const { operationId } = payload as { operationId: string };

  const operation = await getOperationById(operationId, installationAri);
  if (!operation) throw new Error('Operation not found.');

  const [aggregate, transitionEvents] = await Promise.all([
    getOperationAggregate(operationId, installationAri),
    listOperationTransitionEvents(operationId, installationAri),
  ]);

  const [bundle, verification] = await Promise.all([
    assembleCoreOperationBundle({
      operation,
      aggregate,
      transitionEvents,
      installationAri,
    }),
    verifyCoreOperationChain(operation.id, installationAri),
  ]);

  const dimRows = (bundle.latestAssessment?.dimensions ?? [])
    .map(
      (d) =>
        `| ${d.dimension} | \`${d.status}\` | ${d.explanation} |`,
    )
    .join('\n');

  const obsRows = bundle.observations
    .map((o) => {
      const v =
        o.observation.value.type === 'UNKNOWN'
          ? `UNKNOWN: ${o.observation.value.reason}`
          : o.observation.value.type === 'BOOLEAN'
            ? String(o.observation.value.value)
            : o.observation.value.type === 'NUMBER'
              ? `${o.observation.value.value}${o.observation.value.unit ?? ''}`
              : o.observation.value.value;
      return `- **${o.observation.subject}** (${o.source.name} / \`${o.source.type}\`) → \`${v}\``;
    })
    .join('\n');

  const markdown = [
    `# PointZero Operational Assurance Evidence Report`,
    `**Operation:** ${operation.name} (\`${operation.id}\`)`,
    `**Lifecycle / State Version:** \`${operation.lifecycle}\` (v${operation.stateVersion})`,
    `**Latest Decision:** \`${bundle.latestDecision?.outcome ?? 'UNASSESSED'}\` — ${bundle.latestDecision?.explanation ?? 'Not evaluated'}`,
    `**Authorization Validity:** \`${bundle.authorizationStatus}\`${bundle.latestAuthorization ? ` (Signed by ${bundle.latestAuthorization.actorId})` : ''}`,
    `**Cryptographic Verification:** ${verification.valid ? 'VERIFIED' : 'INTEGRITY ALERT'} (${verification.verifiedCount}/${verification.totalEvents} events intact)`,
    `**Tamper-Evident Chain Head (SHA-256):** \`${verification.chainHead}\``,
    ``,
    `## Independent Assessment Dimensions`,
    `| Dimension | Status | Reasoning |`,
    `| :--- | :--- | :--- |`,
    dimRows || `| — | \`UNKNOWN\` | Not evaluated yet |`,
    ``,
    `## Recorded Operational Evidence & Signals (${bundle.observations.length})`,
    obsRows || `- No observations recorded.`,
    ``,
    `## Tamper-Evident Assurance Ledger (${verification.totalEvents} Events)`,
    ...verification.events.map(
      (e) =>
        `- **v${e.operationStateVersion}** \`${e.eventType}\` by \`${e.actorId}\` — hash \`${e.entryHash.slice(0, 12)}\` [${e.valid ? 'OK' : 'BROKEN'}]`,
    ),
  ].join('\n');

  return {
    markdown,
    latestHash: verification.chainHead,
    eventCount: verification.totalEvents,
    verification,
  };
});

resolver.define('getAuthorityStatus', async ({ context }) => {
  await ensureMigrationsOnce();
  const actorId = getActorId(context);
  const installationAri = getInstallationAri(context);

  const [approvers, isAdmin] = await Promise.all([
    listOperationalApprovers(installationAri),
    hasGlobalAdminPermission(),
  ]);

  const isApprover = approvers.some((a) => a.accountId === actorId);
  return {
    currentActorAccountId: actorId,
    isApprover,
    approverCount: approvers.length,
    isGlobalAdmin: isAdmin,
  };
});

resolver.define('grantOperationalApprover', async ({ payload, context }) => {
  await ensureMigrationsOnce();
  const actorId = getActorId(context);
  const installationAri = getInstallationAri(context);

  const activeApprovers = await listOperationalApprovers(installationAri);
  if (activeApprovers.length === 0) {
    await assertGlobalAdminPermission();
  } else {
    await requireOperationalApprover(actorId, installationAri);
  }

  const input = payload as {
    operationId: string;
    accountId: string;
    reason: string;
  };

  if (
    typeof input?.operationId !== 'string' ||
    typeof input?.accountId !== 'string' ||
    typeof input?.reason !== 'string'
  ) {
    throw new Error('A valid operation ID, account ID, and reason are required.');
  }

  const operation = await submitAuthorityOperation(
    input.operationId,
    installationAri,
    'GRANT',
    input.accountId,
    actorId,
    input.reason,
  );

  if (operation.status === 'QUEUED') {
    await enqueueAuthorityOperation(operation.operationId, installationAri);
  }

  return {
    success: true,
    status: operation.status,
    operationId: operation.operationId,
  };
});

resolver.define('listOperationalApprovers', async ({ context }) => {
  await ensureMigrationsOnce();

  const actorId = getActorId(context);
  const installationAri = getInstallationAri(context);

  await requireOperationalApprover(actorId, installationAri);

  const [approvers, auditEvents] = await Promise.all([
    listOperationalApprovers(installationAri),
    listApproverAuditEvents(installationAri, 100),
  ]);

  return {
    currentActorAccountId: actorId,
    approvers: approvers.map((approver) => ({
      accountId: approver.accountId,
      grantedBy: approver.grantedBy,
      grantedAtMs: approver.grantedAtMs,
    })),
    auditEvents,
  };
});

resolver.define('revokeOperationalApprover', async ({ payload, context }) => {
  await ensureMigrationsOnce();

  const actorId = getActorId(context);
  const installationAri = getInstallationAri(context);

  await requireOperationalApprover(actorId, installationAri);

  const input = payload as {
    operationId: string;
    accountId: string;
    reason: string;
  };

  if (
    typeof input?.operationId !== 'string' ||
    typeof input?.accountId !== 'string' ||
    typeof input?.reason !== 'string'
  ) {
    throw new Error('A valid operation ID, account ID, and reason are required.');
  }

  const operation = await submitAuthorityOperation(
    input.operationId,
    installationAri,
    'REVOCATION',
    input.accountId,
    actorId,
    input.reason,
  );

  if (operation.status === 'QUEUED') {
    await enqueueAuthorityOperation(
      operation.operationId,
      installationAri,
    );
  }

  return {
    success: true,
    status: operation.status,
    operationId: operation.operationId,
  };
});

resolver.define('migrateLegacyOperationalApprover', async ({ context }) => {
  await ensureMigrationsOnce();

  const actorId = getActorId(context);
  const installationAri = getInstallationAri(context);

  if (
    actorId === 'unknown-actor' ||
    !installationAri.startsWith('ari:')
  ) {
    throw new Error('A verified user and installation are required.');
  }

  const operationId = `legacy-migration-${createHash('sha256')
    .update(`${installationAri}:${actorId}`)
    .digest('hex')}`;

  const operation = await submitAuthorityOperation(
    operationId,
    installationAri,
    'LEGACY_MIGRATION',
    actorId,
    actorId,
    'Migrate the legacy global approver grant to this installation.',
  );

  if (operation.status === 'QUEUED') {
    await enqueueAuthorityOperation(
      operation.operationId,
      installationAri,
    );
  }

  return {
    success: true,
    status: operation.status,
    operationId: operation.operationId,
  };
});

resolver.define('getAuthorityOperationStatus', async ({ payload, context }) => {
  await ensureMigrationsOnce();

  const actorId = getActorId(context);
  const installationAri = getInstallationAri(context);
  const input = payload as { operationId?: string };

  if (
    actorId === 'unknown-actor' ||
    !installationAri.startsWith('ari:') ||
    typeof input?.operationId !== 'string' ||
    !input.operationId.trim()
  ) {
    throw new Error('Valid operation details and verified identity are required.');
  }

  const operation = await getAuthorityOperation(input.operationId);

  if (
    !operation ||
    operation.installationAri !== installationAri ||
    operation.actorAccountId !== actorId
  ) {
    throw new Error('Authority operation not found.');
  }

  return {
    operationId: operation.operationId,
    status: operation.status,
    failureReason: operation.failureReason,
    updatedAtMs: operation.updatedAtMs,
  };
});

resolver.define('listOperationHistory', async ({ payload, context }) => {
  await ensureMigrationsOnce();

  const installationAri = getInstallationAri(context);
  const { operationId } = payload as { operationId: string };

  const operation = await getOperationById(
    operationId,
    installationAri,
  );

  if (!operation) {
    throw new Error('Operation not found.');
  }

  const [aggregateHistory, transitionEvents] = await Promise.all([
    getOperationAggregateHistory(operationId, installationAri),
    listOperationTransitionEvents(operationId, installationAri),
  ]);

  return { operation, aggregateHistory, transitionEvents };
});


resolver.define('listProjects', async () => {
  return listProjects();
});

resolver.define('getAssignableUsers', async ({ payload }) => {
  const { projectKey } = payload as { projectKey: string };
  return getAssignableUsers(projectKey);
});

resolver.define('listPlans', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  const { projectKey } = (payload ?? {}) as { projectKey?: string };
  await ensureMigrationsOnce();
  return listPlans(projectKey, installationAri);
});

resolver.define('createOrUpdatePlan', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  const input = payload as {
    projectKey: string;
    planSlug: string;
    name: string;
    windowMinutes: number;
    rtoMinutes: number;
  };
  const projectKey = String(input.projectKey ?? '').trim().toUpperCase();
  const planSlug = String(input.planSlug ?? '').trim().toLowerCase();
  const name = String(input.name ?? '').trim();
  const windowMinutes = Math.round(Number(input.windowMinutes));
  const rtoMinutes = Math.round(Number(input.rtoMinutes));

  if (!projectKey) throw new Error('Project key is required.');
  if (!/^[a-z0-9][a-z0-9-_]{0,63}$/.test(planSlug)) {
    throw new Error('Plan slug must be 1-64 characters using lowercase letters, digits, hyphens, or underscores.');
  }
  if (!name || name.length > 255) {
    throw new Error('Plan name must be between 1 and 255 characters.');
  }
  if (!Number.isFinite(windowMinutes) || windowMinutes < 1 || windowMinutes > 43_200) {
    throw new Error('Maintenance window must be between 1 and 43,200 minutes.');
  }
  if (!Number.isFinite(rtoMinutes) || rtoMinutes < 1 || rtoMinutes > windowMinutes) {
    throw new Error('RTO budget must be between 1 minute and the maintenance window cap.');
  }

  await assertProjectPermission(projectKey, 'EDIT_ISSUES');
  await ensureMigrationsOnce();

  return upsertPlanHeader({
    projectKey,
    planSlug,
    name,
    windowMinutes,
    rtoMinutes,
    status: 'READY',
    installationAri,
  });
});

resolver.define('seedDemoPlan', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  const { projectKey, forceNew } = payload as {
    projectKey: string;
    forceNew?: boolean;
  };
  const cleanProjectKey = String(projectKey ?? '').trim().toUpperCase();
  if (!cleanProjectKey) throw new Error('Project key is required.');
  await assertProjectPermission(cleanProjectKey, 'EDIT_ISSUES');
  await ensureMigrationsOnce();
  const seeded = await seedCoreBankingDemoPlan({
    projectKey,
    actorAccountId: getActorId(context),
    customSlugSuffix: forceNew ? String(Date.now()).slice(-4) : undefined,
    installationAri,
  });
  return {
    ...seeded,
    liveSession: {
      active: false,
      startedAtMs: null,
      elapsedMinutes: 0,
      startedByAccountId: null,
    },
    evaluatedTimeMin: 0,
  };
});

resolver.define('loadPlanEvaluation', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, currentTimeMin, simulatedSlip } = payload as {
    planId: string;
    currentTimeMin?: number;
    simulatedSlip?: { issueKey: string; delayMinutes: number };
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'BROWSE_PROJECTS');

  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin, simulatedSlip }),
    listExecutionEvents(plan.id, 100),
  ]);

  return { ...bundle, events };
});

resolver.define('startLiveCutover', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, note, idempotencyKey } = payload as {
    planId: string;
    note?: string;
    idempotencyKey?: string;
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');
  if (plan.status === 'ROLLBACK_ACTIVE') {
    throw new Error('Cannot start live cutover while rollback is active. Reset execution first.');
  }

  const existingLive = await getLiveSessionState(plan.id);
  if (!existingLive.active) {
    const startedAtMs = Date.now();
    await appendExecutionEvent({
      planId: plan.id,
      idempotencyKey: idempotencyKey?.trim() || `live-start-${plan.id}-${startedAtMs}`,
      eventType: 'LIVE_CUTOVER_STARTED',
      issueKey: null,
      actorAccountId: getActorId(context),
      simMinuteOffset: 0,
      payload: {
        startedAtMs,
        startedAtIso: new Date(startedAtMs).toISOString(),
        note: note?.trim() || 'Live wall-clock cutover initiated (T0)',
      },
    });
  }

  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('stopLiveCutover', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, reason, idempotencyKey } = payload as {
    planId: string;
    reason?: string;
    idempotencyKey?: string;
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const liveSession = await getLiveSessionState(plan.id);
  const finalElapsedMinutes = liveSession.active ? liveSession.elapsedMinutes : 0;

  if (liveSession.active) {
    const stoppedAtMs = Date.now();
    await appendExecutionEvent({
      planId: plan.id,
      idempotencyKey: idempotencyKey?.trim() || `live-stop-${plan.id}-${stoppedAtMs}`,
      eventType: 'LIVE_CUTOVER_STOPPED',
      issueKey: null,
      actorAccountId: getActorId(context),
      simMinuteOffset: finalElapsedMinutes,
      payload: {
        stoppedAtMs,
        stoppedAtIso: new Date(stoppedAtMs).toISOString(),
        finalElapsedMinutes,
        reason: reason?.trim() || 'Live cutover session ended by commander',
      },
    });
  }

  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin: finalElapsedMinutes }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

/**
 * Reassigns either the real Jira assignee (multi-user site) or pointzero_ops.resourceRole
 * (1-user sandbox mode), then immediately returns the recalculated RCPS + PNR evaluation.
 */
resolver.define('reassignTaskOwner', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, issueKey, newAccountId, newRoleName, currentTimeMin, idempotencyKey } = payload as {
    planId: string;
    issueKey: string;
    newAccountId?: string | null;
    newRoleName?: string;
    currentTimeMin?: number;
    idempotencyKey?: string;
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');
  await assertIssueBelongsToProject(issueKey, plan.project_key);

  if (newAccountId !== undefined) {
    await assignJiraIssue(issueKey, newAccountId);
  }
  if (newRoleName !== undefined) {
    const raw = await getIssueOpsProperty(issueKey);
    const current = parsePointZeroOps(raw) ?? defaultOpsProperty(plan.plan_slug);
    await setIssueOpsProperty(issueKey, { ...current, resourceRole: newRoleName });
  }

  const liveSession = await getLiveSessionState(plan.id);
  const eventTimeMin =
    typeof currentTimeMin === 'number'
      ? currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: idempotencyKey?.trim() || `reassign-${plan.id}-${issueKey}-${Date.now()}`,
    eventType: 'OWNER_REASSIGNED',
    issueKey,
    actorAccountId: getActorId(context),
    simMinuteOffset: eventTimeMin,
    payload: { newAccountId: newAccountId ?? null, newRoleName: newRoleName ?? null },
  });

  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('transitionTaskStatus', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, issueKey, targetStatus, currentTimeMin, overrideReason, idempotencyKey } = payload as {
    planId: string;
    issueKey: string;
    targetStatus: 'TODO' | 'IN_PROGRESS' | 'DONE';
    currentTimeMin?: number;
    overrideReason?: string;
    idempotencyKey?: string;
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');
  await assertIssueBelongsToProject(issueKey, plan.project_key);

  const liveSession = await getLiveSessionState(plan.id);
  const effectiveTimeMin =
    typeof currentTimeMin === 'number'
      ? currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  const categoryMap = {
    TODO: 'new',
    IN_PROGRESS: 'indeterminate',
    DONE: 'done',
  } as const;

  const jiraRes = await transitionIssueByCategory(issueKey, categoryMap[targetStatus]);

  if (targetStatus === 'IN_PROGRESS') {
    if (!plan.started_at_ms) {
      await updatePlanLifecycle(plan.id, { status: 'EXECUTING', startedAtMs: Date.now() });
    }
    await upsertTaskActual(plan.id, issueKey, {
      actualStartMin: effectiveTimeMin,
      actualEndMin: null,
    });
  } else if (targetStatus === 'DONE') {
    await upsertTaskActual(plan.id, issueKey, { actualEndMin: effectiveTimeMin });
  } else {
    await upsertTaskActual(plan.id, issueKey, {
      actualStartMin: null,
      actualEndMin: null,
      reportedSlipMin: 0,
    });
  }

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: idempotencyKey?.trim() || `status-${plan.id}-${issueKey}-${targetStatus}-${effectiveTimeMin}-${Date.now()}`,
    eventType: overrideReason ? 'MANUAL_OVERRIDE_TRANSITION' : 'TASK_STATUS_CHANGED',
    issueKey,
    actorAccountId: getActorId(context),
    simMinuteOffset: effectiveTimeMin,
    payload: {
      targetStatus,
      jiraStatusName: jiraRes.statusName,
      ...(overrideReason ? { overrideReason } : {}),
    },
  });

  const refreshedPlan = (await getPlanById(plan.id, installationAri))!;
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan: refreshedPlan, currentTimeMin: effectiveTimeMin }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('recordTaskSlip', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, issueKey, reportedSlipMin, currentTimeMin, reason, idempotencyKey } = payload as {
    planId: string;
    issueKey: string;
    reportedSlipMin: number;
    currentTimeMin?: number;
    reason?: string;
    idempotencyKey?: string;
  };
  const cleanIssueKey = String(issueKey ?? '').trim().toUpperCase();
  const safeSlip = Math.round(Number(reportedSlipMin));
  if (!cleanIssueKey) throw new Error('Issue key is required.');
  if (!Number.isFinite(safeSlip) || safeSlip < 0 || safeSlip > 10_080) {
    throw new Error('Reported slip must be between 0 and 10,080 minutes.');
  }
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');
  await assertIssueBelongsToProject(cleanIssueKey, plan.project_key);

  const liveSession = await getLiveSessionState(plan.id);
  const effectiveTimeMin =
    typeof currentTimeMin === 'number'
      ? currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  await upsertTaskActual(plan.id, cleanIssueKey, { reportedSlipMin: safeSlip });
  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: idempotencyKey?.trim() || `slip-${plan.id}-${cleanIssueKey}-${safeSlip}-${Date.now()}`,
    eventType: 'TASK_SLIP_REPORTED',
    issueKey: cleanIssueKey,
    actorAccountId: getActorId(context),
    simMinuteOffset: effectiveTimeMin,
    payload: { reportedSlipMin: safeSlip, reason: reason ?? '' },
  });

  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin: effectiveTimeMin }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('triggerAbortRollback', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, currentTimeMin, reason, idempotencyKey } = payload as {
    planId: string;
    currentTimeMin?: number;
    reason: string;
    idempotencyKey?: string;
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const liveSession = await getLiveSessionState(plan.id);
  const effectiveTimeMin =
    typeof currentTimeMin === 'number'
      ? currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  if (plan.status !== 'ROLLBACK_ACTIVE') {
    await updatePlanLifecycle(plan.id, {
      status: 'ROLLBACK_ACTIVE',
      abortedAtMs: Date.now(),
    });

    await appendExecutionEvent({
      planId: plan.id,
      idempotencyKey: idempotencyKey?.trim() || `abort-${plan.id}-${Date.now()}`,
      eventType: 'ABORT_ROLLBACK_TRIGGERED',
      actorAccountId: getActorId(context),
      simMinuteOffset: effectiveTimeMin,
      payload: { reason: reason?.trim() || 'Commander triggered abort and rollback' },
    });
  }

  const refreshedPlan = (await getPlanById(plan.id, installationAri))!;
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan: refreshedPlan, currentTimeMin: effectiveTimeMin }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('resetPlanExecution', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, idempotencyKey } = payload as { planId: string; idempotencyKey?: string };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const currentBundle = await loadAndEvaluatePlan({ plan, currentTimeMin: 0 });
  const nonTodoKeys = currentBundle.tasks
    .filter((t) => t.status !== 'TODO')
    .map((t) => t.key);

  await runInBatches(nonTodoKeys, 5, async (key) => {
    try {
      await transitionIssueByCategory(key, 'new');
    } catch {
      // Ignore if workflow has no direct reset transition
    }
  });

  await clearTaskActuals(plan.id);
  await updatePlanLifecycle(plan.id, {
    status: 'READY',
    startedAtMs: null,
    abortedAtMs: null,
    completedAtMs: null,
  });

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: idempotencyKey?.trim() || `reset-${plan.id}-${Date.now()}`,
    eventType: 'EXECUTION_RESET',
    actorAccountId: getActorId(context),
    simMinuteOffset: 0,
    payload: { resetIssueCount: nonTodoKeys.length },
  });

  const refreshedPlan = (await getPlanById(plan.id, installationAri))!;
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan: refreshedPlan, currentTimeMin: 0 }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('calibrateFromActuals', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, idempotencyKey } = payload as { planId: string; idempotencyKey?: string };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const bundle = await loadAndEvaluatePlan({ plan });
  const candidates = bundle.tasks
    .filter(
      (t) =>
        t.status === 'DONE' &&
        t.actualStartMin !== null &&
        t.actualStartMin !== undefined &&
        t.actualEndMin !== null &&
        t.actualEndMin !== undefined
    )
    .map((t) => ({
      key: t.key,
      oldMin: t.plannedMinutes,
      newMin: Math.max(1, t.actualEndMin! - t.actualStartMin!),
    }))
    .filter((item) => item.newMin !== item.oldMin);

  const updatedKeys = await runInBatches(candidates, 5, async (item) => {
    const raw = await getIssueOpsProperty(item.key);
    const cur = parsePointZeroOps(raw) ?? defaultOpsProperty(plan.plan_slug);
    await setIssueOpsProperty(item.key, { ...cur, plannedMinutes: item.newMin });
    return item;
  });

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: idempotencyKey?.trim() || `calibrate-${plan.id}-${Date.now()}`,
    eventType: 'DURATIONS_CALIBRATED',
    actorAccountId: getActorId(context),
    simMinuteOffset: 0,
    payload: { updatedKeys },
  });

  return { updatedKeys };
});

/**
 * Loads single-issue PointZero metadata + live critical-path & bottleneck status
 * for the jira:issuePanel view.
 */
resolver.define('getIssuePanelContext', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { issueKey, projectKey, simulatedSlipMinutes } = payload as {
    issueKey: string;
    projectKey: string;
    simulatedSlipMinutes?: number;
  };

  const normalizedIssueKey = issueKey.trim().toUpperCase();
  const [rawIssue, rawProp, projectPlans, assignableUsers, allMetas] = await Promise.all([
    getSingleIssue(issueKey),
    getIssueOpsProperty(issueKey),
    listPlans(projectKey, installationAri).catch(() => []),
    getAssignableUsers(projectKey).catch(() => []),
    listCoreOperationMetas(installationAri, 50).catch(() => []),
  ]);

  const matchingMetas = allMetas.filter((m) =>
    m.linkedJiraKeys.includes(normalizedIssueKey),
  );
  const matchingIds = new Set(matchingMetas.map((m) => m.operationId));

  const [linkedOperations, availableOperations] = await Promise.all([
    Promise.all(
      matchingMetas.map(async (m) => {
        const op = await getOperationById(m.operationId, installationAri);
        if (!op) return null;
        const [agg, tr] = await Promise.all([
          getOperationAggregate(op.id, installationAri),
          listOperationTransitionEvents(op.id, installationAri),
        ]);
        const bundle = await assembleCoreOperationBundle({
          operation: op,
          aggregate: agg,
          transitionEvents: tr,
          installationAri,
        });
        const dimStatus = (name: 'FEASIBILITY' | 'SAFETY' | 'RECOVERABILITY') =>
          bundle.latestAssessment?.dimensions.find((d) => d.dimension === name)
            ?.status ?? 'UNKNOWN';
        const missingEvidenceCount = bundle.observations.filter(
          (o) => o.observation.value.type === 'UNKNOWN',
        ).length;
        const tasks = agg?.tasks ?? [];
        return {
          operationId: op.id,
          name: op.name,
          lifecycle: op.lifecycle,
          stateVersion: op.stateVersion,
          decisionOutcome: bundle.latestDecision?.outcome ?? null,
          decisionExplanation: bundle.latestDecision?.explanation ?? null,
          authorizationStatus: bundle.authorizationStatus,
          authorizedBy: bundle.latestAuthorization?.actorId ?? null,
          feasibilityStatus: dimStatus('FEASIBILITY'),
          safetyStatus: dimStatus('SAFETY'),
          recoverabilityStatus: dimStatus('RECOVERABILITY'),
          missingEvidenceCount,
          recoveryPathCount: agg?.recoveryPaths.length ?? 0,
          taskCount: tasks.length,
          completedTaskCount: tasks.filter((t) => t.lifecycle === 'COMPLETED').length,
          claims: (bundle.safetyConfig?.claims ?? []).map((c) => ({
            id: c.id,
            subject: c.subject,
            statement: c.statement,
            reference: c.reference,
          })),
          ledgerValid: bundle.ledgerVerification?.valid ?? null,
          ledgerEventCount: bundle.ledgerVerification?.totalEvents ?? 0,
        };
      }),
    ).then((items) => items.filter((x): x is NonNullable<typeof x> => Boolean(x))),
    Promise.all(
      allMetas
        .filter(
          (m) =>
            !matchingIds.has(m.operationId) &&
            (!m.jiraProjectKey || m.jiraProjectKey === projectKey.trim().toUpperCase()),
        )
        .slice(0, 20)
        .map(async (m) => {
          const op = await getOperationById(m.operationId, installationAri);
          if (!op) return null;
          return {
            operationId: op.id,
            name: op.name,
            lifecycle: op.lifecycle,
          };
        }),
    ).then((items) => items.filter((x): x is NonNullable<typeof x> => Boolean(x))),
  ]);

  const ops = parsePointZeroOps(rawProp);

  let planSummary = null;
  if (ops?.planSlug) {
    const plan = await getPlanBySlug(projectKey, ops.planSlug, installationAri);
    if (plan) {
      const bundle = await evaluatePlanWithLiveSession({
        plan,
        ...(typeof simulatedSlipMinutes === 'number' && simulatedSlipMinutes !== 0
          ? { simulatedSlip: { issueKey, delayMinutes: simulatedSlipMinutes } }
          : {}),
      });
      const ev = bundle.evaluation;
      const rcps = ev.rcps;
      const rb = ev.rollback;

      const distinctRoles = Array.from(
        new Set(
          bundle.tasks
            .map((t) => t.ownerName)
            .filter((name): name is string => Boolean(name && name.trim()))
        )
      );

      planSummary = {
        planId: plan.id,
        planSlug: plan.plan_slug,
        planName: plan.name,
        status: ev.status,
        recommendation: ev.recommendation,
        windowMinutes: plan.window_minutes,
        rtoMinutes: plan.rto_minutes,
        makespanEnd: rcps?.makespanEnd ?? null,
        outageDuration: rcps?.outageDuration ?? null,
        windowMargin: rcps?.windowMargin ?? null,
        rtoMargin: rcps?.rtoMargin ?? null,
        evaluatedTimeMin: bundle.evaluatedTimeMin,
        isLive: Boolean(bundle.liveSession?.active),
        hasCycle: Boolean(ev.cyclePath?.length),
        resourceMode: bundle.resourceMode,
        interval: rcps?.intervals[issueKey] ?? null,
        issueConflicts: ev.resourceConflicts.filter(
          (c) => c.delayedTaskKey === issueKey || c.blockingTaskKey === issueKey
        ),
        allConflicts: ev.resourceConflicts,
        rollback: rb
          ? {
              structuralPnrCrossed: rb.structuralPnrCrossed,
              irreversibleActiveKeys: rb.irreversibleActiveKeys,
              effectivePnrDeadline: rb.effectivePnrDeadline,
              rollbackDuration: rb.rollbackDuration,
              activeRollbackKeys: rb.activeRollbackKeys,
            }
          : null,
        availableRoles: distinctRoles,
        taskCount: bundle.tasks.length,
      };
    }
  }

  return {
    issueKey,
    projectKey,
    summary: rawIssue.fields.summary,
    statusName: rawIssue.fields.status.name,
    assigneeName: rawIssue.fields.assignee?.displayName ?? 'Unassigned',
    ops,
    planSummary,
    linkedOperations,
    availableOperations,
    assignableUsers,
    availablePlans: projectPlans.map((p) => ({
      id: p.id,
      planSlug: p.plan_slug,
      name: p.name,
      windowMinutes: p.window_minutes,
      rtoMinutes: p.rto_minutes,
    })),
  };
});

resolver.define('linkJiraIssueToOperation', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);
  if (!actorId || actorId === 'unknown-actor') {
    throw new Error('Unauthorized: a verified user identity is required.');
  }
  await ensureMigrationsOnce();
  const { operationId, issueKey } = payload as {
    operationId: string;
    issueKey: string;
  };
  const cleanKey = String(issueKey ?? '').trim().toUpperCase();
  if (!cleanKey) throw new Error('Jira issue key is required.');

  const issue = await getSingleIssue(cleanKey, ['project']);
  const issueProject = issue.fields.project?.key;
  if (!issueProject) throw new Error('Unable to verify Jira issue project.');
  await assertProjectPermission(issueProject, 'EDIT_ISSUES');

  const [operation, meta] = await Promise.all([
    getOperationById(operationId, installationAri),
    getCoreOperationMeta(operationId, installationAri),
  ]);
  if (!operation) throw new Error('Operation not found.');

  const nextKeys = [...new Set([...(meta?.linkedJiraKeys ?? []), cleanKey])];
  await upsertCoreOperationMeta({
    operationId: operation.id,
    installationAri,
    createdBy: meta?.createdBy,
    lastConfiguredBy: actorId,
    jiraProjectKey: meta?.jiraProjectKey ?? issueProject,
    linkedJiraKeys: nextKeys,
    window: meta?.window,
    resourceCapacities: meta?.resourceCapacities,
  });

  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'JIRA_ISSUE_LINKED',
    actorId,
    stateVersion: operation.stateVersion,
    payload: { issueKey: cleanKey, projectKey: issueProject },
  });

  return { ok: true, operationId: operation.id, issueKey: cleanKey };
});

resolver.define('postCoreEvidenceCommentToJira', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  const actorId = getActorId(context);
  if (!actorId || actorId === 'unknown-actor') {
    throw new Error('Unauthorized: a verified user identity is required.');
  }
  await ensureMigrationsOnce();
  const { operationId, issueKey } = payload as {
    operationId: string;
    issueKey: string;
  };
  const cleanKey = String(issueKey ?? '').trim().toUpperCase();
  if (!cleanKey) throw new Error('Jira issue key is required.');

  const issue = await getSingleIssue(cleanKey, ['project']);
  const issueProject = issue.fields.project?.key;
  if (!issueProject) throw new Error('Unable to verify Jira issue project.');
  await assertProjectPermission(issueProject, 'EDIT_ISSUES');

  const operation = await getOperationById(operationId, installationAri);
  if (!operation) throw new Error('Operation not found.');

  const [aggregate, transitionEvents] = await Promise.all([
    getOperationAggregate(operation.id, installationAri),
    listOperationTransitionEvents(operation.id, installationAri),
  ]);
  const [bundle, verification] = await Promise.all([
    assembleCoreOperationBundle({
      operation,
      aggregate,
      transitionEvents,
      installationAri,
    }),
    verifyCoreOperationChain(operation.id, installationAri),
  ]);

  const outcome = bundle.latestDecision?.outcome ?? 'UNASSESSED';
  const panelType =
    outcome === 'PERMIT'
      ? 'success'
      : outcome === 'DEFER'
        ? 'warning'
        : 'error';
  const dim = (dName: 'FEASIBILITY' | 'SAFETY' | 'RECOVERABILITY') =>
    bundle.latestAssessment?.dimensions.find((d) => d.dimension === dName)?.status ?? 'UNKNOWN';

  const unknownList = bundle.observations
    .filter((o) => o.observation.value.type === 'UNKNOWN')
    .map((o) => `${o.observation.subject} (${o.observation.value.type === 'UNKNOWN' ? o.observation.value.reason : ''})`);

  const bulletItem = (label: string, value: string, useCode = false) => ({
    type: 'listItem',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: `${label}: `, marks: [{ type: 'strong' }] },
          useCode
            ? { type: 'text', text: value, marks: [{ type: 'code' }] }
            : { type: 'text', text: value },
        ],
      },
    ],
  });

  const adfDoc = {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType },
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: `PointZero Operational Assurance Brief — ${outcome}`,
                marks: [{ type: 'strong' }],
              },
            ],
          },
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text:
                  bundle.latestDecision?.explanation ??
                  'Deterministic assessment pending evaluation.',
              },
            ],
          },
        ],
      },
      {
        type: 'bulletList',
        content: [
          bulletItem('Operation', `${operation.name} (${operation.lifecycle} · v${operation.stateVersion})`),
          bulletItem(
            'Independent Dimensions',
            `Feasibility: ${dim('FEASIBILITY')} · Safety: ${dim('SAFETY')} · Recoverability: ${dim('RECOVERABILITY')}`,
          ),
          bulletItem('Authorization Status', bundle.authorizationStatus),
          bulletItem(
            'Unvalidated / UNKNOWN Evidence',
            unknownList.length > 0 ? unknownList.join('; ') : 'None reported',
          ),
          bulletItem(
            'SHA-256 Assurance Ledger',
            `${verification.valid ? 'VERIFIED' : 'INTEGRITY ALERT'} (${verification.verifiedCount}/${verification.totalEvents} events) — ${verification.chainHead.slice(0, 24)}...`,
            true,
          ),
        ],
      },
    ],
  };

  const comment = await addJiraIssueComment(cleanKey, adfDoc);
  await appendCoreAssuranceLedgerEvent({
    operationId: operation.id,
    installationAri,
    eventType: 'EVIDENCE_POSTED_TO_JIRA',
    actorId,
    stateVersion: operation.stateVersion,
    payload: {
      issueKey: cleanKey,
      commentId: comment.id,
      decisionOutcome: outcome,
      chainHead: verification.chainHead,
    },
  });

  return { ok: true, commentId: comment.id, chainHead: verification.chainHead };
});

resolver.define('updateTaskOpsProperty', async ({ payload, context }) => {
  getInstallationAri(context);
  const { issueKey, ops } = payload as { issueKey: string; ops: unknown };
  const validated = PointZeroOpsSchema.parse(ops);

  const issue = await getSingleIssue(issueKey, ['project']);
  const projectKey = issue.fields.project?.key;

  if (!projectKey) {
    throw new Error('Unable to verify the Jira issue project.');
  }

  await assertProjectPermission(projectKey, 'EDIT_ISSUES');
  await setIssueOpsProperty(issueKey, validated);

  return { ok: true, ops: validated };
});

resolver.define('exportAuditMarkdown', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, currentTimeMin } = payload as {
    planId: string;
    currentTimeMin?: number;
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'BROWSE_PROJECTS');

  const [bundle, verification] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin }),
    verifyExecutionChain(plan.id),
  ]);

  const ev = bundle.evaluation;
  const latestHash = verification.chainHead;

  const rows = bundle.tasks
    .map((t) => {
      const iv = ev.rcps?.intervals[t.key];
      const actual =
        t.actualStartMin != null && t.actualEndMin != null
          ? `${t.actualEndMin - t.actualStartMin}m`
          : '—';
      return `| ${t.key} | ${t.phase} | ${t.ownerName ?? 'Unassigned'} | ${t.reversibility} | ${t.plannedMinutes}m | ${actual} | ${iv ? `${iv.start}–${iv.end}m` : '—'} | ${t.status} |`;
    })
    .join('\n');

  const markdown = [
    `# PointZero Cutover & RTO Evidence Report`,
    `**Plan:** ${plan.name} (\`${plan.plan_slug}\`)`,
    `**Verdict:** \`${ev.status}\` — ${ev.recommendation}`,
    `**Maintenance Window:** ${ev.rcps?.makespanEnd ?? '—'}m / ${plan.window_minutes}m | **RTO Outage:** ${ev.rcps?.outageDuration ?? '—'}m / ${plan.rto_minutes}m`,
    `**Scheduling Engine:** Deterministic Serial-SGS RCPS Heuristic (Capacity = 1 per owner; Mode: \`${bundle.resourceMode}\`)`,
    `**Cryptographic Verification:** ${verification.valid ? 'VERIFIED' : 'INTEGRITY ALERT'} (${verification.verifiedCount}/${verification.totalEvents} events intact)`,
    `**Tamper-Evident Chain Head (SHA-256):** \`${latestHash}\``,
    ``,
    `## Task Execution & Schedule Matrix`,
    `| Key | Phase | Owner | Reversibility | Planned | Actual | RCPS Window | Status |`,
    `| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :--- |`,
    rows,
    ``,
    `## Execution Audit Trail (${verification.totalEvents} Events)`,
    ...verification.events.map(
      (e) =>
        `- **t=${e.sim_minute_offset}m** \`${e.event_type}\` ${e.issue_key ? `(${e.issue_key})` : ''} — hash \`${e.entry_hash.slice(0, 12)}\` [${e.valid ? 'OK' : 'BROKEN'}]`
    ),
  ].join('\n');

  return {
    markdown,
    latestHash,
    eventCount: verification.totalEvents,
    verification,
  };
});

resolver.define('postEvidenceCommentToJira', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, issueKey, currentTimeMin, idempotencyKey } = payload as {
    planId: string;
    issueKey: string;
    currentTimeMin?: number;
    idempotencyKey?: string;
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');
  await assertIssueBelongsToProject(issueKey, plan.project_key);

  const [bundle, verification] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin }),
    verifyExecutionChain(plan.id),
  ]);

  const ev = bundle.evaluation;
  const rcps = ev.rcps;
  const rb = ev.rollback;

  const panelType =
    ev.status === 'FEASIBLE' || ev.status === 'COMPLETED_VERIFIED'
      ? 'success'
      : ev.status === 'AT_RISK_RECOVERABLE' || ev.status === 'ROLLBACK_ACTIVE'
        ? 'warning'
        : 'error';

  const bulletItem = (label: string, value: string, useCode = false) => ({
    type: 'listItem',
    content: [
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: `${label}: `, marks: [{ type: 'strong' }] },
          useCode
            ? { type: 'text', text: value, marks: [{ type: 'code' }] }
            : { type: 'text', text: value },
        ],
      },
    ],
  });

  const pnrText = !rb
    ? 'Unavailable (resolve preflight errors)'
    : rb.structuralPnrCrossed
      ? `LOCKED — Irreversible active (${rb.irreversibleActiveKeys.join(', ')})`
      : rb.effectivePnrDeadline !== null
        ? `t=${rb.effectivePnrDeadline}m (Rollback scope: ${rb.rollbackDuration}m — ${rb.activeRollbackKeys.join(' → ') || 'None active'})`
        : 'No rollback triggered yet';

  const bottleneckText =
    ev.resourceConflicts.length > 0
      ? ev.resourceConflicts
          .map(
            (c) =>
              `${c.ownerName ?? c.ownerId} double-booked (${c.blockingTaskKey} delays ${c.delayedTaskKey} by +${c.taskWaitMinutes}m)`
          )
          .join('; ')
      : 'None — all responder lanes conflict-free';

  const adfDoc = {
    type: 'doc',
    version: 1,
    content: [
      {
        type: 'panel',
        attrs: { panelType },
        content: [
          {
            type: 'paragraph',
            content: [
              {
                type: 'text',
                text: `PointZero Signed Cutover Brief — ${ev.status}`,
                marks: [{ type: 'strong' }],
              },
            ],
          },
          {
            type: 'paragraph',
            content: [{ type: 'text', text: ev.recommendation }],
          },
        ],
      },
      {
        type: 'bulletList',
        content: [
          bulletItem(
            'Cutover Plan',
            `${plan.name} (${plan.plan_slug}) at t=${bundle.evaluatedTimeMin}m`
          ),
          bulletItem(
            'Maintenance Window (RCPS)',
            rcps
              ? `${rcps.makespanEnd}m / ${plan.window_minutes}m cap (Margin: ${rcps.windowMargin >= 0 ? `+${rcps.windowMargin}m` : `${rcps.windowMargin}m`})`
              : 'Blocked by preflight'
          ),
          bulletItem(
            'Service Downtime vs. RTO',
            rcps
              ? `${rcps.outageDuration}m / ${plan.rto_minutes}m RTO (Margin: ${rcps.rtoMargin >= 0 ? `+${rcps.rtoMargin}m` : `${rcps.rtoMargin}m`})`
              : 'Blocked by preflight'
          ),
          bulletItem('Dual Point of No Return (PNR)', pnrText),
          bulletItem('Responder Bottlenecks', bottleneckText),
          bulletItem(
            'SHA-256 Audit Chain',
            `${verification.valid ? 'VERIFIED' : 'ALERT'} (${verification.verifiedCount}/${verification.totalEvents} events) — ${verification.chainHead.slice(0, 24)}...`,
            true
          ),
        ],
      },
    ],
  };

  const comment = await addJiraIssueComment(issueKey, adfDoc);

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: idempotencyKey?.trim() || `comment-${plan.id}-${issueKey}-${Date.now()}`,
    eventType: 'EVIDENCE_POSTED_TO_JIRA',
    issueKey,
    actorAccountId: getActorId(context),
    simMinuteOffset: bundle.evaluatedTimeMin,
    payload: {
      commentId: comment.id,
      signedVerdict: ev.status,
      signedChainHead: verification.chainHead,
    },
  });

  const updatedVerification = await verifyExecutionChain(plan.id);
  return {
    ok: true,
    issueKey,
    commentId: comment.id,
    verification: updatedVerification,
  };
});

resolver.define('createPlanTask', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const input = payload as {
    planId: string;
    summary: string;
    phase: 'PREFLIGHT' | 'CUTOVER' | 'VALIDATE' | 'GO_LIVE' | 'POST_LIVE' | 'ROLLBACK';
    plannedMinutes: number;
    reversibility: 'REVERSIBLE' | 'COMPENSATABLE' | 'IRREVERSIBLE';
    consumesRto: boolean;
    assigneeAccountId?: string | null;
    resourceRole?: string;
    predecessorKeys?: string[];
    rollbackKeys?: string[];
    currentTimeMin?: number;
    idempotencyKey?: string;
  };

  const plan = await getPlanById(input.planId, installationAri);
  if (!plan) throw new Error(`Plan ${input.planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const [existingIssues, issueTypeId, blocksLinkType] = await Promise.all([
    searchPlanIssuesByLabel(plan.project_key, plan.plan_slug),
    getStandardIssueTypeId(plan.project_key),
    getBlocksLinkTypeName(),
  ]);

  const created = await createIssuesBulk([
    {
      fields: {
        project: { key: plan.project_key },
        issuetype: { id: issueTypeId },
        summary: input.summary.trim(),
        labels: [
          `pz-plan-${plan.plan_slug}`,
          `pz-phase-${input.phase.toLowerCase()}`,
        ],
        ...(input.assigneeAccountId
          ? { assignee: { accountId: input.assigneeAccountId } }
          : {}),
      },
    },
  ]);

  const newKey = created[0].key;
  await setIssueOpsProperty(newKey, {
    planSlug: plan.plan_slug,
    phase: input.phase,
    plannedMinutes: Math.max(1, Math.round(Number(input.plannedMinutes) || 15)),
    reversibility: input.reversibility,
    consumesRto: Boolean(input.consumesRto),
    rollbackKeys: input.rollbackKeys ?? [],
    ...(input.resourceRole?.trim() ? { resourceRole: input.resourceRole.trim() } : {}),
  });

  const preds = (input.predecessorKeys ?? []).filter((k) => k && k !== newKey);
  if (preds.length > 0) {
    await runInBatches(preds, 5, async (blockerKey) => {
      await createBlocksLink(blockerKey, newKey, blocksLinkType);
    });
  }

  const liveSession = await getLiveSessionState(plan.id);
  const eventTimeMin =
    typeof input.currentTimeMin === 'number'
      ? input.currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: input.idempotencyKey?.trim() || `task-create-${plan.id}-${newKey}-${Date.now()}`,
    eventType: 'TASK_CREATED',
    issueKey: newKey,
    actorAccountId: getActorId(context),
    simMinuteOffset: eventTimeMin,
    payload: {
      summary: input.summary.trim(),
      phase: input.phase,
      plannedMinutes: input.plannedMinutes,
      predecessors: preds,
    },
  });

  const knownKeys = [...new Set([...existingIssues.map((i) => i.key), newKey])];
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({
      plan,
      currentTimeMin: input.currentTimeMin,
      knownIssueKeys: knownKeys,
    }),
    listExecutionEvents(plan.id, 100),
  ]);

  return { ...bundle, events, createdKey: newKey };
});

/**
 * Toggles a real Jira "Blocks" cycle link (e.g. T10 blocks T3) to demonstrate
 * live preflight cycle detection and instant recovery.
 */
resolver.define('toggleCyclePreflightTest', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const { planId, currentTimeMin, idempotencyKey } = payload as {
    planId: string;
    currentTimeMin?: number;
    idempotencyKey?: string;
  };
  const plan = await getPlanById(planId, installationAri);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const rawIssues = await searchPlanIssuesByLabel(plan.project_key, plan.plan_slug);
  const forwardIssues = rawIssues.filter(
    (i) => !(i.fields.labels ?? []).includes('pz-phase-rollback')
  );

  if (forwardIssues.length < 2) {
    throw new Error('At least 2 forward tasks are required to test cycle detection.');
  }

  // Prefer T10 -> T3 on the seeded Core Banking graph; otherwise last -> first forward task
  const sourceIssue =
    forwardIssues.find((i) => i.fields.summary.includes('[T10]')) ??
    forwardIssues[forwardIssues.length - 1];
  const targetIssue =
    forwardIssues.find((i) => i.fields.summary.includes('[T3]')) ??
    forwardIssues[0];

  const isBlocks = (t: { name: string; inward: string; outward: string }) =>
    t.name.toLowerCase() === 'blocks' ||
    t.outward.toLowerCase().includes('blocks') ||
    t.inward.toLowerCase().includes('blocked by');

  const existingLink =
    (sourceIssue.fields.issuelinks ?? []).find(
      (l) => isBlocks(l.type) && l.outwardIssue?.key === targetIssue.key
    ) ??
    (targetIssue.fields.issuelinks ?? []).find(
      (l) => isBlocks(l.type) && l.inwardIssue?.key === sourceIssue.key
    );

  let actionTaken: 'INJECTED' | 'CLEARED';
  if (existingLink) {
    await deleteIssueLink(existingLink.id);
    actionTaken = 'CLEARED';
  } else {
    const linkTypeName = await getBlocksLinkTypeName();
    await createBlocksLink(sourceIssue.key, targetIssue.key, linkTypeName);
    actionTaken = 'INJECTED';
  }

  const liveSession = await getLiveSessionState(plan.id);
  const eventTimeMin =
    typeof currentTimeMin === 'number'
      ? currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: idempotencyKey?.trim() || `cycle-test-${plan.id}-${actionTaken}-${Date.now()}`,
    eventType: actionTaken === 'INJECTED' ? 'CYCLE_TEST_INJECTED' : 'CYCLE_TEST_CLEARED',
    issueKey: sourceIssue.key,
    actorAccountId: getActorId(context),
    simMinuteOffset: eventTimeMin,
    payload: {
      blockerKey: sourceIssue.key,
      blockedKey: targetIssue.key,
    },
  });

  const knownIssueKeys = rawIssues.map((i) => i.key);
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin, knownIssueKeys }),
    listExecutionEvents(plan.id, 100),
  ]);

  return {
    ...bundle,
    events,
    cycleTestAction: actionTaken,
    cycleEdge: `${sourceIssue.key} → ${targetIssue.key}`,
  };
});

resolver.define('searchJiraIssuesForImport', async ({ payload, context }) => {
  getInstallationAri(context);
  await ensureMigrationsOnce();
  const { projectKey, planSlug, epicKey, customJql } = payload as {
    projectKey: string;
    planSlug: string;
    epicKey?: string;
    customJql?: string;
  };
  await assertProjectPermission(projectKey, 'BROWSE_PROJECTS');

  let jql: string;
  if (customJql?.trim()) {
    jql = customJql.trim();
  } else if (epicKey?.trim()) {
    const cleanEpic = epicKey.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
    jql = `parent = "${cleanEpic}" ORDER BY created ASC`;
  } else {
    const cleanProj = projectKey.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '');
    jql = `project = "${cleanProj}" ORDER BY updated DESC`;
  }

  const candidates = await searchIssuesByJql(jql, 40);
  const planLabel = `pz-plan-${planSlug}`;

  return {
    jql,
    issues: candidates.map((c) => ({
      ...c,
      alreadyInPlan: c.labels.includes(planLabel),
    })),
  };
});

resolver.define('importJiraIssuesToPlan', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const input = payload as {
    planId: string;
    issueKeys: string[];
    defaultPhase: 'PREFLIGHT' | 'CUTOVER' | 'VALIDATE' | 'GO_LIVE' | 'POST_LIVE' | 'ROLLBACK';
    defaultPlannedMinutes: number;
    defaultReversibility: 'REVERSIBLE' | 'COMPENSATABLE' | 'IRREVERSIBLE';
    defaultConsumesRto: boolean;
    currentTimeMin?: number;
    idempotencyKey?: string;
  };

  const plan = await getPlanById(input.planId, installationAri);
  if (!plan) throw new Error(`Plan ${input.planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const uniqueKeys = [...new Set(input.issueKeys.map((k) => k.trim().toUpperCase()).filter(Boolean))];
  if (uniqueKeys.length === 0) {
    throw new Error('Select at least one Jira issue to import.');
  }

  const importedIssues = await Promise.all(
  uniqueKeys.map((key) => getSingleIssue(key, ['project']))
);

if (
  importedIssues.some(
    (issue) => issue.fields.project?.key !== plan.project_key
  )
) {
  throw new Error('All imported issues must belong to the plan project.');
}

  const existingIssues = await searchPlanIssuesByLabel(plan.project_key, plan.plan_slug);
  const safeMinutes = Math.max(1, Math.round(Number(input.defaultPlannedMinutes) || 15));

  await runInBatches(uniqueKeys, 5, async (issueKey) => {
    await addLabelsToIssue(issueKey, [
      `pz-plan-${plan.plan_slug}`,
      `pz-phase-${input.defaultPhase.toLowerCase()}`,
    ]);

    const raw = await getIssueOpsProperty(issueKey);
    const existingOps = parsePointZeroOps(raw);
    if (!existingOps || existingOps.planSlug !== plan.plan_slug) {
      await setIssueOpsProperty(issueKey, {
        planSlug: plan.plan_slug,
        phase: input.defaultPhase,
        plannedMinutes: safeMinutes,
        reversibility: input.defaultReversibility,
        consumesRto: Boolean(input.defaultConsumesRto),
        rollbackKeys: existingOps?.rollbackKeys ?? [],
        ...(existingOps?.resourceRole ? { resourceRole: existingOps.resourceRole } : {}),
      });
    }
  });

  const liveSession = await getLiveSessionState(plan.id);
  const eventTimeMin =
    typeof input.currentTimeMin === 'number'
      ? input.currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: input.idempotencyKey?.trim() || `import-${plan.id}-${uniqueKeys.length}-${Date.now()}`,
    eventType: 'ISSUES_IMPORTED_FROM_JIRA',
    issueKey: null,
    actorAccountId: getActorId(context),
    simMinuteOffset: eventTimeMin,
    payload: {
      importedKeys: uniqueKeys,
      defaultPhase: input.defaultPhase,
      defaultPlannedMinutes: safeMinutes,
    },
  });

  const knownIssueKeys = [...new Set([...existingIssues.map((i) => i.key), ...uniqueKeys])];
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({
      plan,
      currentTimeMin: input.currentTimeMin,
      knownIssueKeys,
    }),
    listExecutionEvents(plan.id, 100),
  ]);

  return { ...bundle, events, importedCount: uniqueKeys.length };
});

resolver.define('updateTaskScheduleMeta', async ({ payload, context }) => {
  const installationAri = getInstallationAri(context);
  await ensureMigrationsOnce();
  const input = payload as {
    planId: string;
    issueKey: string;
    phase?: 'PREFLIGHT' | 'CUTOVER' | 'VALIDATE' | 'GO_LIVE' | 'POST_LIVE' | 'ROLLBACK';
    plannedMinutes?: number;
    reversibility?: 'REVERSIBLE' | 'COMPENSATABLE' | 'IRREVERSIBLE';
    consumesRto?: boolean;
    currentTimeMin?: number;
    idempotencyKey?: string;
  };

  const plan = await getPlanById(input.planId, installationAri);
  if (!plan) throw new Error(`Plan ${input.planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');
  await assertIssueBelongsToProject(input.issueKey, plan.project_key);

  const raw = await getIssueOpsProperty(input.issueKey);
  const current = parsePointZeroOps(raw) ?? defaultOpsProperty(plan.plan_slug);

  const nextOps = PointZeroOpsSchema.parse({
    ...current,
    planSlug: plan.plan_slug,
    ...(input.phase !== undefined ? { phase: input.phase } : {}),
    ...(input.plannedMinutes !== undefined
      ? { plannedMinutes: Math.max(1, Math.round(Number(input.plannedMinutes) || 1)) }
      : {}),
    ...(input.reversibility !== undefined ? { reversibility: input.reversibility } : {}),
    ...(input.consumesRto !== undefined ? { consumesRto: Boolean(input.consumesRto) } : {}),
  });

  await setIssueOpsProperty(input.issueKey, nextOps);

  const liveSession = await getLiveSessionState(plan.id);
  const eventTimeMin =
    typeof input.currentTimeMin === 'number'
      ? input.currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: input.idempotencyKey?.trim() || `meta-${plan.id}-${input.issueKey}-${Date.now()}`,
    eventType: 'TASK_METADATA_UPDATED',
    issueKey: input.issueKey,
    actorAccountId: getActorId(context),
    simMinuteOffset: eventTimeMin,
    payload: {
      phase: nextOps.phase,
      plannedMinutes: nextOps.plannedMinutes,
      reversibility: nextOps.reversibility,
      consumesRto: nextOps.consumesRto,
    },
  });

  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin: input.currentTimeMin }),
    listExecutionEvents(plan.id, 100),
  ]);

  return { ...bundle, events };
});


export const handler = resolver.getDefinitions();