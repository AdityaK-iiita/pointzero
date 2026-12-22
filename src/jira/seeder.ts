import { appendExecutionEvent, upsertPlanHeader } from '../db/repository';
import { ReversibilityClass, TaskPhase } from '../engine/types';
import {
  createBlocksLink,
  createIssuesBulk,
  getAssignableUsers,
  getBlocksLinkTypeName,
  getStandardIssueTypeId,
  runInBatches,
  setIssueOpsProperty,
} from './client';
import { loadAndEvaluatePlan, LoadedPlanBundle } from './graphLoader';

interface SeedTemplateTask {
  tid: string;
  summary: string;
  phase: TaskPhase;
  plannedMinutes: number;
  role: string;
  preds: string[];
  reversibility: ReversibilityClass;
  consumesRto: boolean;
  rollbackTids: string[];
}

export const CORE_BANKING_PLAN_SLUG = 'cb-cut-2026';

export const CORE_BANKING_TEMPLATE: SeedTemplateTask[] = [
  {
    tid: 'T1',
    summary: '[T1] Snapshot Legacy DB & Verify Backups',
    phase: 'PREFLIGHT',
    plannedMinutes: 20,
    role: 'Alex (DBA)',
    preds: [],
    reversibility: 'REVERSIBLE',
    consumesRto: false,
    rollbackTids: [],
  },
  {
    tid: 'T2',
    summary: '[T2] Pre-warm Cloud KMS & IAM Policies',
    phase: 'PREFLIGHT',
    plannedMinutes: 15,
    role: 'Elena (Sec)',
    preds: [],
    reversibility: 'REVERSIBLE',
    consumesRto: false,
    rollbackTids: [],
  },
  {
    tid: 'T3',
    summary: '[T3] Drain & Freeze Legacy Payments Traffic',
    phase: 'CUTOVER',
    plannedMinutes: 10,
    role: 'Priya (Net)',
    preds: ['T1', 'T2'],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackTids: ['T12'],
  },
  {
    tid: 'T4',
    summary: '[T4] Final Delta DB Sync & Schema Cutover',
    phase: 'CUTOVER',
    plannedMinutes: 35,
    role: 'Alex (DBA)',
    preds: ['T3'],
    reversibility: 'COMPENSATABLE',
    consumesRto: true,
    rollbackTids: ['T13'],
  },
  {
    tid: 'T5',
    summary: '[T5] Re-index Read Replicas & Audit Ledger',
    phase: 'CUTOVER',
    plannedMinutes: 30,
    role: 'Alex (DBA)', // Planted single-responder bottleneck with T4!
    preds: ['T3'],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackTids: ['T13'],
  },
  {
    tid: 'T6',
    summary: '[T6] Rotate Cloud TLS Certs & API Keys',
    phase: 'CUTOVER',
    plannedMinutes: 20,
    role: 'Elena (Sec)',
    preds: ['T3'],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackTids: [],
  },
  {
    tid: 'T7',
    summary: '[T7] Switch Core Microservices to Cloud DB',
    phase: 'CUTOVER',
    plannedMinutes: 20,
    role: 'Marcus (App)',
    preds: ['T4', 'T5', 'T6'],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackTids: ['T14'],
  },
  {
    tid: 'T8',
    summary: '[T8] Automated Ledger Balance Reconciliation',
    phase: 'VALIDATE',
    plannedMinutes: 15,
    role: 'Sam (QA)',
    preds: ['T7'],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackTids: [],
  },
  {
    tid: 'T9',
    summary: '[T9] Synthetic Payment Smoke Tests',
    phase: 'VALIDATE',
    plannedMinutes: 15,
    role: 'Marcus (App)',
    preds: ['T7'],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackTids: [],
  },
  {
    tid: 'T10',
    summary: '[T10] DNS Cutover & Open Production Traffic',
    phase: 'GO_LIVE',
    plannedMinutes: 10,
    role: 'Priya (Net)',
    preds: ['T8', 'T9'],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackTids: ['T12'],
  },
  {
    tid: 'T11',
    summary: '[T11] Decommission Legacy Write Nodes (Irreversible)',
    phase: 'POST_LIVE',
    plannedMinutes: 15,
    role: 'Alex (DBA)',
    preds: ['T10'],
    reversibility: 'IRREVERSIBLE',
    consumesRto: false,
    rollbackTids: [],
  },
  {
    tid: 'T14',
    summary: '[T14] ROLLBACK: Repoint Microservices to Legacy DB',
    phase: 'ROLLBACK',
    plannedMinutes: 15,
    role: 'Marcus (App)',
    preds: [],
    reversibility: 'REVERSIBLE',
    consumesRto: false,
    rollbackTids: [],
  },
  {
    tid: 'T13',
    summary: '[T13] ROLLBACK: Restore Legacy Snapshot & Replay Delta',
    phase: 'ROLLBACK',
    plannedMinutes: 25,
    role: 'Alex (DBA)',
    preds: ['T14'],
    reversibility: 'REVERSIBLE',
    consumesRto: false,
    rollbackTids: [],
  },
  {
    tid: 'T12',
    summary: '[T12] ROLLBACK: Re-open Legacy DNS & Traffic Gate',
    phase: 'ROLLBACK',
    plannedMinutes: 10,
    role: 'Priya (Net)',
    preds: ['T13'],
    reversibility: 'REVERSIBLE',
    consumesRto: false,
    rollbackTids: [],
  },
];

export async function seedCoreBankingDemoPlan(params: {
  projectKey: string;
  actorAccountId: string;
  customSlugSuffix?: string;
  installationAri?: string;
}): Promise<LoadedPlanBundle> {
  const slug = params.customSlugSuffix
    ? `${CORE_BANKING_PLAN_SLUG}-${params.customSlugSuffix}`
    : CORE_BANKING_PLAN_SLUG;
  const planLabel = `pz-plan-${slug}`;

  const [issueTypeId, assignableUsers, blocksLinkType] = await Promise.all([
    getStandardIssueTypeId(params.projectKey),
    getAssignableUsers(params.projectKey),
    getBlocksLinkTypeName(),
  ]);

  // Map distinct roles to real Jira users if >= 5 users exist; otherwise assign all to first user (or null)
  // and let graphLoader auto-activate ROLE_FALLBACK mode for clean 1-user judge sandboxes.
  const distinctRoles = ['Alex (DBA)', 'Elena (Sec)', 'Priya (Net)', 'Marcus (App)', 'Sam (QA)'];
  const roleToAccountId = new Map<string, string | null>();
  if (assignableUsers.length >= distinctRoles.length) {
    distinctRoles.forEach((role, idx) => {
      roleToAccountId.set(role, assignableUsers[idx].accountId);
    });
  } else {
    const fallbackId = assignableUsers[0]?.accountId ?? null;
    distinctRoles.forEach((role) => roleToAccountId.set(role, fallbackId));
  }

  // 1. Create all 14 real Jira issues in ONE synchronous bulk call
  const issueUpdates = CORE_BANKING_TEMPLATE.map((t) => {
    const accountId = roleToAccountId.get(t.role) ?? null;
    return {
      fields: {
        project: { key: params.projectKey },
        issuetype: { id: issueTypeId },
        summary: t.summary,
        labels: [planLabel, `pz-phase-${t.phase.toLowerCase()}`],
        ...(accountId ? { assignee: { accountId } } : {}),
      },
    };
  });

  const created = await createIssuesBulk(issueUpdates);
  const tidToKey = new Map<string, string>();
  CORE_BANKING_TEMPLATE.forEach((t, idx) => {
    tidToKey.set(t.tid, created[idx].key);
  });

  // 2. Write pointzero_ops entity property onto every created Jira issue (parallel batches of 5)
  await runInBatches(CORE_BANKING_TEMPLATE, 5, async (t) => {
    const key = tidToKey.get(t.tid)!;
    const rollbackKeys = t.rollbackTids
      .map((rtid) => tidToKey.get(rtid))
      .filter((k): k is string => Boolean(k));

    await setIssueOpsProperty(key, {
      planSlug: slug,
      templateKey: t.tid,
      phase: t.phase,
      plannedMinutes: t.plannedMinutes,
      reversibility: t.reversibility,
      consumesRto: t.consumesRto,
      rollbackKeys,
      resourceRole: t.role,
    });
  });

  // 3. Create all 15 directional Jira "Blocks" links (parallel batches of 5)
  const edges: Array<{ blocker: string; blocked: string }> = [];
  for (const t of CORE_BANKING_TEMPLATE) {
    const blockedKey = tidToKey.get(t.tid)!;
    for (const predTid of t.preds) {
      const blockerKey = tidToKey.get(predTid)!;
      edges.push({ blocker: blockerKey, blocked: blockedKey });
    }
  }

  await runInBatches(edges, 5, async (edge) => {
    await createBlocksLink(edge.blocker, edge.blocked, blocksLinkType);
  });

  // 4. Upsert derived plan header in Forge SQL
  const plan = await upsertPlanHeader({
    projectKey: params.projectKey,
    planSlug: slug,
    name: 'Core Banking Ledger Cloud Cutover (CB-CUT-2026)',
    windowMinutes: 180,
    rtoMinutes: 110,
    status: 'READY',
    installationAri: params.installationAri,
  });

  await appendExecutionEvent({
    planId: plan.id,
    idempotencyKey: `seed-${plan.id}-${Date.now()}`,
    eventType: 'PLAN_SEEDED',
    actorAccountId: params.actorAccountId,
    simMinuteOffset: 0,
    payload: {
      projectKey: params.projectKey,
      planSlug: slug,
      issueCount: created.length,
      edgeCount: edges.length,
      issueKeys: created.map((c) => c.key),
    },
  });

  return loadAndEvaluatePlan({
    plan,
    currentTimeMin: 0,
    knownIssueKeys: created.map((c) => c.key),
  });
}