import {
  CutoverPlanInput,
  CutoverTask,
  HygieneIssue,
  PlanEvaluationResult,
  PnrState,
  ResourceConflict,
  RollbackAnalysis,
  ScheduledTaskInterval,
  ScheduleSummary,
} from './types';

interface BusyInterval {
  start: number;
  end: number;
  taskKey: string;
}

/**
 * 3-color DFS cycle detector. Returns exact cycle path (e.g. ["T4", "T7", "T4"])
 * or null if the directed graph is acyclic.
 */
export function detectCycle(
  taskKeys: string[],
  adj: Map<string, string[]>
): string[] | null {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;

  const color = new Map<string, number>();
  const parent = new Map<string, string | null>();
  for (const k of taskKeys) color.set(k, WHITE);

  const sortedKeys = [...taskKeys].sort();

  for (const startKey of sortedKeys) {
    if (color.get(startKey) !== WHITE) continue;

    const stack: Array<{ node: string; idx: number }> = [{ node: startKey, idx: 0 }];
    color.set(startKey, GRAY);
    parent.set(startKey, null);

    while (stack.length > 0) {
      const top = stack[stack.length - 1];
      const neighbors = [...(adj.get(top.node) ?? [])].sort();

      if (top.idx < neighbors.length) {
        const next = neighbors[top.idx++];
        const nextColor = color.get(next) ?? WHITE;

        if (nextColor === GRAY) {
          // Reconstruct exact cycle path: next -> ... -> top.node -> next
          const cycle: string[] = [next];
          let cur: string | null = top.node;
          while (cur && cur !== next) {
            cycle.push(cur);
            cur = parent.get(cur) ?? null;
          }
          cycle.push(next);
          return cycle.reverse();
        }

        if (nextColor === WHITE) {
          color.set(next, GRAY);
          parent.set(next, top.node);
          stack.push({ node: next, idx: 0 });
        }
      } else {
        color.set(top.node, BLACK);
        stack.pop();
      }
    }
  }

  return null;
}

/** Deterministic Kahn topological sort (lexicographical tie-break). */
function topologicalSort(
  taskKeys: string[],
  preds: Map<string, string[]>,
  succs: Map<string, string[]>
): { order: string[]; depth: Map<string, number> } {
  const inDegree = new Map<string, number>();
  const depth = new Map<string, number>();

  for (const k of taskKeys) {
    inDegree.set(k, (preds.get(k) ?? []).length);
    depth.set(k, 0);
  }

  const ready = taskKeys.filter((k) => inDegree.get(k) === 0).sort();
  const order: string[] = [];

  while (ready.length > 0) {
    const u = ready.shift()!;
    order.push(u);
    const uDepth = depth.get(u) ?? 0;

    for (const v of succs.get(u) ?? []) {
      depth.set(v, Math.max(depth.get(v) ?? 0, uDepth + 1));
      const deg = (inDegree.get(v) ?? 1) - 1;
      inDegree.set(v, deg);
      if (deg === 0) {
        ready.push(v);
        ready.sort();
      }
    }
  }

  return { order, depth };
}

function getEffectiveDuration(task: CutoverTask): number {
  return Math.max(0, task.plannedMinutes + (task.reportedSlipMin ?? 0));
}

function computePinnedInterval(
  task: CutoverTask,
  currentTimeMin: number,
  precedenceReady: number
): { start: number; end: number; duration: number } | null {
  const effDur = getEffectiveDuration(task);
  if (task.status === 'DONE') {
    const start = task.actualStartMin ?? precedenceReady;
    const end = task.actualEndMin ?? start + effDur;
    return { start, end, duration: Math.max(0, end - start) };
  }
  if (task.status === 'IN_PROGRESS') {
    const start = task.actualStartMin ?? Math.min(currentTimeMin, precedenceReady);
    const end = Math.max(currentTimeMin, start + effDur);
    return { start, end, duration: Math.max(0, end - start) };
  }
  return null;
}

/**
 * Finds the earliest start >= readyTime where [start, start + duration)
 * does not overlap any existing interval in busy (capacity = 1).
 */
function findEarliestNonOverlappingSlot(
  busy: BusyInterval[],
  readyTime: number,
  duration: number
): { start: number; blocker: BusyInterval | null } {
  if (duration === 0 || busy.length === 0) {
    return { start: readyTime, blocker: null };
  }

  const sorted = [...busy].sort((a, b) => a.start - b.start || a.end - b.end);
  let candidate = readyTime;
  let blocker: BusyInterval | null = null;

  for (const iv of sorted) {
    if (iv.end <= candidate) continue;
    if (candidate + duration <= iv.start) {
      break;
    }
    // Overlaps iv: push candidate to iv.end
    candidate = iv.end;
    blocker = iv;
  }

  return { start: candidate, blocker };
}

function buildGraphMaps(tasks: CutoverTask[]) {
  const taskMap = new Map<string, CutoverTask>();
  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();

  for (const t of tasks) {
    taskMap.set(t.key, t);
    preds.set(t.key, []);
    succs.set(t.key, []);
  }

  for (const t of tasks) {
    for (const p of t.predecessors) {
      if (taskMap.has(p)) {
        preds.get(t.key)!.push(p);
        succs.get(p)!.push(t.key);
      }
    }
  }

  return { taskMap, preds, succs };
}

function summarizeSchedule(
  algorithm: ScheduleSummary['algorithm'],
  tasks: CutoverTask[],
  intervals: Record<string, ScheduledTaskInterval>,
  orderedKeys: string[],
  windowMinutes: number,
  rtoMinutes: number
): ScheduleSummary {
  let makespanEnd = 0;
  let outageStart: number | null = null;
  let serviceUp: number | null = null;
  const criticalPathKeys: string[] = [];

  for (const key of orderedKeys) {
    const iv = intervals[key];
    const task = tasks.find((t) => t.key === key)!;
    if (iv.end > makespanEnd) makespanEnd = iv.end;
    if (iv.isCriticalUnconstrained) criticalPathKeys.push(key);

    if (task.consumesRto) {
      outageStart = outageStart === null ? iv.start : Math.min(outageStart, iv.start);
      serviceUp = serviceUp === null ? iv.end : Math.max(serviceUp, iv.end);
    }
  }

  const outageDuration =
    outageStart !== null && serviceUp !== null ? Math.max(0, serviceUp - outageStart) : 0;

  return {
    algorithm,
    intervals,
    orderedKeys,
    criticalPathKeys,
    makespanEnd,
    outageStart,
    serviceUp,
    outageDuration,
    windowFeasible: makespanEnd <= windowMinutes,
    windowMargin: windowMinutes - makespanEnd,
    rtoFeasible: outageDuration <= rtoMinutes,
    rtoMargin: rtoMinutes - outageDuration,
  };
}

/**
 * Computes unconstrained CPM (ES/EF/LS/LF/Float) AND Serial-SGS RCPS heuristic
 * over a DAG of tasks starting at baseTimeMin.
 */
function runCpmAndSerialSgs(
  tasks: CutoverTask[],
  baseTimeMin: number,
  windowMinutes: number,
  rtoMinutes: number,
  honorExecutionState: boolean
): {
  cpm: ScheduleSummary;
  rcps: ScheduleSummary;
  conflicts: ResourceConflict[];
} {
  const keys = tasks.map((t) => t.key);
  const { taskMap, preds, succs } = buildGraphMaps(tasks);
  const { order, depth } = topologicalSort(keys, preds, succs);

  // 1. Unconstrained CPM Forward Pass
  const es = new Map<string, number>();
  const ef = new Map<string, number>();
  const dur = new Map<string, number>();

  for (const k of order) {
    const task = taskMap.get(k)!;
    const predFinish = (preds.get(k) ?? []).reduce(
      (maxEnd, p) => Math.max(maxEnd, ef.get(p) ?? baseTimeMin),
      baseTimeMin
    );

    const pinned = honorExecutionState
      ? computePinnedInterval(task, baseTimeMin, predFinish)
      : null;

    if (pinned) {
      es.set(k, pinned.start);
      ef.set(k, pinned.end);
      dur.set(k, pinned.duration);
    } else {
      const d = getEffectiveDuration(task);
      const start = Math.max(baseTimeMin, predFinish);
      es.set(k, start);
      ef.set(k, start + d);
      dur.set(k, d);
    }
  }

  const unconstrainedMakespan = order.reduce(
    (maxEnd, k) => Math.max(maxEnd, ef.get(k) ?? baseTimeMin),
    baseTimeMin
  );

  // 2. Unconstrained CPM Backward Pass + Remaining Path Length
  const ls = new Map<string, number>();
  const lf = new Map<string, number>();
  const remainingPath = new Map<string, number>();

  for (let i = order.length - 1; i >= 0; i--) {
    const k = order[i];
    const children = succs.get(k) ?? [];
    const d = dur.get(k) ?? 0;

    if (children.length === 0) {
      lf.set(k, unconstrainedMakespan);
      remainingPath.set(k, d);
    } else {
      const minChildLS = children.reduce(
        (minVal, c) => Math.min(minVal, ls.get(c) ?? unconstrainedMakespan),
        Infinity
      );
      lf.set(k, minChildLS);

      const maxChildPath = children.reduce(
        (maxVal, c) => Math.max(maxVal, remainingPath.get(c) ?? 0),
        0
      );
      remainingPath.set(k, d + maxChildPath);
    }
    ls.set(k, (lf.get(k) ?? unconstrainedMakespan) - d);
  }

  const cpmIntervals: Record<string, ScheduledTaskInterval> = {};
  for (const k of order) {
    const task = taskMap.get(k)!;
    const earlyStart = es.get(k)!;
    const earlyFinish = ef.get(k)!;
    const lateStart = ls.get(k)!;
    const lateFinish = lf.get(k)!;
    const totalFloat = lateStart - earlyStart;

    cpmIntervals[k] = {
      key: k,
      ownerId: task.ownerId,
      duration: dur.get(k)!,
      start: earlyStart,
      end: earlyFinish,
      earlyStart,
      earlyFinish,
      lateStart,
      lateFinish,
      totalFloat,
      isCriticalUnconstrained: totalFloat === 0,
      topologicalDepth: depth.get(k) ?? 0,
    };
  }

  const cpm = summarizeSchedule(
    'CPM_UNCONSTRAINED',
    tasks,
    cpmIntervals,
    order,
    windowMinutes,
    rtoMinutes
  );

  // 3. Deterministic Serial-SGS RCPS (Capacity = 1 per ownerId)
  const ownerBusy = new Map<string, BusyInterval[]>();
  const rcpsStart = new Map<string, number>();
  const rcpsEnd = new Map<string, number>();
  const scheduled = new Set<string>();
  const pendingConflicts: Array<{
    ownerId: string;
    ownerName?: string;
    delayedTaskKey: string;
    blockingTaskKey: string;
    precedenceReadyAt: number;
    scheduledStartAt: number;
    taskWaitMinutes: number;
  }> = [];

  // Pin DONE and IN_PROGRESS tasks first when honoring live execution state
  if (honorExecutionState) {
    for (const k of order) {
      const task = taskMap.get(k)!;
      if (task.status === 'TODO') continue;

      const predFinish = (preds.get(k) ?? []).reduce(
        (maxEnd, p) => Math.max(maxEnd, rcpsEnd.get(p) ?? ef.get(p) ?? baseTimeMin),
        baseTimeMin
      );
      const pinned = computePinnedInterval(task, baseTimeMin, predFinish)!;
      rcpsStart.set(k, pinned.start);
      rcpsEnd.set(k, pinned.end);
      scheduled.add(k);

      if (task.ownerId) {
        const list = ownerBusy.get(task.ownerId) ?? [];
        list.push({ start: pinned.start, end: pinned.end, taskKey: k });
        ownerBusy.set(task.ownerId, list);
      }
    }
  }

  // Schedule remaining TODO tasks via Serial-SGS
  const unscheduled = new Set<string>(keys.filter((k) => !scheduled.has(k)));

  while (unscheduled.size > 0) {
    const eligible: string[] = [];
    for (const k of unscheduled) {
      const allPredsDone = (preds.get(k) ?? []).every((p) => scheduled.has(p));
      if (allPredsDone) eligible.push(k);
    }

    // Priority rule: Minimum unconstrained LS, then longest remaining path, then issue key
    eligible.sort((a, b) => {
      const lsDiff = (ls.get(a) ?? 0) - (ls.get(b) ?? 0);
      if (lsDiff !== 0) return lsDiff;
      const pathDiff = (remainingPath.get(b) ?? 0) - (remainingPath.get(a) ?? 0);
      if (pathDiff !== 0) return pathDiff;
      return a.localeCompare(b);
    });

    const chosenKey = eligible[0];
    const task = taskMap.get(chosenKey)!;
    const d = getEffectiveDuration(task);

    const predFinish = (preds.get(chosenKey) ?? []).reduce(
      (maxEnd, p) => Math.max(maxEnd, rcpsEnd.get(p) ?? baseTimeMin),
      baseTimeMin
    );
    const readyTime = Math.max(baseTimeMin, predFinish);

    let actualStart = readyTime;
    if (task.ownerId) {
      const busy = ownerBusy.get(task.ownerId) ?? [];
      const slot = findEarliestNonOverlappingSlot(busy, readyTime, d);
      actualStart = slot.start;

      if (actualStart > readyTime && slot.blocker) {
        pendingConflicts.push({
          ownerId: task.ownerId,
          ownerName: task.ownerName,
          delayedTaskKey: chosenKey,
          blockingTaskKey: slot.blocker.taskKey,
          precedenceReadyAt: readyTime,
          scheduledStartAt: actualStart,
          taskWaitMinutes: actualStart - readyTime,
        });
      }

      busy.push({ start: actualStart, end: actualStart + d, taskKey: chosenKey });
      ownerBusy.set(task.ownerId, busy);
    }

    rcpsStart.set(chosenKey, actualStart);
    rcpsEnd.set(chosenKey, actualStart + d);
    scheduled.add(chosenKey);
    unscheduled.delete(chosenKey);
  }

  const rcpsIntervals: Record<string, ScheduledTaskInterval> = {};
  for (const k of order) {
    const base = cpmIntervals[k];
    rcpsIntervals[k] = {
      ...base,
      start: rcpsStart.get(k)!,
      end: rcpsEnd.get(k)!,
    };
  }

  const rcps = summarizeSchedule(
    'SERIAL_SGS_RCPS_HEURISTIC',
    tasks,
    rcpsIntervals,
    order,
    windowMinutes,
    rtoMinutes
  );

  const makespanDelta = Math.max(0, rcps.makespanEnd - cpm.makespanEnd);
  const conflicts: ResourceConflict[] = pendingConflicts.map((c) => ({
    ...c,
    makespanImpactMinutes: makespanDelta,
  }));

  return { cpm, rcps, conflicts };
}

/**
 * Evaluates a complete Jira-backed cutover plan deterministically.
 */
export function evaluateCutoverPlan(input: CutoverPlanInput): PlanEvaluationResult {
  const hygieneIssues: HygieneIssue[] = [];
  const allByKey = new Map(input.tasks.map((t) => [t.key, t]));

  const forwardTasks = input.tasks.filter((t) => t.phase !== 'ROLLBACK');
  const rollbackTasks = input.tasks.filter((t) => t.phase === 'ROLLBACK');
  const forwardKeys = new Set(forwardTasks.map((t) => t.key));
  const rollbackKeys = new Set(rollbackTasks.map((t) => t.key));

  // 1. Structural & Data Hygiene Checks
  for (const t of input.tasks) {
    if (t.plannedMinutes <= 0) {
      hygieneIssues.push({
        code: 'MISSING_DURATION',
        severity: 'ERROR',
        taskKeys: [t.key],
        message: `${t.key} has no positive planned duration.`,
      });
    }
    if (!t.ownerId) {
      hygieneIssues.push({
        code: 'UNOWNED_TASK',
        severity: 'WARNING',
        taskKeys: [t.key],
        message: `${t.key} has no assigned owner; responder bottlenecks cannot be verified.`,
      });
    }
    for (const p of t.predecessors) {
      if (!allByKey.has(p)) {
        hygieneIssues.push({
          code: 'UNKNOWN_PREDECESSOR',
          severity: 'WARNING',
          taskKeys: [t.key, p],
          message: `${t.key} references predecessor ${p} which is outside this plan scope.`,
        });
      } else {
        const pIsRb = rollbackKeys.has(p);
        const tIsRb = rollbackKeys.has(t.key);
        if (pIsRb !== tIsRb) {
          hygieneIssues.push({
            code: 'CROSS_GRAPH_DEPENDENCY',
            severity: 'ERROR',
            taskKeys: [p, t.key],
            message: `Invalid Blocks link across Forward and Rollback subgraphs (${p} -> ${t.key}).`,
          });
        }
      }
    }
    if (forwardKeys.has(t.key)) {
      if (t.reversibility === 'COMPENSATABLE' && t.rollbackKeys.length === 0) {
        hygieneIssues.push({
          code: 'MISSING_ROLLBACK_LINK',
          severity: 'ERROR',
          taskKeys: [t.key],
          message: `${t.key} is COMPENSATABLE but has no linked rollback/compensation task.`,
        });
      }
      for (const rk of t.rollbackKeys) {
        if (!rollbackKeys.has(rk)) {
          hygieneIssues.push({
            code: 'UNKNOWN_ROLLBACK_KEY',
            severity: 'ERROR',
            taskKeys: [t.key, rk],
            message: `${t.key} references rollback task ${rk} which is missing or not in ROLLBACK phase.`,
          });
        }
      }
    }
  }

  // 2. Cycle Detection on Forward DAG and Rollback DAG
  const fwdGraph = buildGraphMaps(forwardTasks);
  const fwdCycle = detectCycle(
    forwardTasks.map((t) => t.key),
    fwdGraph.succs
  );
  if (fwdCycle) {
    hygieneIssues.push({
      code: 'CYCLE_DETECTED',
      severity: 'ERROR',
      taskKeys: fwdCycle,
      message: `Circular dependency detected in forward graph: ${fwdCycle.join(' -> ')}`,
    });
  }

  const rbGraph = buildGraphMaps(rollbackTasks);
  const rbCycle = detectCycle(
    rollbackTasks.map((t) => t.key),
    rbGraph.succs
  );
  if (rbCycle) {
    hygieneIssues.push({
      code: 'CYCLE_DETECTED',
      severity: 'ERROR',
      taskKeys: rbCycle,
      message: `Circular dependency detected in rollback graph: ${rbCycle.join(' -> ')}`,
    });
  }

  const blockingErrors = hygieneIssues.filter((h) => h.severity === 'ERROR');
  if (blockingErrors.length > 0) {
    return {
      planSlug: input.planSlug,
      status: 'PREFLIGHT_INVALID',
      recommendation: blockingErrors[0].message,
      hygieneIssues,
      cyclePath: fwdCycle ?? rbCycle ?? null,
      cpm: null,
      rcps: null,
      resourceConflicts: [],
      rollback: null,
    };
  }

  // 3. Run CPM + Serial-SGS RCPS on Forward DAG
  const { cpm, rcps, conflicts } = runCpmAndSerialSgs(
    forwardTasks,
    input.currentTimeMin,
    input.windowMinutes,
    input.rtoMinutes,
    true
  );

  // 4. Dynamic Rollback Subgraph & Dual PNR Math
  const activeForwardTasks = forwardTasks.filter(
    (t) => t.status === 'IN_PROGRESS' || t.status === 'DONE'
  );
  const irreversibleActiveKeys = activeForwardTasks
    .filter((t) => t.reversibility === 'IRREVERSIBLE')
    .map((t) => t.key);

  const structuralPnrCrossed = irreversibleActiveKeys.length > 0;

  // Induced subgraph of rollback tasks triggered by active forward tasks
  const activeRollbackKeySet = new Set<string>();
  for (const t of activeForwardTasks) {
    for (const rk of t.rollbackKeys) {
      if (rollbackKeys.has(rk)) activeRollbackKeySet.add(rk);
    }
  }

  const activeRollbackTasks: CutoverTask[] = rollbackTasks
    .filter((rt) => activeRollbackKeySet.has(rt.key))
    .map((rt) => ({
      ...rt,
      // Restrict ordering edges to active rollback subgraph only
      predecessors: rt.predecessors.filter((p) => activeRollbackKeySet.has(p)),
      // Fresh rollback execution when pivoting from forward tasks
      status: 'TODO',
      actualStartMin: null,
      actualEndMin: null,
    }));

  let rollbackDuration = 0;
  let rollbackIntervals: Record<string, ScheduledTaskInterval> = {};

  if (!structuralPnrCrossed && activeRollbackTasks.length > 0) {
    const rbResult = runCpmAndSerialSgs(
      activeRollbackTasks,
      input.currentTimeMin,
      input.windowMinutes,
      input.rtoMinutes,
      false
    );
    rollbackDuration = Math.max(0, rbResult.rcps.makespanEnd - input.currentTimeMin);
    rollbackIntervals = rbResult.rcps.intervals;
  }

  // Determine whether production service is currently offline
  const rtoTasks = forwardTasks.filter((t) => t.consumesRto);
  const anyRtoStarted = rtoTasks.some(
    (t) => t.status === 'IN_PROGRESS' || t.status === 'DONE'
  );
  const allRtoDone = rtoTasks.length > 0 && rtoTasks.every((t) => t.status === 'DONE');
  const serviceCurrentlyOffline = anyRtoStarted && !allRtoDone;

  const pnrWindowDeadline = structuralPnrCrossed
    ? null
    : input.windowMinutes - rollbackDuration;

  const pnrRtoDeadline =
    !structuralPnrCrossed && serviceCurrentlyOffline && rcps.outageStart !== null
      ? rcps.outageStart + input.rtoMinutes - rollbackDuration
      : null;

  const effectivePnrDeadline = structuralPnrCrossed
    ? null
    : pnrRtoDeadline !== null && pnrWindowDeadline !== null
      ? Math.min(pnrWindowDeadline, pnrRtoDeadline)
      : pnrWindowDeadline;

  const abortDecisionMargin =
    effectivePnrDeadline !== null ? effectivePnrDeadline - input.currentTimeMin : null;

  const projectedForwardRestoration = rcps.serviceUp;
  const projectedRollbackRestoration = structuralPnrCrossed
    ? null
    : input.currentTimeMin + rollbackDuration;

  const projectedRollbackOutage =
    projectedRollbackRestoration !== null && rcps.outageStart !== null && serviceCurrentlyOffline
      ? Math.max(0, projectedRollbackRestoration - rcps.outageStart)
      : null;

  const rollbackFasterThanForward =
    projectedRollbackRestoration !== null &&
    projectedForwardRestoration !== null &&
    projectedRollbackRestoration < projectedForwardRestoration;

  const rollback: RollbackAnalysis = {
    structuralPnrCrossed,
    irreversibleActiveKeys,
    rollbackPossible: !structuralPnrCrossed,
    activeRollbackKeys: [...activeRollbackKeySet].sort(),
    rollbackDuration,
    rollbackIntervals,
    pnrWindowDeadline,
    pnrRtoDeadline,
    effectivePnrDeadline,
    abortDecisionMargin,
    projectedForwardRestoration,
    projectedRollbackRestoration,
    projectedRollbackOutage,
    rollbackFasterThanForward,
  };

  // 5. PNR State Machine Verdict
  const allForwardDone =
    forwardTasks.length > 0 && forwardTasks.every((t) => t.status === 'DONE');

  let status: PnrState;
  let recommendation: string;

  if (input.rollbackActive) {
    status = 'ROLLBACK_ACTIVE';
    recommendation = `Rollback execution active (${rollbackDuration}m remaining).`;
  } else if (allForwardDone) {
    if (rcps.rtoFeasible && rcps.windowFeasible) {
      status = 'COMPLETED_VERIFIED';
      recommendation = `Cutover verified: Outage ${rcps.outageDuration}m <= ${input.rtoMinutes}m RTO, Window ${rcps.makespanEnd}m <= ${input.windowMinutes}m.`;
    } else {
      status = 'COMPLETED_RTO_BREACHED';
      recommendation = `Completed with breach: Outage ${rcps.outageDuration}m (RTO ${input.rtoMinutes}m), Total ${rcps.makespanEnd}m (Window ${input.windowMinutes}m).`;
    }
  } else if (structuralPnrCrossed) {
    status = 'PNR_CROSSED_STRUCTURAL';
    recommendation = `Structural PNR crossed via irreversible task(s) [${irreversibleActiveKeys.join(', ')}]. Rollback is impossible; execute forward recovery only.`;
  } else if (abortDecisionMargin !== null && abortDecisionMargin < 0) {
    status = 'PNR_BREACHED_TEMPORAL';
    const comparison =
      projectedForwardRestoration !== null && projectedRollbackRestoration !== null
        ? rollbackFasterThanForward
          ? `Rollback restores at t=${projectedRollbackRestoration}m (faster than forward t=${projectedForwardRestoration}m).`
          : `Forward restoration at t=${projectedForwardRestoration}m is now faster than rollback at t=${projectedRollbackRestoration}m.`
        : '';
    recommendation = `Temporal PNR breached by ${Math.abs(abortDecisionMargin)}m (latest safe abort was t=${effectivePnrDeadline}m). ${comparison}`.trim();
  } else if (!rcps.windowFeasible || !rcps.rtoFeasible) {
    status = 'AT_RISK_RECOVERABLE';
    recommendation = `Infeasible forward projection (Window ${rcps.makespanEnd}/${input.windowMinutes}m, Outage ${rcps.outageDuration}/${input.rtoMinutes}m). Abort remains viable for ${abortDecisionMargin}m (rollback takes ${rollbackDuration}m).`;
  } else {
    status = 'FEASIBLE';
    recommendation = `Operation feasible under Serial-SGS RCPS: Window margin +${rcps.windowMargin}m, RTO margin +${rcps.rtoMargin}m.`;
  }

  return {
    planSlug: input.planSlug,
    status,
    recommendation,
    hygieneIssues,
    cyclePath: null,
    cpm,
    rcps,
    resourceConflicts: conflicts,
    rollback,
  };
}

/** Pure What-If Slip Simulator: applies additional delay minutes to a single task. */
export function simulateTaskSlip(
  input: CutoverPlanInput,
  issueKey: string,
  additionalSlipMinutes: number
): PlanEvaluationResult {
  const cloned: CutoverPlanInput = {
    ...input,
    tasks: input.tasks.map((t) =>
      t.key === issueKey
        ? { ...t, reportedSlipMin: (t.reportedSlipMin ?? 0) + additionalSlipMinutes }
        : { ...t }
    ),
  };
  return evaluateCutoverPlan(cloned);
}