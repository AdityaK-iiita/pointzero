import Resolver from '@forge/resolver';
import { applyMigrationsWithRetry } from './db/migrations';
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
  assertProjectPermission,
  assignJiraIssue,
  createBlocksLink,
  createIssuesBulk,
  deleteIssueLink,
  getAssignableUsers,
  getBlocksLinkTypeName,
  getIssueOpsProperty,
  getSingleIssue,
  getStandardIssueTypeId,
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

const resolver = new Resolver();

function getActorId(context: { accountId?: string }): string {
  return context.accountId ?? 'unknown-actor';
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

resolver.define('listProjects', async () => {
  return listProjects();
});

resolver.define('getAssignableUsers', async ({ payload }) => {
  const { projectKey } = payload as { projectKey: string };
  return getAssignableUsers(projectKey);
});

resolver.define('listPlans', async ({ payload }) => {
  const { projectKey } = (payload ?? {}) as { projectKey?: string };
  try {
    return await listPlans(projectKey);
  } catch {
    // First-boot safety net if lifecycle async consumer hasn't finished yet
    await applyMigrationsWithRetry(1);
    return listPlans(projectKey);
  }
});

resolver.define('createOrUpdatePlan', async ({ payload }) => {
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

  return upsertPlanHeader({
    projectKey,
    planSlug,
    name,
    windowMinutes,
    rtoMinutes,
    status: 'READY',
  });
});

resolver.define('seedDemoPlan', async ({ payload, context }) => {
  const { projectKey, forceNew } = payload as {
    projectKey: string;
    forceNew?: boolean;
  };
  const cleanProjectKey = String(projectKey ?? '').trim().toUpperCase();
  if (!cleanProjectKey) throw new Error('Project key is required.');
  await assertProjectPermission(cleanProjectKey, 'EDIT_ISSUES');
  await applyMigrationsWithRetry(1);
  const seeded = await seedCoreBankingDemoPlan({
    projectKey,
    actorAccountId: getActorId(context),
    customSlugSuffix: forceNew ? String(Date.now()).slice(-4) : undefined,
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

resolver.define('loadPlanEvaluation', async ({ payload }) => {
  const { planId, currentTimeMin, simulatedSlip } = payload as {
    planId: string;
    currentTimeMin?: number;
    simulatedSlip?: { issueKey: string; delayMinutes: number };
  };
  const plan = await getPlanById(planId);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin, simulatedSlip }),
    listExecutionEvents(plan.id, 100),
  ]);

  return { ...bundle, events };
});

resolver.define('startLiveCutover', async ({ payload, context }) => {
  const { planId, note } = payload as { planId: string; note?: string };
  const plan = await getPlanById(planId);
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
      idempotencyKey: `live-start-${plan.id}-${startedAtMs}`,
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
  const { planId, reason } = payload as { planId: string; reason?: string };
  const plan = await getPlanById(planId);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const liveSession = await getLiveSessionState(plan.id);
  const finalElapsedMinutes = liveSession.active ? liveSession.elapsedMinutes : 0;

  if (liveSession.active) {
    const stoppedAtMs = Date.now();
    await appendExecutionEvent({
      planId: plan.id,
      idempotencyKey: `live-stop-${plan.id}-${stoppedAtMs}`,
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
  const { planId, issueKey, newAccountId, newRoleName, currentTimeMin } = payload as {
    planId: string;
    issueKey: string;
    newAccountId?: string | null;
    newRoleName?: string;
    currentTimeMin?: number;
  };
  const plan = await getPlanById(planId);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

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
    idempotencyKey: `reassign-${plan.id}-${issueKey}-${Date.now()}`,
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
  const { planId, issueKey, targetStatus, currentTimeMin, overrideReason } = payload as {
    planId: string;
    issueKey: string;
    targetStatus: 'TODO' | 'IN_PROGRESS' | 'DONE';
    currentTimeMin?: number;
    overrideReason?: string;
  };
  const plan = await getPlanById(planId);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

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
    idempotencyKey: `status-${plan.id}-${issueKey}-${targetStatus}-${effectiveTimeMin}-${Date.now()}`,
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

  const refreshedPlan = (await getPlanById(plan.id))!;
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan: refreshedPlan, currentTimeMin: effectiveTimeMin }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('recordTaskSlip', async ({ payload, context }) => {
  const { planId, issueKey, reportedSlipMin, currentTimeMin, reason } = payload as {
    planId: string;
    issueKey: string;
    reportedSlipMin: number;
    currentTimeMin?: number;
    reason?: string;
  };
  const cleanIssueKey = String(issueKey ?? '').trim().toUpperCase();
  const safeSlip = Math.round(Number(reportedSlipMin));
  if (!cleanIssueKey) throw new Error('Issue key is required.');
  if (!Number.isFinite(safeSlip) || safeSlip < 0 || safeSlip > 10_080) {
    throw new Error('Reported slip must be between 0 and 10,080 minutes.');
  }
  const plan = await getPlanById(planId);
  if (!plan) throw new Error(`Plan ${planId} not found.`);
  await assertProjectPermission(plan.project_key, 'EDIT_ISSUES');

  const liveSession = await getLiveSessionState(plan.id);
  const effectiveTimeMin =
    typeof currentTimeMin === 'number'
      ? currentTimeMin
      : liveSession.active
        ? liveSession.elapsedMinutes
        : 0;

  await upsertTaskActual(plan.id, issueKey, { reportedSlipMin });
  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: `slip-${plan.id}-${issueKey}-${reportedSlipMin}-${Date.now()}`,
    eventType: 'TASK_SLIP_REPORTED',
    issueKey,
    actorAccountId: getActorId(context),
    simMinuteOffset: effectiveTimeMin,
    payload: { reportedSlipMin, reason: reason ?? '' },
  });

  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan, currentTimeMin: effectiveTimeMin }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('triggerAbortRollback', async ({ payload, context }) => {
  const { planId, currentTimeMin, reason } = payload as {
    planId: string;
    currentTimeMin?: number;
    reason: string;
  };
  const plan = await getPlanById(planId);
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
      idempotencyKey: `abort-${plan.id}-${Date.now()}`,
      eventType: 'ABORT_ROLLBACK_TRIGGERED',
      actorAccountId: getActorId(context),
      simMinuteOffset: effectiveTimeMin,
      payload: { reason: reason?.trim() || 'Commander triggered abort and rollback' },
    });
  }

  const refreshedPlan = (await getPlanById(plan.id))!;
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan: refreshedPlan, currentTimeMin: effectiveTimeMin }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('resetPlanExecution', async ({ payload, context }) => {
  const { planId } = payload as { planId: string };
  const plan = await getPlanById(planId);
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
    idempotencyKey: `reset-${plan.id}-${Date.now()}`,
    eventType: 'EXECUTION_RESET',
    actorAccountId: getActorId(context),
    simMinuteOffset: 0,
    payload: { resetIssueCount: nonTodoKeys.length },
  });

  const refreshedPlan = (await getPlanById(plan.id))!;
  const [bundle, events] = await Promise.all([
    evaluatePlanWithLiveSession({ plan: refreshedPlan, currentTimeMin: 0 }),
    listExecutionEvents(plan.id, 100),
  ]);
  return { ...bundle, events };
});

resolver.define('calibrateFromActuals', async ({ payload, context }) => {
  const { planId } = payload as { planId: string };
  const plan = await getPlanById(planId);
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
    idempotencyKey: `calibrate-${plan.id}-${Date.now()}`,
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
resolver.define('getIssuePanelContext', async ({ payload }) => {
  const { issueKey, projectKey, simulatedSlipMinutes } = payload as {
    issueKey: string;
    projectKey: string;
    simulatedSlipMinutes?: number;
  };

  const [rawIssue, rawProp, projectPlans, assignableUsers] = await Promise.all([
    getSingleIssue(issueKey),
    getIssueOpsProperty(issueKey),
    listPlans(projectKey).catch(() => []),
    getAssignableUsers(projectKey).catch(() => []),
  ]);

  const ops = parsePointZeroOps(rawProp);

  let planSummary = null;
  if (ops?.planSlug) {
    const plan = await getPlanBySlug(projectKey, ops.planSlug);
    if (plan) {
      const bundle = await evaluatePlanWithLiveSession({ plan });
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





resolver.define('updateTaskOpsProperty', async ({ payload }) => {
  const { issueKey, ops } = payload as { issueKey: string; ops: unknown };
  const validated = PointZeroOpsSchema.parse(ops);
  await setIssueOpsProperty(issueKey, validated);
  return { ok: true, ops: validated };
});

resolver.define('exportAuditMarkdown', async ({ payload }) => {
  const { planId, currentTimeMin } = payload as {
    planId: string;
    currentTimeMin?: number;
  };
  const plan = await getPlanById(planId);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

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
  const { planId, issueKey, currentTimeMin } = payload as {
    planId: string;
    issueKey: string;
    currentTimeMin?: number;
  };
  const plan = await getPlanById(planId);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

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
    idempotencyKey: `comment-${plan.id}-${issueKey}-${Date.now()}`,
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
  };

  const plan = await getPlanById(input.planId);
  if (!plan) throw new Error(`Plan ${input.planId} not found.`);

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
    idempotencyKey: `task-create-${plan.id}-${newKey}-${Date.now()}`,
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
  const { planId, currentTimeMin } = payload as {
    planId: string;
    currentTimeMin?: number;
  };
  const plan = await getPlanById(planId);
  if (!plan) throw new Error(`Plan ${planId} not found.`);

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
    idempotencyKey: `cycle-test-${plan.id}-${actionTaken}-${Date.now()}`,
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

resolver.define('searchJiraIssuesForImport', async ({ payload }) => {
  const { projectKey, planSlug, epicKey, customJql } = payload as {
    projectKey: string;
    planSlug: string;
    epicKey?: string;
    customJql?: string;
  };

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
  const input = payload as {
    planId: string;
    issueKeys: string[];
    defaultPhase: 'PREFLIGHT' | 'CUTOVER' | 'VALIDATE' | 'GO_LIVE' | 'POST_LIVE' | 'ROLLBACK';
    defaultPlannedMinutes: number;
    defaultReversibility: 'REVERSIBLE' | 'COMPENSATABLE' | 'IRREVERSIBLE';
    defaultConsumesRto: boolean;
    currentTimeMin?: number;
  };

  const plan = await getPlanById(input.planId);
  if (!plan) throw new Error(`Plan ${input.planId} not found.`);

  const uniqueKeys = [...new Set(input.issueKeys.map((k) => k.trim().toUpperCase()).filter(Boolean))];
  if (uniqueKeys.length === 0) {
    throw new Error('Select at least one Jira issue to import.');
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
    idempotencyKey: `import-${plan.id}-${uniqueKeys.length}-${Date.now()}`,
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
  const input = payload as {
    planId: string;
    issueKey: string;
    phase?: 'PREFLIGHT' | 'CUTOVER' | 'VALIDATE' | 'GO_LIVE' | 'POST_LIVE' | 'ROLLBACK';
    plannedMinutes?: number;
    reversibility?: 'REVERSIBLE' | 'COMPENSATABLE' | 'IRREVERSIBLE';
    consumesRto?: boolean;
    currentTimeMin?: number;
  };

  const plan = await getPlanById(input.planId);
  if (!plan) throw new Error(`Plan ${input.planId} not found.`);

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
    idempotencyKey: `meta-${plan.id}-${input.issueKey}-${Date.now()}`,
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