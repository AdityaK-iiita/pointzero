import { applyMigrationsWithRetry } from '../db/migrations';
import {
  listExecutionEvents,
  listPlans,
  PlanHeaderRow,
} from '../db/repository';
import { loadAndEvaluatePlan, LoadedPlanBundle } from '../jira/graphLoader';

interface RovoActionContext {
  jira?: {
    projectKey?: string;
    issueKey?: string;
  };
}

interface BasePayload {
  planSlug?: string;
  projectKey?: string;
  currentTimeMin?: number | string;
  context?: RovoActionContext;
}

interface SimulateSlipPayload extends BasePayload {
  taskKey: string;
  delayMinutes: number | string;
}

function parseMinutes(val: unknown, fallback = 0): number {
  if (val === undefined || val === null || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : fallback;
}

async function resolveTargetPlan(
  payload: BasePayload
): Promise<{ plan: PlanHeaderRow | null; availablePlans: PlanHeaderRow[] }> {
  let plans: PlanHeaderRow[];
  try {
    plans = await listPlans();
  } catch {
    await applyMigrationsWithRetry(1);
    plans = await listPlans();
  }

  if (plans.length === 0) {
    return { plan: null, availablePlans: [] };
  }

  const requestedSlug = payload.planSlug?.trim().toLowerCase();
  const requestedProject = (
    payload.projectKey ?? payload.context?.jira?.projectKey
  )?.trim().toUpperCase();

  let match: PlanHeaderRow | undefined;

  if (requestedSlug) {
    match = plans.find(
      (p) =>
        p.plan_slug.toLowerCase() === requestedSlug &&
        (!requestedProject || p.project_key.toUpperCase() === requestedProject)
    );
    if (!match) {
      match = plans.find((p) =>
        p.plan_slug.toLowerCase().includes(requestedSlug)
      );
    }
  } else if (requestedProject) {
    match = plans.find((p) => p.project_key.toUpperCase() === requestedProject);
  }

  return { plan: match ?? plans[0], availablePlans: plans };
}

function resolveIssueKey(bundle: LoadedPlanBundle, rawKey: string): string | null {
  const trimmed = rawKey.trim().toUpperCase();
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

function summarizeBundle(bundle: LoadedPlanBundle, currentTimeMin: number) {
  const { plan, evaluation, resourceMode } = bundle;
  const rcps = evaluation.rcps;
  const cpm = evaluation.cpm;
  const rb = evaluation.rollback;

  return {
    planSlug: plan.plan_slug,
    planName: plan.name,
    projectKey: plan.project_key,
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

export async function listCutoverPlansAction(payload: BasePayload) {
  const projectFilter = payload?.projectKey?.trim().toUpperCase();
  let plans: PlanHeaderRow[];
  try {
    plans = await listPlans(projectFilter || undefined);
  } catch {
    await applyMigrationsWithRetry(1);
    plans = await listPlans(projectFilter || undefined);
  }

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
  };
}

export async function evaluatePlanAction(payload: BasePayload = {}) {
  const { plan } = await resolveTargetPlan(payload);
  if (!plan) {
    return {
      error:
        'No PointZero cutover plans found yet. Seed or create a plan in PointZero Cutover Engine first.',
    };
  }

  const currentTimeMin = parseMinutes(payload.currentTimeMin, 0);
  const bundle = await loadAndEvaluatePlan({ plan, currentTimeMin });
  return summarizeBundle(bundle, currentTimeMin);
}

export async function simulateSlipAction(payload: SimulateSlipPayload) {
  const { plan } = await resolveTargetPlan(payload);
  if (!plan) {
    return {
      error: 'No PointZero cutover plans found. Seed a plan in PointZero first.',
    };
  }

  const currentTimeMin = parseMinutes(payload.currentTimeMin, 0);
  const delayMinutes = parseMinutes(payload.delayMinutes, 0);

  const baseline = await loadAndEvaluatePlan({ plan, currentTimeMin });
  const resolvedKey = resolveIssueKey(baseline, payload.taskKey ?? '');

  if (!resolvedKey) {
    return {
      error: `Task "${payload.taskKey}" was not found in plan ${plan.plan_slug}.`,
      availableTasks: baseline.tasks.map((t) => ({
        key: t.key,
        summary: t.summary,
      })),
    };
  }

  const simulated = await loadAndEvaluatePlan({
    plan,
    currentTimeMin,
    simulatedSlip: { issueKey: resolvedKey, delayMinutes },
  });

  const baseRcps = baseline.evaluation.rcps;
  const simRcps = simulated.evaluation.rcps;

  return {
    simulationOnly: true,
    simulatedTaskKey: resolvedKey,
    injectedSlipMinutes: delayMinutes,
    evaluatedAtMinute: currentTimeMin,
    baselineVerdict: baseline.evaluation.status,
    simulatedVerdict: simulated.evaluation.status,
    deltas: {
      windowDeltaMin:
        baseRcps && simRcps ? simRcps.makespanEnd - baseRcps.makespanEnd : null,
      outageDeltaMin:
        baseRcps && simRcps
          ? simRcps.outageDuration - baseRcps.outageDuration
          : null,
    },
    simulatedState: summarizeBundle(simulated, currentTimeMin),
  };
}

export async function getAuditBriefAction(payload: BasePayload = {}) {
  const { plan } = await resolveTargetPlan(payload);
  if (!plan) {
    return { error: 'No PointZero cutover plans found.' };
  }

  const currentTimeMin = parseMinutes(payload.currentTimeMin, 0);
  const [bundle, events] = await Promise.all([
    loadAndEvaluatePlan({ plan, currentTimeMin }),
    listExecutionEvents(plan.id, 50),
  ]);

  const latestHash = events[events.length - 1]?.entry_hash ?? 'GENESIS';

  return {
    summary: summarizeBundle(bundle, currentTimeMin),
    auditTrail: {
      eventCount: events.length,
      sha256ChainHead: latestHash,
      recentEvents: events.slice(-10).map((e) => ({
        minute: e.sim_minute_offset,
        type: e.event_type,
        issueKey: e.issue_key,
        hashPrefix: e.entry_hash.slice(0, 12),
      })),
    },
  };
}