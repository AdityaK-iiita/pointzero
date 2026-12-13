import { getTaskActualsMap, PlanHeaderRow } from '../db/repository';
import { evaluateCutoverPlan, simulateTaskSlip } from '../engine/scheduler';
import {
  CutoverPlanInput,
  CutoverTask,
  ExecutionStatus,
  PlanEvaluationResult,
} from '../engine/types';
import {
  bulkFetchIssuesByKeys,
  getIssueOpsProperty,
  RawJiraIssue,
  runInBatches,
  searchPlanIssuesByLabel,
} from './client';
import {
  defaultOpsProperty,
  parsePointZeroOps,
  POINTZERO_OPS_PROP_KEY,
  PointZeroOpsProperty,
} from './opsProperty';

export type ResourceMode = 'JIRA_ASSIGNEE' | 'ROLE_FALLBACK';

export interface LoadedPlanBundle {
  plan: PlanHeaderRow;
  resourceMode: ResourceMode;
  tasks: CutoverTask[];
  templateKeyMap: Record<string, string>;
  evaluation: PlanEvaluationResult;
}

function mapStatusCategory(cat: string): ExecutionStatus {
  if (cat === 'done') return 'DONE';
  if (cat === 'indeterminate') return 'IN_PROGRESS';
  return 'TODO';
}

export function isBlocksLink(link: { type: { name: string; inward: string; outward: string } }): boolean {
  const name = (link.type?.name ?? '').toLowerCase();
  const inward = (link.type?.inward ?? '').toLowerCase();
  const outward = (link.type?.outward ?? '').toLowerCase();
  return name === 'blocks' || inward.includes('blocked by') || outward.includes('blocks');
}

/**
 * Extracts precedence edges (u blocks v => u is predecessor of v) symmetrically
 * across all fetched Jira issues in the plan.
 */
export function parseBlocksPredecessors(issues: RawJiraIssue[]): Map<string, string[]> {
  const preds = new Map<string, Set<string>>();
  const keySet = new Set(issues.map((i) => i.key));

  for (const issue of issues) {
    preds.set(issue.key, new Set());
  }

  for (const issue of issues) {
    for (const link of issue.fields.issuelinks ?? []) {
      if (!isBlocksLink(link)) continue;

      // On issue B: inwardIssue = A means "B is blocked by A" => A precedes B
      if (link.inwardIssue?.key) {
        preds.get(issue.key)!.add(link.inwardIssue.key);
      }
      // On issue A: outwardIssue = B means "A blocks B" => A precedes B
      if (link.outwardIssue?.key && keySet.has(link.outwardIssue.key)) {
        preds.get(link.outwardIssue.key)!.add(issue.key);
      }
    }
  }

  const out = new Map<string, string[]>();
  for (const [k, set] of preds.entries()) {
    out.set(k, [...set].sort());
  }
  return out;
}

export async function loadAndEvaluatePlan(params: {
  plan: PlanHeaderRow;
  currentTimeMin?: number;
  knownIssueKeys?: string[];
  simulatedSlip?: { issueKey: string; delayMinutes: number };
}): Promise<LoadedPlanBundle> {
  const { plan } = params;

  const [initialIssues, actualsMap] = await Promise.all([
    params.knownIssueKeys && params.knownIssueKeys.length > 0
      ? bulkFetchIssuesByKeys(params.knownIssueKeys)
      : searchPlanIssuesByLabel(plan.project_key, plan.plan_slug),
    getTaskActualsMap(plan.id),
  ]);

  let rawIssues = initialIssues;

  // Guard against search/jql eventual consistency immediately after bulk creation
  if (rawIssues.length === 0 && params.knownIssueKeys?.length) {
    rawIssues = await bulkFetchIssuesByKeys(params.knownIssueKeys);
  }

  // Hydrate pointzero_ops properties if omitted inline by Jira search/jql
  const opsByKey = new Map<string, PointZeroOpsProperty>();
  const missingPropKeys: string[] = [];

  for (const issue of rawIssues) {
    const inlineRaw = issue.properties?.[POINTZERO_OPS_PROP_KEY];
    const parsed = parsePointZeroOps(inlineRaw);
    if (parsed) {
      opsByKey.set(issue.key, parsed);
    } else {
      missingPropKeys.push(issue.key);
    }
  }

  if (missingPropKeys.length > 0) {
    const fetched = await runInBatches(missingPropKeys, 8, async (key) => ({
      key,
      raw: await getIssueOpsProperty(key),
    }));
    for (const item of fetched) {
      const parsed = parsePointZeroOps(item.raw);
      opsByKey.set(item.key, parsed ?? defaultOpsProperty(plan.plan_slug));
    }
  }

  const predsByKey = parseBlocksPredecessors(rawIssues);

  // Detect whether site has multiple real Jira assignees across the plan or is a 1-user sandbox
  const distinctAssignees = new Set<string>();
  let anyHasRole = false;
  for (const issue of rawIssues) {
    if (issue.fields.assignee?.accountId) {
      distinctAssignees.add(issue.fields.assignee.accountId);
    }
    if (opsByKey.get(issue.key)?.resourceRole) {
      anyHasRole = true;
    }
  }

  const resourceMode: ResourceMode =
    distinctAssignees.size >= 2 || !anyHasRole ? 'JIRA_ASSIGNEE' : 'ROLE_FALLBACK';

  const templateKeyMap: Record<string, string> = {};
  const tasks: CutoverTask[] = rawIssues.map((issue) => {
    const ops = opsByKey.get(issue.key) ?? defaultOpsProperty(plan.plan_slug);
    const actual = actualsMap.get(issue.key);
    if (ops.templateKey) {
      templateKeyMap[ops.templateKey] = issue.key;
    }

    const estSec = issue.fields.timetracking?.originalEstimateSeconds;
    const plannedMinutes =
      estSec && estSec > 0 ? Math.round(estSec / 60) : ops.plannedMinutes;

    let ownerId: string | null = null;
    let ownerName: string | undefined;

    if (resourceMode === 'JIRA_ASSIGNEE') {
      ownerId = issue.fields.assignee?.accountId ?? null;
      ownerName = issue.fields.assignee?.displayName;
    } else if (ops.resourceRole) {
      ownerId = `role:${ops.resourceRole.toLowerCase().replace(/[^a-z0-9]+/g, '_')}`;
      ownerName = ops.resourceRole;
    } else {
      ownerId = issue.fields.assignee?.accountId ?? null;
      ownerName = issue.fields.assignee?.displayName;
    }

    return {
      key: issue.key,
      summary: issue.fields.summary,
      phase: ops.phase,
      plannedMinutes,
      ownerId,
      ownerName,
      predecessors: predsByKey.get(issue.key) ?? [],
      reversibility: ops.reversibility,
      consumesRto: ops.consumesRto,
      rollbackKeys: ops.rollbackKeys,
      status: mapStatusCategory(issue.fields.status.statusCategory.key),
      actualStartMin: actual?.actual_start_min ?? null,
      actualEndMin: actual?.actual_end_min ?? null,
      reportedSlipMin: actual?.reported_slip_min ?? 0,
      runbookUrl: ops.runbookUrl || undefined,
    };
  });

  const elapsedMin =
    params.currentTimeMin !== undefined
      ? params.currentTimeMin
      : plan.started_at_ms
        ? Math.max(0, Math.round((Date.now() - plan.started_at_ms) / 60_000))
        : 0;

  const evalInput: CutoverPlanInput = {
    planSlug: plan.plan_slug,
    name: plan.name,
    windowMinutes: plan.window_minutes,
    rtoMinutes: plan.rto_minutes,
    currentTimeMin: elapsedMin,
    rollbackActive: plan.status === 'ROLLBACK_ACTIVE',
    tasks,
  };

  const evaluation =
    params.simulatedSlip && params.simulatedSlip.delayMinutes !== 0
      ? simulateTaskSlip(
          evalInput,
          params.simulatedSlip.issueKey,
          params.simulatedSlip.delayMinutes
        )
      : evaluateCutoverPlan(evalInput);

  return {
    plan,
    resourceMode,
    tasks,
    templateKeyMap,
    evaluation,
  };
}
