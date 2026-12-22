import {
  AssessmentDimension,
  AssessmentStatus,
  AuthorizationValidity,
  BackendDimensionAssessment,
  BackendObservationValue,
  BackendOperation,
  BackendOperationAggregate,
  BackendTransitionEvent,
  CoreOperationHistoryResponse,
  CoreOperationResponse,
  DeploymentStage,
  DimensionPanelData,
  EvidenceRecord,
  HealthSeverity,
  InterventionRecord,
  LoadedPlanBundle,
  OperationCondition,
  OperationLifecycle,
  OperationRecord,
  OperationTaskDetail,
  OperationalSignal,
  PnrState,
  UncertaintyItem,
} from '../types';

export function mapPnrStateToLifecycle(planStatus: string, pnr: PnrState): OperationLifecycle {
  if (planStatus === 'ROLLBACK_ACTIVE' || pnr === 'ROLLBACK_ACTIVE') return 'RECOVERING';
  if (pnr === 'COMPLETED_VERIFIED') return 'COMPLETED';
  if (pnr === 'COMPLETED_RTO_BREACHED') return 'FAILED';
  if (planStatus === 'EXECUTING') return 'IN_PROGRESS';
  if (pnr === 'PREFLIGHT_INVALID') return 'PLANNED';
  return 'READY';
}

export function mapPnrToHealth(pnr: PnrState): HealthSeverity {
  switch (pnr) {
    case 'FEASIBLE':
    case 'COMPLETED_VERIFIED':
      return 'NOMINAL';
    case 'AT_RISK_RECOVERABLE':
    case 'ROLLBACK_ACTIVE':
      return 'CAUTION';
    case 'PNR_BREACHED_TEMPORAL':
    case 'PNR_CROSSED_STRUCTURAL':
    case 'PREFLIGHT_INVALID':
    case 'COMPLETED_RTO_BREACHED':
      return 'CRITICAL';
    default:
      return 'UNKNOWN';
  }
}

function statusToHealth(status: AssessmentStatus | undefined): HealthSeverity {
  switch (status) {
    case 'SATISFIED':
      return 'NOMINAL';
    case 'VIOLATED':
      return 'CRITICAL';
    case 'UNKNOWN':
      return 'UNKNOWN';
    case 'NOT_APPLICABLE':
      return 'NOMINAL';
    default:
      return 'UNKNOWN';
  }
}

function formatWindowSummary(
  window: { earliestStartAt: string; latestFinishAt: string } | null | undefined,
): { label: string; capMinutes: number } {
  if (!window) {
    return { label: 'Execution window not set', capMinutes: 0 };
  }
  const start = new Date(window.earliestStartAt).getTime();
  const end = new Date(window.latestFinishAt).getTime();
  const mins = Number.isFinite(start) && Number.isFinite(end) && end > start
    ? Math.round((end - start) / 60000)
    : 0;
  return {
    label: mins > 0 ? `${mins}m execution window` : `${window.earliestStartAt} → ${window.latestFinishAt}`,
    capMinutes: mins,
  };
}

function formatObservationValue(val: BackendObservationValue): string {
  if (val.type === 'BOOLEAN') return val.value ? 'VERIFIED (true)' : 'FAILED (false)';
  if (val.type === 'NUMBER') return `${val.value}${val.unit ? ` ${val.unit}` : ''}`;
  if (val.type === 'STRING') return val.value;
  return `UNKNOWN: ${val.reason}`;
}

export function coreBundleToOperationRecord(
  bundle: CoreOperationResponse,
  history?: CoreOperationHistoryResponse | null,
): OperationRecord {
  const {
    operation,
    aggregate,
    transitionEvents,
    meta,
    safetyConfig,
    observations = [],
    latestAssessment,
    latestDecision,
    latestAuthorization,
    authorizationStatus = 'NONE',
    revocations = [],
    assessmentIsCurrent = false,
  } = bundle;

  const taskById = new Map((aggregate?.tasks ?? []).map((t) => [t.id, t]));
  const depthMemo = new Map<string, number>();
  const getDepth = (id: string, stack = new Set<string>()): number => {
    if (depthMemo.has(id)) return depthMemo.get(id)!;
    if (stack.has(id)) return 0;
    const t = taskById.get(id);
    if (!t || t.dependencies.length === 0) {
      depthMemo.set(id, 0);
      return 0;
    }
    const nextStack = new Set(stack);
    nextStack.add(id);
    const maxPred = Math.max(
      ...t.dependencies.map((d) => getDepth(d.predecessorTaskId, nextStack) + 1),
    );
    depthMemo.set(id, maxPred);
    return maxPred;
  };

  const tasks: OperationTaskDetail[] = (aggregate?.tasks ?? []).map((t) => {
    const tier = getDepth(t.id) + 1;
    return {
      key: t.id,
      summary: t.name,
      stageId: `stage-${tier}`,
      stageName: `Stage ${tier}`,
      phase: 'CUTOVER',
      team: t.requiredResources.map((r) => r.resourceId).join(', ') || 'Engineering',
      assignee:
        t.requiredResources.map((r) => `${r.resourceId} (${r.requiredUnits}u)`).join(', ') ||
        'Unassigned',
      assigneeRole: 'Resource Requirement',
      status:
        t.lifecycle === 'COMPLETED'
          ? 'COMPLETED'
          : t.lifecycle === 'IN_PROGRESS'
            ? 'IN_PROGRESS'
            : t.lifecycle === 'BLOCKED'
              ? 'BLOCKED'
              : t.lifecycle === 'FAILED'
                ? 'FAILED'
                : t.lifecycle === 'READY'
                  ? 'READY'
                  : 'NOT_STARTED',
      plannedMinutes: t.duration?.expectedMinutes ?? 0,
      predecessors: t.dependencies.map((d) => d.predecessorTaskId),
      reversibility: t.reversibility === 'UNKNOWN' ? 'COMPENSATABLE' : t.reversibility,
      consumesRto: true,
      constraints: t.description ? [t.description] : [],
      canCompleteWithoutNextStageAuth: false,
    };
  });

  const stageGroups = new Map<string, OperationTaskDetail[]>();
  tasks.forEach((t) => {
    const arr = stageGroups.get(t.stageId) ?? [];
    arr.push(t);
    stageGroups.set(t.stageId, arr);
  });

  const stages: DeploymentStage[] = Array.from(stageGroups.entries())
    .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
    .map(([stageId, groupTasks], idx) => {
      const hasBlockedOrFailed = groupTasks.some(
        (t) => t.status === 'BLOCKED' || t.status === 'FAILED',
      );
      const hasActive = groupTasks.some((t) => t.status === 'IN_PROGRESS');
      const allDone = groupTasks.every((t) => t.status === 'COMPLETED');
      return {
        id: stageId,
        order: idx + 1,
        name: `Stage ${idx + 1}`,
        targetGroup: groupTasks.map((t) => t.summary).join(' · '),
        status: hasBlockedOrFailed
          ? 'BLOCKED'
          : allDone
            ? 'COMPLETED'
            : hasActive
              ? 'IN_PROGRESS'
              : 'PENDING',
        prerequisites: groupTasks.flatMap((t) => t.predecessors),
        verificationStatus: hasBlockedOrFailed
          ? 'ATTENTION_REQUIRED'
          : allDone
            ? 'VERIFIED'
            : 'UNVERIFIED',
        taskKeys: groupTasks.map((t) => t.key),
      };
    });

  const missingInfo: string[] = [];
  if (!aggregate) {
    missingInfo.push('Execution tasks and recovery paths have not been configured yet.');
  } else {
    if (aggregate.tasks.length === 0) missingInfo.push('No operational tasks configured.');
    if (aggregate.recoveryPaths.length === 0) missingInfo.push('No recovery paths configured.');
  }
  if (!latestAssessment) {
    missingInfo.push('Run an operational assessment to evaluate Feasibility, Safety, and Recoverability.');
  } else if (!assessmentIsCurrent) {
    missingInfo.push('Configuration or safety changed since the last assessment — re-evaluation required.');
  }
  observations.forEach((obs) => {
    if (obs.observation.value.type === 'UNKNOWN') {
      missingInfo.push(`${obs.observation.subject}: ${obs.observation.value.reason}`);
    }
  });

  const dimByType = new Map<AssessmentDimension, BackendDimensionAssessment>(
    (latestAssessment?.dimensions ?? []).map((d) => [d.dimension, d]),
  );

  const buildDimensionPanel = (
    dim: AssessmentDimension,
    fallbackHeadline: string,
  ): DimensionPanelData => {
    const backendDim = dimByType.get(dim);
    if (!backendDim) {
      return {
        dimension: dim,
        status: 'UNKNOWN',
        health: 'UNKNOWN',
        determinationHeadline: fallbackHeadline,
        keyReasoning: ['No backend assessment recorded for this operation version yet.'],
        blockingConditions: ['Assessment pending evaluation.'],
        assumptions: [],
        uncertainties: [],
        requiredActions: ['Run Evaluate Operation from the Assessment workspace.'],
        supportingEvidenceIds: [],
        detailedReasoning: 'Deterministic backend evaluation has not been executed yet.',
      };
    }

    const unknownObs = observations.filter((o) => o.observation.value.type === 'UNKNOWN');
    const uncertainties: UncertaintyItem[] =
      backendDim.status === 'UNKNOWN'
        ? unknownObs.map((o) => ({
            id: `unc-${o.id}`,
            level: 'CRITICAL',
            dimension: dim,
            whatIsUnknown:
              o.observation.value.type === 'UNKNOWN'
                ? o.observation.value.reason
                : o.observation.subject,
            whyItMatters: `Impacts claim subject "${o.observation.subject}" without verified evidence.`,
            evidenceQuality: 'MISSING',
            howToReduce: `Record verified validation evidence for "${o.observation.subject}" or supersede observation.`,
            blocksExecution: true,
          }))
        : [];

    const blockingFindings = backendDim.findings
      .filter((f) => f.status === 'VIOLATED' || f.status === 'UNKNOWN')
      .map((f) => f.message);

    return {
      dimension: dim,
      status: backendDim.status,
      health: statusToHealth(backendDim.status),
      determinationHeadline:
        backendDim.findings[0]?.message ?? backendDim.explanation,
      keyReasoning: [
        backendDim.explanation,
        ...backendDim.findings.map((f) => `[${f.status}] ${f.code}: ${f.message}`),
      ],
      blockingConditions: blockingFindings,
      assumptions: [],
      uncertainties,
      requiredActions:
        backendDim.status !== 'SATISFIED'
          ? ['Resolve blocking or unknown findings and re-evaluate before authorization.']
          : [],
      supportingEvidenceIds: Array.from(
        new Set(backendDim.findings.flatMap((f) => f.evidenceObservationIds)),
      ),
      detailedReasoning: backendDim.explanation,
    };
  };

  const dimensions: DimensionPanelData[] = [
    buildDimensionPanel(
      'FEASIBILITY',
      aggregate && aggregate.tasks.length > 0
        ? 'Tasks configured — run evaluation to verify dependencies, resources, and execution window.'
        : 'No operational tasks configured yet.',
    ),
    buildDimensionPanel(
      'SAFETY',
      safetyConfig && safetyConfig.requirements.length > 0
        ? 'Safety requirements defined — run evaluation against latest observations.'
        : 'No explicit safety requirements defined yet.',
    ),
    buildDimensionPanel(
      'RECOVERABILITY',
      aggregate && aggregate.recoveryPaths.length > 0
        ? `${aggregate.recoveryPaths.length} recovery path(s) configured — run evaluation to verify prerequisites and recovery window.`
        : 'No recovery paths configured yet.',
    ),
  ];

  const mappedAuthStatus: AuthorizationValidity =
    authorizationStatus === 'ACTIVE'
      ? 'AUTHORIZED_ACTIVE'
      : authorizationStatus === 'STALE'
        ? 'INVALIDATED_BY_CHANGE'
        : authorizationStatus === 'REVOKED'
          ? 'REVOKED'
          : latestDecision?.outcome === 'DENY'
            ? 'REJECTED'
            : 'PENDING_APPROVAL';

  const latestRevocation = revocations[revocations.length - 1] ?? null;

  const safetyFindings = dimByType.get('SAFETY')?.findings ?? [];
  const conditions: OperationCondition[] = (safetyConfig?.requirements ?? []).map((req) => {
    const reqChecks = (safetyConfig?.checks ?? []).filter((c) => c.requirementId === req.id);
    const reqClaimIds = new Set(reqChecks.flatMap((c) => c.requiredClaimAssessmentIds));
    const evaluatedFinding = safetyFindings.find(
      (f) =>
        f.message.startsWith(`${req.name}:`) ||
        f.claimAssessmentIds.some((id) => reqClaimIds.has(id)),
    );
    const evalStatus = evaluatedFinding?.status;
    const hasUnknown =
      evalStatus !== undefined ? evalStatus === 'UNKNOWN' : reqChecks.some((c) => c.status === 'UNKNOWN');
    const hasViolated =
      evalStatus !== undefined ? evalStatus === 'VIOLATED' : reqChecks.some((c) => c.status === 'VIOLATED');
    return {
      id: req.id,
      kind: req.category === 'PREFLIGHT' ? 'PREREQUISITE' : 'RISK_CONDITION',
      title: req.name,
      description: req.description,
      status: hasViolated ? 'VIOLATED' : hasUnknown ? 'UNKNOWN' : 'SATISFIED',
      mustHoldDuringExecution: true,
      owner: meta?.createdBy ?? 'Engineering Operations Lead',
      provenance: 'SYSTEM_OBSERVED',
      lastVerifiedAt: latestAssessment?.evaluatedAt ?? null,
      affectedStages: [],
    };
  });

  const signals: OperationalSignal[] = observations.map((rec) => {
    const isUnknown = rec.observation.value.type === 'UNKNOWN';
    const isHuman = rec.source.type === 'HUMAN';
    return {
      id: rec.id,
      operationId: operation.id,
      source: `${rec.source.name} (${rec.recordedBy})`,
      sourceKind: isHuman ? 'ENGINEER_REPORT' : 'JIRA_ISSUE',
      provenance: isHuman ? 'HUMAN_REPORTED' : 'SYSTEM_OBSERVED',
      reliability: isUnknown
        ? 'REQUIRES_VALIDATION'
        : isHuman
          ? 'VERIFIED_HUMAN'
          : 'AUTHORITATIVE',
      timestamp: rec.observation.observedAt,
      affectedEntity: `${rec.observation.reference.entityType}:${rec.observation.reference.entityId} (${rec.observation.subject})`,
      summary: formatObservationValue(rec.observation.value),
      operationalImpact: isUnknown
        ? 'Insufficient validation evidence — forces affected safety/recovery checks to UNKNOWN and decision to DEFER.'
        : 'Provides deterministic evidence for matching operational claims.',
    };
  });

  const interventions: InterventionRecord[] = [];
  if (latestDecision && latestDecision.outcome !== 'PERMIT') {
    const unknownSignals = observations.filter((o) => o.observation.value.type === 'UNKNOWN');
    const directTaskIds = new Set(
      unknownSignals
        .filter((o) => o.observation.reference.entityType === 'TASK')
        .map((o) => o.observation.reference.entityId),
    );
    const impactedTaskIds = new Set(directTaskIds);
    // Walk downstream tasks transitively impacted by affected tasks
    let added = true;
    while (added && directTaskIds.size > 0) {
      added = false;
      for (const t of tasks) {
        if (!impactedTaskIds.has(t.key) && t.predecessors.some((p) => impactedTaskIds.has(p))) {
          impactedTaskIds.add(t.key);
          added = true;
        }
      }
    }
    const impactedTasksList =
      impactedTaskIds.size > 0 ? Array.from(impactedTaskIds) : tasks.map((t) => t.key);
    const impactedStagesList =
      impactedTaskIds.size > 0
        ? stages
            .filter((s) => s.taskKeys.some((tk) => impactedTaskIds.has(tk)))
            .map((s) => s.name)
        : stages.map((s) => s.name);

    interventions.push({
      id: `int-dec-${latestDecision.id}`,
      operationId: operation.id,
      operationCode: `OP-${operation.id.slice(0, 8).toUpperCase()}`,
      operationName: operation.name,
      title:
        latestDecision.outcome === 'DEFER'
          ? 'Decision DEFER: Unvalidated operational evidence requires review'
          : 'Decision DENY: Blocking safety or feasibility violation detected',
      severity: latestDecision.outcome === 'DENY' ? 'CRITICAL' : 'HIGH',
      category:
        unknownSignals.length > 0 ? 'UNVALIDATED_EVIDENCE' : 'SAFETY_CONCERN',
      observedFacts: [
        latestDecision.explanation,
        ...unknownSignals.map((u) =>
          u.observation.value.type === 'UNKNOWN'
            ? `${u.observation.subject}: ${u.observation.value.reason}`
            : u.observation.subject,
        ),
      ],
      operationalInterpretation:
        unknownSignals.length > 0
          ? 'Absence of validation evidence establishes an UNKNOWN boundary, not proven incompatibility. Execution must not proceed blindly.'
          : 'Deterministic evaluator detected a blocking constraint across Feasibility, Safety, or Recoverability.',
      affectedEntities: {
        stages: impactedStagesList,
        tasks: impactedTasksList,
        systems: operation.scope.included,
        dependencies: Array.from(directTaskIds),
      },
      consequenceOfInaction:
        'Proceeding without clearing or mitigating the condition violates operational assurance guardrails.',
      requiredAction:
        unknownSignals.length > 0
          ? 'Record validated verification evidence or pause/recover affected stage prior to re-authorization.'
          : 'Resolve violating conditions and re-run Assessment.',
      responsibleRole: 'OPS_LEAD',
      responsibleOwner: meta?.createdBy ?? 'Engineering Operations Lead',
      provenance: unknownSignals.length > 0 ? 'HUMAN_REPORTED' : 'SYSTEM_OBSERVED',
      detectedAt: latestDecision.decidedAt,
      timeSensitivity: 'Immediate review required prior to progression',
      proximityToPnr:
        tasks.some((t) => t.reversibility === 'IRREVERSIBLE')
          ? 'Contains irreversible tasks'
          : 'Pre-PNR recovery available',
      acknowledgedBy: null,
      acknowledgedAt: null,
      resolved: false,
    });
  }

  if (authorizationStatus === 'STALE' || authorizationStatus === 'REVOKED') {
    interventions.push({
      id: `int-auth-${operation.id}`,
      operationId: operation.id,
      operationCode: `OP-${operation.id.slice(0, 8).toUpperCase()}`,
      operationName: operation.name,
      title:
        authorizationStatus === 'REVOKED'
          ? 'Operational Authorization Revoked'
          : 'Authorization Invalidated by Configuration or State Change',
      severity: 'HIGH',
      category: 'APPROVAL_INVALIDATED',
      observedFacts: [
        latestRevocation
          ? `Revoked by ${latestRevocation.actorId}: ${latestRevocation.reason}`
          : 'Operation version, task aggregate, or safety configuration changed after last authorization.',
      ],
      operationalInterpretation:
        'Previous sign-off no longer governs the current operational state under Separation of Duties.',
      affectedEntities: {
        stages: [],
        tasks: [],
        systems: [],
        dependencies: [],
      },
      consequenceOfInaction: 'Execution readiness transitions remain gated until re-authorized.',
      requiredAction: 'Re-evaluate current version and obtain independent Operational Approver sign-off.',
      responsibleRole: 'APPROVER',
      responsibleOwner: 'Independent Operational Approver',
      provenance: 'SYSTEM_OBSERVED',
      detectedAt: latestRevocation?.revokedAt ?? operation.updatedAt,
      timeSensitivity: 'Blocks execution progression',
      proximityToPnr: 'Authorization Gate',
      acknowledgedBy: null,
      acknowledgedAt: null,
      resolved: false,
    });
  }

  const evidenceRecords: EvidenceRecord[] = [
    ...transitionEvents.map((ev) => ({
      id: `tr-${ev.id}`,
      operationId: ev.operationId,
      category: 'DECISION_RECORD' as const,
      title: `Lifecycle Transition: ${ev.from} → ${ev.to}`,
      detail: ev.reason,
      provenance: 'SYSTEM_OBSERVED' as const,
      source: 'Operation Lifecycle Log',
      actor: ev.actorId,
      timestamp: ev.transitionedAt,
      operationVersion: ev.resultingStateVersion,
      linkedEntity: operation.id,
    })),
    ...(history?.aggregateHistory ?? []).map((agg) => ({
      id: `agg-v${agg.aggregateVersion}`,
      operationId: operation.id,
      category: 'CONFIGURATION_HISTORY' as const,
      title: `Configuration Snapshot v${agg.aggregateVersion}`,
      detail: `${agg.tasks.length} task(s), ${agg.recoveryPaths.length} recovery path(s), ${agg.prerequisiteChecks.length} prerequisite check(s).`,
      provenance: 'SYSTEM_OBSERVED' as const,
      source: 'Configuration Versioning',
      actor: meta?.lastConfiguredBy ?? 'Authorized Operator',
      timestamp: operation.updatedAt,
      operationVersion: operation.stateVersion,
      linkedEntity: operation.id,
    })),
    ...observations.map((obs) => ({
      id: `obs-${obs.id}`,
      operationId: operation.id,
      category: 'ASSESSMENT_EVIDENCE' as const,
      title: `Observation (${obs.observation.subject}): ${formatObservationValue(obs.observation.value)}`,
      detail: `${obs.source.name} [${obs.source.type}] · Target ${obs.observation.reference.entityType}:${obs.observation.reference.entityId}`,
      provenance:
        obs.source.type === 'HUMAN'
          ? ('HUMAN_REPORTED' as const)
          : ('SYSTEM_OBSERVED' as const),
      source: obs.source.name,
      actor: obs.recordedBy,
      timestamp: obs.observation.observedAt,
      operationVersion: operation.stateVersion,
      linkedEntity: obs.observation.reference.entityId,
    })),
    ...(latestDecision
      ? [
          {
            id: `dec-${latestDecision.id}`,
            operationId: operation.id,
            category: 'DECISION_RECORD' as const,
            title: `Deterministic Decision: ${latestDecision.outcome}`,
            detail: latestDecision.explanation,
            provenance: 'INFERRED' as const,
            source: 'Deterministic Assurance Engine',
            actor: 'PointZero Assurance Engine',
            timestamp: latestDecision.decidedAt,
            operationVersion: latestDecision.operationStateVersion,
            linkedEntity: latestDecision.assessmentId,
          },
        ]
      : []),
    ...(latestAuthorization
      ? [
          {
            id: `auth-${latestAuthorization.id}`,
            operationId: operation.id,
            category: 'DECISION_RECORD' as const,
            title: `Authorization (${authorizationStatus}): ${latestAuthorization.outcome}`,
            detail: latestAuthorization.explanation,
            provenance: 'HUMAN_REPORTED' as const,
            source: 'Operational Approver Registry',
            actor: latestAuthorization.actorId,
            timestamp: latestAuthorization.authorizedAt,
            operationVersion: latestAuthorization.operationStateVersion,
            linkedEntity: latestAuthorization.decisionId,
          },
        ]
      : []),
    ...revocations.map((rv) => ({
      id: `rev-${rv.id}`,
      operationId: operation.id,
      category: 'DECISION_RECORD' as const,
      title: 'Authorization Revoked',
      detail: rv.reason,
      provenance: 'SYSTEM_OBSERVED' as const,
      source: 'Authorization Ledger',
      actor: rv.actorId,
      timestamp: rv.revokedAt,
      operationVersion: rv.operationStateVersion,
      linkedEntity: rv.authorizationId,
    })),
    ...(bundle.ledgerVerification?.events ?? []).map((le) => ({
      id: `ledger-${le.id}`,
      operationId: operation.id,
      category: 'EXECUTION_HISTORY' as const,
      title: `Ledger Event: ${le.eventType}`,
      detail: le.payloadJson,
      provenance: 'SYSTEM_OBSERVED' as const,
      source: 'SHA-256 Assurance Ledger',
      actor: le.actorId,
      timestamp: new Date(le.createdAtMs).toISOString(),
      operationVersion: le.operationStateVersion,
      linkedEntity: operation.id,
      hashSnippet: le.entryHash.slice(0, 14),
    })),
  ];

  const feasibilityStatus = dimByType.get('FEASIBILITY')?.status ?? 'UNKNOWN';
  const safetyStatus = dimByType.get('SAFETY')?.status ?? 'UNKNOWN';
  const recoverabilityStatus = dimByType.get('RECOVERABILITY')?.status ?? 'UNKNOWN';

  const overallHealth: HealthSeverity =
    latestDecision?.outcome === 'DENY' ||
    feasibilityStatus === 'VIOLATED' ||
    safetyStatus === 'VIOLATED' ||
    recoverabilityStatus === 'VIOLATED'
      ? 'CRITICAL'
      : latestDecision?.outcome === 'DEFER' ||
          authorizationStatus === 'REVOKED' ||
          authorizationStatus === 'STALE'
        ? 'CAUTION'
        : latestDecision?.outcome === 'PERMIT' && authorizationStatus === 'ACTIVE'
          ? 'NOMINAL'
          : 'UNKNOWN';

  const windowInfo = formatWindowSummary(meta?.window);

  return {
    id: operation.id,
    code: `OP-${operation.id.slice(0, 8).toUpperCase()}`,
    name: operation.name,
    category: 'INFRASTRUCTURE_CHANGE',
    objective: operation.description,
    expectedOutcome: operation.outcome.description,
    successCriteria: operation.outcome.successCriteria,
    scopeIncluded: operation.scope.included,
    scopeExcluded: operation.scope.excluded,
    owner: meta?.createdBy ?? 'Engineering Operations Lead',
    ownerTeam: 'Engineering Operations',
    approver:
      latestAuthorization?.actorId ?? 'Independent Operational Approver',
    teams: Array.from(
      new Set(tasks.map((t) => t.team).filter(Boolean)),
    ),
    systemsAndComponents: operation.scope.included,
    jiraProjectKey: meta?.jiraProjectKey ?? 'CORE',
    linkedJiraKeys: meta?.linkedJiraKeys ?? [],
    lifecycle: operation.lifecycle,
    health: {
      overall: overallHealth,
      feasibility: statusToHealth(feasibilityStatus),
      safety: statusToHealth(safetyStatus),
      recoverability: statusToHealth(recoverabilityStatus),
      execution:
        operation.lifecycle === 'FAILED'
          ? 'CRITICAL'
          : operation.lifecycle === 'PAUSED' || operation.lifecycle === 'RECOVERING'
            ? 'CAUTION'
            : operation.lifecycle === 'IN_PROGRESS' || operation.lifecycle === 'COMPLETED'
              ? 'NOMINAL'
              : 'UNKNOWN',
      authorization:
        authorizationStatus === 'ACTIVE'
          ? 'NOMINAL'
          : authorizationStatus === 'REVOKED' || authorizationStatus === 'STALE'
            ? 'CRITICAL'
            : 'CAUTION',
      evidenceCompleteness:
        observations.some((o) => o.observation.value.type === 'UNKNOWN')
          ? 'CAUTION'
          : observations.length > 0
            ? 'NOMINAL'
            : 'UNKNOWN',
    },
    stateVersion: operation.stateVersion,
    aggregateVersion: aggregate?.aggregateVersion ?? 0,
    createdAt: operation.createdAt,
    updatedAt: operation.updatedAt,
    scheduledWindow: windowInfo.label,
    rtoBudgetMinutes:
      aggregate?.recoveryPaths.reduce(
        (max, rp) => Math.max(max, rp.maximumDurationMinutes ?? 0),
        0,
      ) ?? 0,
    windowCapMinutes: windowInfo.capMinutes,
    mostImportantConcern:
      interventions[0]?.title ?? missingInfo[0] ?? null,
    readinessSummary: latestDecision
      ? `${latestDecision.outcome}: ${latestDecision.explanation}`
      : `Core Operation at lifecycle ${operation.lifecycle} (state v${operation.stateVersion}, config v${aggregate?.aggregateVersion ?? 0}).`,
    authorization: {
      status: mappedAuthStatus,
      approverName: latestAuthorization?.actorId ?? null,
      approverRole: 'Independent Operational Approver',
      authorizedAt: latestAuthorization?.authorizedAt ?? null,
      authorizedVersion: latestAuthorization?.operationStateVersion ?? null,
      currentVersion: operation.stateVersion,
      invalidationReason:
        authorizationStatus === 'REVOKED'
          ? latestRevocation?.reason ?? 'Revoked due to changing operational conditions.'
          : authorizationStatus === 'STALE'
            ? 'Configuration, safety rules, or state version updated since authorization.'
            : null,
      separationOfDutiesNote:
        'Strict Separation of Duties enforced in backend: creator, task/recovery configurer, and safety author cannot self-authorize.',
    },
    assessmentMeta: {
      assessedVersion: bundle.decisionRecord?.stateVersion ?? operation.stateVersion,
      lastAssessedAt: latestAssessment?.evaluatedAt ?? operation.updatedAt,
      validForCurrentVersion: assessmentIsCurrent,
      reassessmentRequired: Boolean(latestAssessment && !assessmentIsCurrent),
      overallStatus: latestAssessment?.status ?? 'UNKNOWN',
      overallDetermination: latestDecision
        ? `Decision ${latestDecision.outcome} (${latestAssessment?.status ?? 'UNKNOWN'}) — ${latestDecision.explanation}`
        : 'Not yet evaluated. Run Evaluate Operation to compute Feasibility, Safety, and Recoverability.',
      dimensions,
    },
    stages,
    tasks,
    conditions,
    interventions,
    recoveryPosition: {
      currentPosition:
        operation.lifecycle === 'RECOVERING'
          ? 'Active recovery in progress.'
          : aggregate && aggregate.recoveryPaths.length > 0
            ? `${aggregate.recoveryPaths.length} recovery path(s) configured (config v${aggregate.aggregateVersion}).`
            : 'No recovery paths configured.',
      viabilitySummary:
        recoverabilityStatus === 'SATISFIED'
          ? 'Deterministic Recoverability assessment: SATISFIED.'
          : recoverabilityStatus === 'VIOLATED'
            ? 'Deterministic Recoverability assessment: VIOLATED — inspect blocking prerequisites.'
            : 'Run Assessment to verify recovery prerequisites and timing bounds.',
      pnrAwareness:
        tasks.some((t) => t.reversibility === 'IRREVERSIBLE')
          ? `Contains IRREVERSIBLE tasks: ${tasks
              .filter((t) => t.reversibility === 'IRREVERSIBLE')
              .map((t) => t.key)
              .join(', ')}`
          : 'All configured tasks are reversible or compensatable.',
      narrowingWindowWarning: null,
      options: (aggregate?.recoveryPaths ?? []).map((rp) => ({
        id: rp.id,
        name: rp.name,
        applicableStages: [rp.trigger.type],
        viability:
          recoverabilityStatus === 'VIOLATED'
            ? 'UNAVAILABLE'
            : recoverabilityStatus === 'UNKNOWN'
              ? 'DEGRADED'
              : 'VIABLE',
        reversibilityClass: 'COMPENSATABLE',
        estimatedDurationMin: rp.durationEstimate?.expectedMinutes ?? 0,
        maxAllowedDurationMin: rp.maximumDurationMinutes ?? 0,
        pnrCondition: rp.trigger.description,
        prerequisites: rp.prerequisites.map((p) => {
          const check = (aggregate?.prerequisiteChecks ?? []).find(
            (c) => c.recoveryPathId === rp.id && c.prerequisiteId === p.id,
          );
          return {
            id: p.id,
            label: p.description,
            status: check?.status ?? 'UNKNOWN',
            evidenceNote: check?.explanation ?? 'No prerequisite check recorded.',
          };
        }),
        consequences: rp.outcome.acceptableStateCriteria,
        constraints: [],
        requiresApprovalFrom: 'Independent Operational Approver',
      })),
      history: [],
    },
    signals,
    evidence: evidenceRecords,
    milestones: [],
    criticalDependencies: tasks.flatMap((t) =>
      t.predecessors.map((pred) => ({
        id: `${pred}->${t.key}`,
        from: taskById.get(pred)?.name ?? pred,
        to: t.summary,
        impact: `${t.summary} requires completion of ${pred}`,
        status:
          taskById.get(pred)?.lifecycle === 'FAILED' || taskById.get(pred)?.lifecycle === 'BLOCKED'
            ? ('BLOCKED' as const)
            : taskById.get(pred)?.lifecycle === 'COMPLETED'
              ? ('SATISFIED' as const)
              : ('AT_RISK' as const),
      })),
    ),
    missingInformation: missingInfo,
    coreBundle: bundle,
    sourceKind: 'CORE_BACKEND',
  };
}

export function backendOperationToRecord(
  operation: BackendOperation,
  aggregate: BackendOperationAggregate | null,
  transitionEvents: BackendTransitionEvent[],
  history?: CoreOperationHistoryResponse | null,
): OperationRecord {
  return coreBundleToOperationRecord(
    {
      operation,
      aggregate,
      transitionEvents,
    },
    history,
  );
}

export function planBundleToOperationRecord(
  bundle: LoadedPlanBundle,
  audit?: OperationRecord['cutoverAudit']
): OperationRecord {
  const { plan, evaluation, tasks } = bundle;
  const pnr = evaluation.status;
  const lifecycle = mapPnrStateToLifecycle(plan.status, pnr);
  const overallHealth = mapPnrToHealth(pnr);
  const rcps = evaluation.rcps;
  const rb = evaluation.rollback;

  const feasibilityStatus: AssessmentStatus = evaluation.cyclePath?.length
    ? 'VIOLATED'
    : rcps && rcps.windowFeasible && rcps.rtoFeasible
      ? 'SATISFIED'
      : rcps
        ? 'VIOLATED'
        : 'UNKNOWN';

  const recoverabilityStatus: AssessmentStatus = !rb
    ? 'UNKNOWN'
    : rb.structuralPnrCrossed || !rb.rollbackPossible
      ? 'VIOLATED'
      : rb.abortDecisionMargin !== null && rb.abortDecisionMargin < 0
        ? 'VIOLATED'
        : 'SATISFIED';

  const stagesMap = new Map<string, OperationTaskDetail[]>();
  const opTasks: OperationTaskDetail[] = tasks.map((t) => {
    const detail: OperationTaskDetail = {
      key: t.key,
      jiraIssueKey: t.key,
      jiraStatus: t.status,
      summary: t.summary,
      stageId: t.phase,
      stageName: t.phase,
      phase: t.phase,
      team: bundle.resourceMode === 'JIRA_ASSIGNEE' ? 'Jira Assignee' : 'Role Capacity',
      assignee: t.ownerName ?? 'Unassigned',
      assigneeRole: t.ownerName ?? 'Responder',
      status:
        t.status === 'DONE'
          ? 'COMPLETED'
          : t.status === 'IN_PROGRESS'
            ? 'IN_PROGRESS'
            : 'NOT_STARTED',
      plannedMinutes: t.plannedMinutes,
      actualMinutes:
        t.actualStartMin != null && t.actualEndMin != null
          ? t.actualEndMin - t.actualStartMin
          : null,
      reportedSlipMinutes: t.reportedSlipMin,
      predecessors: t.predecessors,
      reversibility: t.reversibility,
      consumesRto: t.consumesRto,
      constraints: t.reversibility === 'IRREVERSIBLE' ? ['IRREVERSIBLE — Structural PNR'] : [],
      canCompleteWithoutNextStageAuth: false,
    };
    const arr = stagesMap.get(t.phase) ?? [];
    arr.push(detail);
    stagesMap.set(t.phase, arr);
    return detail;
  });

  const phaseOrder = ['PREFLIGHT', 'CUTOVER', 'VALIDATE', 'GO_LIVE', 'POST_LIVE', 'ROLLBACK'];
  const stages = phaseOrder
    .filter((p) => stagesMap.has(p))
    .map((p, idx) => {
      const stTasks = stagesMap.get(p) ?? [];
      const allDone = stTasks.length > 0 && stTasks.every((t) => t.status === 'COMPLETED');
      const anyActive = stTasks.some((t) => t.status === 'IN_PROGRESS');
      return {
        id: p,
        order: idx + 1,
        name: `${p.replace('_', ' ')} Phase`,
        targetGroup: `${stTasks.length} Jira issue(s)`,
        status: (allDone ? 'COMPLETED' : anyActive ? 'IN_PROGRESS' : 'PENDING') as
          | 'COMPLETED'
          | 'IN_PROGRESS'
          | 'PENDING',
        prerequisites: [],
        verificationStatus: (allDone ? 'VERIFIED' : 'UNVERIFIED') as 'VERIFIED' | 'UNVERIFIED',
        taskKeys: stTasks.map((t) => t.key),
      };
    });

  const interventions = [
    ...evaluation.resourceConflicts.map((c, idx) => ({
      id: `jira-conf-${idx}-${c.delayedTaskKey}`,
      operationId: plan.id,
      operationCode: plan.plan_slug.toUpperCase(),
      operationName: plan.name,
      title: `Responder Contention: ${c.ownerName ?? c.ownerId} (${c.blockingTaskKey} → ${c.delayedTaskKey})`,
      severity: 'HIGH' as const,
      category: 'DEPENDENCY_BLOCKER' as const,
      observedFacts: [
        `${c.ownerName ?? c.ownerId} is assigned to both ${c.blockingTaskKey} and ${c.delayedTaskKey}.`,
        `Serial-SGS RCPS schedules ${c.delayedTaskKey} +${c.taskWaitMinutes}m later (t=${c.precedenceReadyAt}m → t=${c.scheduledStartAt}m).`,
      ],
      operationalInterpretation: `Contention adds +${c.makespanImpactMinutes}m to projected makespan/outage.`,
      affectedEntities: {
        stages: [],
        tasks: [c.blockingTaskKey, c.delayedTaskKey],
        systems: [],
        dependencies: [`${c.blockingTaskKey} contends with ${c.delayedTaskKey}`],
      },
      consequenceOfInaction: `Projected window and RTO margin degrade by +${c.makespanImpactMinutes}m.`,
      requiredAction: `Reassign ${c.delayedTaskKey} in Execution > Responder Load Swimlanes.`,
      responsibleRole: 'OPS_LEAD' as const,
      responsibleOwner: c.ownerName ?? 'Jira Assignee',
      provenance: 'SYSTEM_OBSERVED' as const,
      detectedAt: new Date(plan.updated_at_ms).toISOString(),
      timeSensitivity: 'Impacts RCPS schedule',
      proximityToPnr:
        rb?.effectivePnrDeadline != null ? `PNR t=${rb.effectivePnrDeadline}m` : 'Evaluated by RCPS',
      acknowledgedBy: null,
      acknowledgedAt: null,
      resolved: false,
    })),
    ...evaluation.hygieneIssues.map((h, idx) => ({
      id: `jira-hyg-${idx}-${h.code}`,
      operationId: plan.id,
      operationCode: plan.plan_slug.toUpperCase(),
      operationName: plan.name,
      title: `${h.code}: ${h.message}`,
      severity: (h.severity === 'ERROR' ? 'CRITICAL' : 'MODERATE') as 'CRITICAL' | 'MODERATE',
      category: 'DEPENDENCY_BLOCKER' as const,
      observedFacts: [h.message],
      operationalInterpretation: 'Returned by PointZero backend preflight graph validator.',
      affectedEntities: {
        stages: [],
        tasks: h.taskKeys,
        systems: [],
        dependencies: h.taskKeys,
      },
      consequenceOfInaction: 'Cutover preflight remains blocked until resolved in Jira.',
      requiredAction: 'Resolve the flagged dependency or task metadata in Jira / Configuration.',
      responsibleRole: 'OPS_LEAD' as const,
      responsibleOwner: 'Jira Project Editor',
      provenance: 'SYSTEM_OBSERVED' as const,
      detectedAt: new Date(plan.updated_at_ms).toISOString(),
      timeSensitivity: 'Preflight gate',
      proximityToPnr: 'Pre-execution',
      acknowledgedBy: null,
      acknowledgedAt: null,
      resolved: false,
    })),
  ];

  const firstConcern =
    interventions[0]?.title ??
    (pnr !== 'FEASIBLE' && pnr !== 'COMPLETED_VERIFIED' ? evaluation.recommendation : null);

  return {
    id: plan.id,
    code: `PLAN · ${plan.plan_slug}`,
    name: plan.name,
    category: 'SOFTWARE_RELEASE',
    objective: `Cutover Plan "${plan.plan_slug}" in Jira project ${plan.project_key} (${plan.window_minutes}m window / ${plan.rto_minutes}m RTO).`,
    expectedOutcome: `Execute ${tasks.filter((t) => t.phase !== 'ROLLBACK').length} forward Jira task(s) within ${plan.window_minutes}m window and ${plan.rto_minutes}m RTO.`,
    successCriteria: [
      `RCPS makespan <= ${plan.window_minutes}m`,
      `RCPS outage <= ${plan.rto_minutes}m`,
      'SHA-256 execution chain verified',
    ],
    scopeIncluded: [`Jira Project ${plan.project_key}`, `${tasks.length} linked Jira issue(s)`],
    scopeExcluded: [],
    owner: bundle.liveSession?.startedByAccountId ?? `${plan.project_key} Project`,
    ownerTeam: plan.project_key,
    approver: 'Installation Operational Approvers',
    teams: [plan.project_key],
    systemsAndComponents: tasks.slice(0, 6).map((t) => t.key),
    jiraProjectKey: plan.project_key,
    linkedJiraKeys: tasks.map((t) => t.key),
    lifecycle,
    health: {
      overall: overallHealth,
      feasibility:
        feasibilityStatus === 'SATISFIED'
          ? 'NOMINAL'
          : feasibilityStatus === 'VIOLATED'
            ? 'CRITICAL'
            : 'UNKNOWN',
      safety: evaluation.cyclePath?.length ? 'CRITICAL' : 'UNKNOWN',
      recoverability:
        recoverabilityStatus === 'SATISFIED'
          ? 'NOMINAL'
          : recoverabilityStatus === 'VIOLATED'
            ? 'CRITICAL'
            : 'UNKNOWN',
      execution: bundle.liveSession?.active ? 'CAUTION' : overallHealth,
      authorization: 'UNKNOWN',
      evidenceCompleteness: audit?.verification.valid ? 'NOMINAL' : 'UNKNOWN',
    },
    stateVersion: 1,
    aggregateVersion: 1,
    createdAt: new Date(plan.updated_at_ms).toISOString(),
    updatedAt: new Date(plan.updated_at_ms).toISOString(),
    scheduledWindow: `${plan.window_minutes}m cap / ${plan.rto_minutes}m RTO`,
    rtoBudgetMinutes: plan.rto_minutes,
    windowCapMinutes: plan.window_minutes,
    mostImportantConcern: firstConcern,
    readinessSummary: evaluation.recommendation,
    authorization: {
      status: 'NOT_REQUESTED',
      approverName: null,
      approverRole: 'Not Tracked on Cutover Plans',
      authorizedAt: null,
      authorizedVersion: null,
      currentVersion: 1,
      invalidationReason: null,
      separationOfDutiesNote:
        'Cutover plans enforce Jira EDIT_ISSUES permissions; Core Operation approvals are governed separately.',
    },
    assessmentMeta: {
      assessedVersion: 1,
      lastAssessedAt: new Date().toISOString(),
      validForCurrentVersion: true,
      reassessmentRequired: false,
      overallStatus:
        feasibilityStatus === 'VIOLATED' || recoverabilityStatus === 'VIOLATED'
          ? 'VIOLATED'
          : 'UNKNOWN',
      overallDetermination: `${pnr}: ${evaluation.recommendation}`,
      dimensions: [
        {
          dimension: 'FEASIBILITY',
          status: feasibilityStatus,
          health:
            feasibilityStatus === 'SATISFIED'
              ? 'NOMINAL'
              : feasibilityStatus === 'VIOLATED'
                ? 'CRITICAL'
                : 'UNKNOWN',
          determinationHeadline: rcps
            ? `RCPS Makespan ${rcps.makespanEnd}m / ${plan.window_minutes}m cap · Outage ${rcps.outageDuration}m / ${plan.rto_minutes}m RTO.`
            : 'Schedule blocked by preflight errors.',
          keyReasoning: [
            evaluation.recommendation,
            ...evaluation.resourceConflicts.map(
              (c) =>
                `Contention: ${c.ownerName ?? c.ownerId} delays ${c.delayedTaskKey} by +${c.taskWaitMinutes}m.`
            ),
          ],
          blockingConditions: evaluation.hygieneIssues
            .filter((h) => h.severity === 'ERROR')
            .map((h) => h.message),
          assumptions: [`Resource scheduling mode: ${bundle.resourceMode}`],
          uncertainties: [],
          requiredActions:
            evaluation.resourceConflicts.length > 0
              ? ['Resolve responder double-booking in Execution > Responder Load Swimlanes.']
              : [],
          supportingEvidenceIds: [],
          detailedReasoning: 'Computed deterministically by Serial-SGS RCPS backend engine.',
        },
        {
          dimension: 'SAFETY',
          status: evaluation.cyclePath?.length ? 'VIOLATED' : 'UNKNOWN',
          health: evaluation.cyclePath?.length ? 'CRITICAL' : 'UNKNOWN',
          determinationHeadline: evaluation.cyclePath?.length
            ? `Circular Jira dependency cycle detected: ${evaluation.cyclePath.join(' → ')}`
            : 'Dependency graph valid; domain SafetyRequirement checks are not part of Cutover Plan evaluation.',
          keyReasoning: [
            evaluation.cyclePath?.length
              ? `Cycle path: ${evaluation.cyclePath.join(' → ')}`
              : 'No dependency cycles detected across Jira Blocks links.',
          ],
          blockingConditions: evaluation.cyclePath?.length ? ['Resolve circular Jira Blocks link.'] : [],
          assumptions: [],
          uncertainties: [],
          requiredActions: [],
          supportingEvidenceIds: [],
          detailedReasoning: 'Jira preflight checks do not establish domain safety.',
        },
        {
          dimension: 'RECOVERABILITY',
          status: recoverabilityStatus,
          health:
            recoverabilityStatus === 'SATISFIED'
              ? 'NOMINAL'
              : recoverabilityStatus === 'VIOLATED'
                ? 'CRITICAL'
                : 'UNKNOWN',
          determinationHeadline: !rb
            ? 'Unavailable until preflight errors are resolved.'
            : rb.structuralPnrCrossed
              ? `Structural PNR crossed by ${rb.irreversibleActiveKeys.join(', ')}.`
              : rb.effectivePnrDeadline !== null
                ? `Rollback viable (${rb.rollbackDuration}m) — Temporal PNR at t=${rb.effectivePnrDeadline}m.`
                : 'Rollback analysis evaluated.',
          keyReasoning: rb
            ? [
                `Active rollback tasks: ${rb.activeRollbackKeys.join(' → ') || 'None triggered yet'}`,
                `Forward restore: t=${rb.projectedForwardRestoration ?? '—'}m vs rollback: t=${rb.projectedRollbackRestoration ?? '—'}m`,
              ]
            : [],
          blockingConditions: rb?.structuralPnrCrossed
            ? [`Irreversible tasks active: ${rb.irreversibleActiveKeys.join(', ')}`]
            : [],
          assumptions: [],
          uncertainties: [],
          requiredActions: [],
          supportingEvidenceIds: [],
          detailedReasoning: 'Computed by Dual PNR evaluator in backend.',
        },
      ],
    },
    stages,
    tasks: opTasks,
    conditions: [],
    interventions,
    recoveryPosition: {
      currentPosition: !rb
        ? 'Recovery analysis blocked by preflight errors.'
        : rb.structuralPnrCrossed
          ? 'Structural PNR crossed — automated rollback disabled.'
          : 'Pre-PNR — compensating rollback remains available.',
      viabilitySummary: rb
        ? `Rollback duration ${rb.rollbackDuration}m (${rb.activeRollbackKeys.join(' → ') || 'None active'})`
        : 'Unavailable',
      pnrAwareness:
        rb?.effectivePnrDeadline != null
          ? `Effective Temporal PNR: t=${rb.effectivePnrDeadline}m`
          : 'Not computed',
      narrowingWindowWarning:
        rb && rb.abortDecisionMargin !== null && rb.abortDecisionMargin <= 20
          ? `Abort decision margin is ${rb.abortDecisionMargin}m.`
          : null,
      options: [],
      history: [],
    },
    signals: [],
    evidence: (bundle.events ?? []).map((ev) => ({
      id: ev.id,
      operationId: plan.id,
      category: 'EXECUTION_HISTORY',
      title: ev.event_type,
      detail: ev.payload_json,
      provenance: 'SYSTEM_OBSERVED',
      source: 'SHA-256 Execution Ledger',
      actor: ev.actor_account_id,
      timestamp: new Date(ev.created_at_ms).toISOString(),
      operationVersion: 1,
      linkedEntity: ev.issue_key ?? plan.plan_slug,
      hashSnippet: ev.entry_hash.slice(0, 14),
    })),
    milestones: [],
    criticalDependencies: [],
    missingInformation: [],
    cutoverBundle: bundle,
    cutoverAudit: audit,
    sourceKind: 'JIRA_PLAN',
  };
}
