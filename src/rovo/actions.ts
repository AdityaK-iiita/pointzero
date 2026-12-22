import { ensureMigrationsOnce } from '../db/migrations';
import { getOperationAggregate } from '../db/operation-aggregate-repository';
import { listCoreOperationMetas } from '../db/operation-assurance-repository';
import {
  getOperationById,
  listOperationTransitionEvents,
} from '../db/operation-repository';
import { assembleCoreOperationBundle } from '../core/reasoning/core-assurance-service';
import {
  getLiveSessionState,
  listPlans,
  PlanHeaderRow,
  verifyExecutionChain,
} from '../db/repository';
import { simulateTaskSlip } from '../engine/scheduler';
import { loadAndEvaluatePlan, LoadedPlanBundle } from '../jira/graphLoader';

interface RovoActionContext {
  installContext?: string;
  jira?: {
    projectKey?: string;
    issueKey?: string;
  };
}

interface BasePayload {
  operationId?: string;
  operationName?: string;
  planSlug?: string;
  projectKey?: string;
  currentTimeMin?: number | string;
  context?: RovoActionContext;
}

interface SimulateSlipPayload extends BasePayload {
  taskKey: string;
  delayMinutes: number | string;
}

function parseOptionalMinutes(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.min(43_200, Math.round(n)) : undefined;
}

function parseDelayMinutes(
  val: unknown
): { ok: true; value: number } | { ok: false; error: string } {
  if (val === undefined || val === null || val === '') {
    return { ok: false, error: 'delayMinutes is required and must be a non-negative number.' };
  }
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0 || n > 10_080) {
    return {
      ok: false,
      error: `Invalid delayMinutes "${String(val)}". Provide a value between 0 and 10,080 minutes.`,
    };
  }
  return { ok: true, value: Math.round(n) };
}

async function resolveTargetPlan(
  payload: BasePayload,
  context?: { installContext?: string },
): Promise<{
  plan: PlanHeaderRow | null;
  availablePlans: PlanHeaderRow[];
  errorMessage?: string;
}> {
  let plans: PlanHeaderRow[];
  await ensureMigrationsOnce();
  const installationAri = extractInstallContext(payload, context) ?? undefined;
  plans = await listPlans(undefined, installationAri);

  if (plans.length === 0) {
    return {
      plan: null,
      availablePlans: [],
      errorMessage:
        'No PointZero cutover plans found yet. Seed or create a plan in PointZero Cutover Engine first.',
    };
  }

  const requestedSlug = payload?.planSlug?.trim().toLowerCase();
  const explicitProject = payload?.projectKey?.trim().toUpperCase();
  const contextProject = payload?.context?.jira?.projectKey?.trim().toUpperCase();
  const effectiveProject = explicitProject || contextProject;

  if (requestedSlug) {
    const exactMatch =
      plans.find(
        (p) =>
          p.plan_slug.toLowerCase() === requestedSlug &&
          (!effectiveProject || p.project_key.toUpperCase() === effectiveProject)
      ) ??
      plans.find((p) => p.plan_slug.toLowerCase() === requestedSlug) ??
      plans.find(
        (p) =>
          p.plan_slug.toLowerCase().includes(requestedSlug) &&
          (!explicitProject || p.project_key.toUpperCase() === explicitProject)
      );

    if (!exactMatch) {
      return {
        plan: null,
        availablePlans: plans,
        errorMessage: `Cutover plan "${payload.planSlug}" was not found. Pick one of the available plan slugs.`,
      };
    }
    return { plan: exactMatch, availablePlans: plans };
  }

  if (explicitProject) {
    const projectMatch = plans.find(
      (p) => p.project_key.toUpperCase() === explicitProject
    );
    if (!projectMatch) {
      return {
        plan: null,
        availablePlans: plans,
        errorMessage: `No PointZero cutover plan found in project "${explicitProject}".`,
      };
    }
    return { plan: projectMatch, availablePlans: plans };
  }

  const contextMatch = contextProject
    ? plans.find((p) => p.project_key.toUpperCase() === contextProject)
    : undefined;

  return { plan: contextMatch ?? plans[0], availablePlans: plans };
}

function formatAvailablePlans(plans: PlanHeaderRow[]) {
  return plans.map((p) => ({
    planSlug: p.plan_slug,
    name: p.name,
    projectKey: p.project_key,
    status: p.status,
  }));
}

function resolveIssueKey(bundle: LoadedPlanBundle, rawKey: string): string | null {
  const trimmed = rawKey.trim().toUpperCase();
  if (!trimmed) return null;

  const direct = bundle.tasks.find((t) => t.key.toUpperCase() === trimmed);
  if (direct) return direct.key;

  // Allow template aliases like "T4" or "[T4]"
  const normalizedAlias = trimmed.replace(/^\[|\]$/g, '');
  const mapped = bundle.templateKeyMap[normalizedAlias];
  if (mapped) return mapped;

  const byPrefix = bundle.tasks.find((t) =>
    t.summary.toUpperCase().includes(`[${normalizedAlias}]`)
  );
  return byPrefix?.key ?? null;
}

function summarizeBundle(
  bundle: LoadedPlanBundle,
  currentTimeMin: number,
  liveSessionActive: boolean
) {
  const { plan, evaluation, resourceMode } = bundle;
  const rcps = evaluation.rcps;
  const cpm = evaluation.cpm;
  const rb = evaluation.rollback;

  return {
    planSlug: plan.plan_slug,
    planName: plan.name,
    projectKey: plan.project_key,
    planStatus: plan.status,
    liveSessionActive,
    evaluatedAtMinute: currentTimeMin,
    resourceMode,
    verdict: evaluation.status,
    recommendation: evaluation.recommendation,
    window: rcps
      ? {
          rcpsMakespanMin: rcps.makespanEnd,
          cpmUnconstrainedMin: cpm?.makespanEnd ?? null,
          contentionDelayMin: cpm ? rcps.makespanEnd - cpm.makespanEnd : 0,
          capMin: plan.window_minutes,
          marginMin: rcps.windowMargin,
          feasible: rcps.windowFeasible,
        }
      : null,
    rto: rcps
      ? {
          outageDurationMin: rcps.outageDuration,
          outageStartMin: rcps.outageStart,
          serviceUpMin: rcps.serviceUp,
          rtoCapMin: plan.rto_minutes,
          marginMin: rcps.rtoMargin,
          feasible: rcps.rtoFeasible,
        }
      : null,
    rollbackAndPnr: rb
      ? {
          structuralPnrCrossed: rb.structuralPnrCrossed,
          irreversibleActiveKeys: rb.irreversibleActiveKeys,
          rollbackPossible: rb.rollbackPossible,
          activeRollbackKeys: rb.activeRollbackKeys,
          rollbackDurationMin: rb.rollbackDuration,
          effectivePnrDeadlineMin: rb.effectivePnrDeadline,
          abortDecisionMarginMin: rb.abortDecisionMargin,
          projectedForwardRestoreMin: rb.projectedForwardRestoration,
          projectedRollbackRestoreMin: rb.projectedRollbackRestoration,
          rollbackFasterThanForward: rb.rollbackFasterThanForward,
        }
      : null,
    responderBottlenecks: evaluation.resourceConflicts.map((c) => ({
      responder: c.ownerName ?? c.ownerId,
      blockingTask: c.blockingTaskKey,
      delayedTask: c.delayedTaskKey,
      readyAtMin: c.precedenceReadyAt,
      scheduledStartMin: c.scheduledStartAt,
      waitMin: c.taskWaitMinutes,
      makespanImpactMin: c.makespanImpactMinutes,
    })),
    criticalPathKeys: rcps?.criticalPathKeys ?? [],
    hygieneIssues: evaluation.hygieneIssues,
    taskCount: bundle.tasks.length,
  };
}

function extractInstallContext(
  payload?: BasePayload,
  context?: { installContext?: string },
): string | null {
  const raw = context?.installContext ?? payload?.context?.installContext ?? '';
  return raw.trim() || null;
}

export async function getOperationAssuranceAction(
  payload: BasePayload = {},
  context?: { installContext?: string },
) {
  try {
    await ensureMigrationsOnce();
    const installationAri = extractInstallContext(payload, context);
    if (!installationAri) {
      return {
        error:
          'Installation identity context is required to query Core Operation assurance state.',
        operations: [],
      };
    }

    const metas = await listCoreOperationMetas(installationAri, 50);
    const projectFilter = payload?.projectKey?.trim().toUpperCase();
    const idFilter = payload?.operationId?.trim();
    const nameFilter = payload?.operationName?.trim().toLowerCase();

    const filteredMetas = metas.filter((m) => {
      if (idFilter && m.operationId !== idFilter) return false;
      if (projectFilter && m.jiraProjectKey?.toUpperCase() !== projectFilter) return false;
      return true;
    });

    const summaries = (
      await Promise.all(
        filteredMetas.map(async (meta) => {
          const op = await getOperationById(meta.operationId, installationAri);
          if (!op) return null;
          if (nameFilter && !op.name.toLowerCase().includes(nameFilter)) return null;
          const [aggregate, transitionEvents] = await Promise.all([
            getOperationAggregate(op.id, installationAri),
            listOperationTransitionEvents(op.id, installationAri),
          ]);
          const bundle = await assembleCoreOperationBundle({
            operation: op,
            aggregate,
            transitionEvents,
            installationAri,
          });
          return {
            operationId: op.id,
            name: op.name,
            lifecycle: op.lifecycle,
            stateVersion: op.stateVersion,
            jiraProjectKey: meta.jiraProjectKey,
            linkedJiraKeys: meta.linkedJiraKeys,
            decisionOutcome: bundle.latestDecision?.outcome ?? 'UNASSESSED',
            decisionExplanation:
              bundle.latestDecision?.explanation ??
              'No deterministic assessment has been persisted yet.',
            authorizationStatus: bundle.authorizationStatus,
            authorizedBy: bundle.latestAuthorization?.actorId ?? null,
            assessmentIsCurrent: bundle.assessmentIsCurrent,
            dimensions: (bundle.latestAssessment?.dimensions ?? []).map((d) => ({
              dimension: d.dimension,
              status: d.status,
              explanation: d.explanation,
              blockingFindings: d.findings
                .filter((f) => f.status === 'VIOLATED' || f.status === 'UNKNOWN')
                .map((f) => f.message),
            })),
            unknownSignals: bundle.observations
              .filter((o) => o.observation.value.type === 'UNKNOWN')
              .map((o) => ({
                subject: o.observation.subject,
                reason:
                  o.observation.value.type === 'UNKNOWN'
                    ? o.observation.value.reason
                    : '',
                sourceName: o.source.name,
                sourceType: o.source.type,
                observedAt: o.observation.observedAt,
              })),
            recoveryPaths: (aggregate?.recoveryPaths ?? []).map((rp) => ({
              id: rp.id,
              name: rp.name,
              triggerType: rp.trigger.type,
              maxDurationMin: rp.maximumDurationMinutes,
            })),
            ledgerVerification: bundle.ledgerVerification
              ? {
                  valid: bundle.ledgerVerification.valid,
                  totalEvents: bundle.ledgerVerification.totalEvents,
                  verifiedCount: bundle.ledgerVerification.verifiedCount,
                  sha256ChainHead: bundle.ledgerVerification.chainHead,
                }
              : null,
          };
        }),
      )
    ).filter((x): x is NonNullable<typeof x> => Boolean(x));

    return {
      count: summaries.length,
      operations: summaries,
    };
  } catch (err) {
    return {
      count: 0,
      operations: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function listCutoverPlansAction(
  payload: BasePayload = {},
  context?: { installContext?: string },
) {
  try {
    const projectFilter = payload?.projectKey?.trim().toUpperCase();

    await ensureMigrationsOnce();
    const installContext = extractInstallContext(payload, context);
    const plans = await listPlans(projectFilter || undefined, installContext ?? undefined);
    const coreOpsResult = installContext
      ? await getOperationAssuranceAction(payload, { installContext }).catch(() => null)
      : null;

    return {
      count: plans.length,
      plans: plans.map((p) => ({
        planSlug: p.plan_slug,
        name: p.name,
        projectKey: p.project_key,
        windowMinutes: p.window_minutes,
        rtoMinutes: p.rto_minutes,
        status: p.status,
      })),
      ...(coreOpsResult && 'operations' in coreOpsResult
        ? { coreOperations: coreOpsResult.operations }
        : {}),
    };
  } catch (err) {
    return {
      count: 0,
      plans: [],
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

export async function evaluatePlanAction(
  payload: BasePayload = {},
  context?: { installContext?: string },
) {
  try {
    const { plan, availablePlans, errorMessage } = await resolveTargetPlan(payload, context);
    if (!plan) {
      return {
        error: errorMessage ?? 'No PointZero cutover plans found.',
        availablePlans: formatAvailablePlans(availablePlans),
      };
    }

    const liveSession = await getLiveSessionState(plan.id);
    const explicitMin = parseOptionalMinutes(payload.currentTimeMin);
    const currentTimeMin =
      explicitMin !== undefined
        ? explicitMin
        : liveSession.active
          ? liveSession.elapsedMinutes
          : 0;

    const bundle = await loadAndEvaluatePlan({ plan, currentTimeMin });
    return summarizeBundle(bundle, currentTimeMin, liveSession.active);
  } catch (err) {
    return {
      error: `Failed to evaluate cutover plan: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function simulateSlipAction(
  payload: SimulateSlipPayload,
  context?: { installContext?: string },
) {
  try {
    const rawTaskKey = String(payload?.taskKey ?? '').trim();
    if (!rawTaskKey) {
      return {
        error: 'taskKey is required (provide a Jira issue key like PROJ-4 or template ID like T4).',
      };
    }

    const parsedDelay = parseDelayMinutes(payload?.delayMinutes);
    if (!parsedDelay.ok) {
      return { error: parsedDelay.error };
    }

    const { plan, availablePlans, errorMessage } = await resolveTargetPlan(payload ?? {}, context);
    if (!plan) {
      return {
        error: errorMessage ?? 'No PointZero cutover plans found.',
        availablePlans: formatAvailablePlans(availablePlans),
      };
    }

    const liveSession = await getLiveSessionState(plan.id);
    const explicitMin = parseOptionalMinutes(payload.currentTimeMin);
    const currentTimeMin =
      explicitMin !== undefined
        ? explicitMin
        : liveSession.active
          ? liveSession.elapsedMinutes
          : 0;

    // Fetch live Jira graph once, then simulate slip deterministically in memory
    const baseline = await loadAndEvaluatePlan({ plan, currentTimeMin });
    const resolvedKey = resolveIssueKey(baseline, rawTaskKey);

    if (!resolvedKey) {
      return {
        error: `Task "${rawTaskKey}" was not found in plan ${plan.plan_slug}.`,
        availableTasks: baseline.tasks.map((t) => ({
          key: t.key,
          summary: t.summary,
        })),
      };
    }

    const simulatedEvaluation =
      parsedDelay.value === 0
        ? baseline.evaluation
        : simulateTaskSlip(
            {
              planSlug: plan.plan_slug,
              name: plan.name,
              windowMinutes: plan.window_minutes,
              rtoMinutes: plan.rto_minutes,
              currentTimeMin,
              rollbackActive: plan.status === 'ROLLBACK_ACTIVE',
              tasks: baseline.tasks,
            },
            resolvedKey,
            parsedDelay.value
          );

    const simulatedBundle: LoadedPlanBundle = {
      ...baseline,
      evaluation: simulatedEvaluation,
    };

    const baseRcps = baseline.evaluation.rcps;
    const simRcps = simulatedEvaluation.rcps;

    return {
      simulationOnly: true,
      simulatedTaskKey: resolvedKey,
      injectedSlipMinutes: parsedDelay.value,
      evaluatedAtMinute: currentTimeMin,
      liveSessionActive: liveSession.active,
      baselineVerdict: baseline.evaluation.status,
      simulatedVerdict: simulatedEvaluation.status,
      deltas: {
        windowDeltaMin:
          baseRcps && simRcps ? simRcps.makespanEnd - baseRcps.makespanEnd : null,
        outageDeltaMin:
          baseRcps && simRcps
            ? simRcps.outageDuration - baseRcps.outageDuration
            : null,
      },
      simulatedState: summarizeBundle(
        simulatedBundle,
        currentTimeMin,
        liveSession.active
      ),
    };
  } catch (err) {
    return {
      error: `Failed to simulate task slip: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}

export async function getAuditBriefAction(
  payload: BasePayload = {},
  context?: { installContext?: string },
) {
  try {
    const { plan, availablePlans, errorMessage } = await resolveTargetPlan(payload, context);
    if (!plan) {
      return {
        error: errorMessage ?? 'No PointZero cutover plans found.',
        availablePlans: formatAvailablePlans(availablePlans),
      };
    }

    const liveSession = await getLiveSessionState(plan.id);
    const explicitMin = parseOptionalMinutes(payload.currentTimeMin);
    const currentTimeMin =
      explicitMin !== undefined
        ? explicitMin
        : liveSession.active
          ? liveSession.elapsedMinutes
          : 0;

    const [bundle, verification] = await Promise.all([
      loadAndEvaluatePlan({ plan, currentTimeMin }),
      verifyExecutionChain(plan.id),
    ]);

    return {
      summary: summarizeBundle(bundle, currentTimeMin, liveSession.active),
      auditTrail: {
        chainValid: verification.valid,
        eventCount: verification.totalEvents,
        verifiedCount: verification.verifiedCount,
        brokenAtEventId: verification.brokenAtEventId,
        sha256ChainHead: verification.chainHead,
        recentEvents: verification.events.slice(-10).map((e) => ({
          minute: e.sim_minute_offset,
          type: e.event_type,
          issueKey: e.issue_key,
          valid: e.valid,
          hashPrefix: e.entry_hash.slice(0, 12),
        })),
      },
    };
  } catch (err) {
    return {
      error: `Failed to generate executive audit brief: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
