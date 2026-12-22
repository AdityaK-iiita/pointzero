import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanHeaderRow } from '../../db/repository';
import { evaluateCutoverPlan } from '../../engine/scheduler';
import type { CutoverTask } from '../../engine/types';

const mockListPlans = vi.fn();
const mockGetLiveSessionState = vi.fn();
const mockVerifyExecutionChain = vi.fn();
const mockLoadAndEvaluatePlan = vi.fn();

vi.mock('../../db/repository', () => ({
  listPlans: (...args: unknown[]) => mockListPlans(...args),
  getLiveSessionState: (...args: unknown[]) => mockGetLiveSessionState(...args),
  verifyExecutionChain: (...args: unknown[]) => mockVerifyExecutionChain(...args),
}));

vi.mock('../../db/migrations', () => ({
  applyMigrationsWithRetry: vi.fn().mockResolvedValue([]),
  ensureMigrationsOnce: vi.fn().mockResolvedValue([]),
}));

vi.mock('../../jira/graphLoader', () => ({
  loadAndEvaluatePlan: (...args: unknown[]) => mockLoadAndEvaluatePlan(...args),
}));

const mockListCoreMetas = vi.fn();
const mockGetCoreOp = vi.fn();
const mockGetCoreAgg = vi.fn();
const mockListCoreTransitions = vi.fn();
const mockAssembleCoreBundle = vi.fn();

vi.mock('../../db/operation-assurance-repository', () => ({
  listCoreOperationMetas: (...args: unknown[]) => mockListCoreMetas(...args),
}));

vi.mock('../../db/operation-repository', () => ({
  getOperationById: (...args: unknown[]) => mockGetCoreOp(...args),
  listOperationTransitionEvents: (...args: unknown[]) => mockListCoreTransitions(...args),
}));

vi.mock('../../db/operation-aggregate-repository', () => ({
  getOperationAggregate: (...args: unknown[]) => mockGetCoreAgg(...args),
}));

vi.mock('../../core/reasoning/core-assurance-service', () => ({
  assembleCoreOperationBundle: (...args: unknown[]) => mockAssembleCoreBundle(...args),
}));

import {
  evaluatePlanAction,
  getAuditBriefAction,
  getOperationAssuranceAction,
  simulateSlipAction,
} from '../actions';

const samplePlan: PlanHeaderRow = {
  id: 'plan-1',
  project_key: 'PZ',
  plan_slug: 'core-banking',
  name: 'Core Banking Cutover',
  window_minutes: 120,
  rto_minutes: 60,
  status: 'READY' as PlanHeaderRow['status'],
  started_at_ms: null,
  aborted_at_ms: null,
  completed_at_ms: null,
  updated_at_ms: Date.now(),
};

const sampleTasks: CutoverTask[] = [
  {
    key: 'PZ-1',
    summary: '[T1] Quiesce writes',
    phase: 'CUTOVER',
    plannedMinutes: 20,
    ownerId: 'u1',
    ownerName: 'Alex',
    predecessors: [],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackKeys: [],
    status: 'TODO',
    actualStartMin: null,
    actualEndMin: null,
    reportedSlipMin: 0,
  },
  {
    key: 'PZ-2',
    summary: '[T2] Switch DNS',
    phase: 'CUTOVER',
    plannedMinutes: 25,
    ownerId: 'u2',
    ownerName: 'Devon',
    predecessors: ['PZ-1'],
    reversibility: 'REVERSIBLE',
    consumesRto: true,
    rollbackKeys: [],
    status: 'TODO',
    actualStartMin: null,
    actualEndMin: null,
    reportedSlipMin: 0,
  },
];

describe('Rovo Cutover Commander actions reliability', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockListPlans.mockResolvedValue([samplePlan]);
    mockGetLiveSessionState.mockResolvedValue({
      active: false,
      startedAtMs: null,
      elapsedMinutes: 0,
      startedByAccountId: null,
    });
  });

  it('refuses to silently fall back when an explicit planSlug does not exist', async () => {
    const res = (await evaluatePlanAction({ planSlug: 'non-existent-plan' })) as {
      error?: string;
      availablePlans?: Array<{ planSlug: string }>;
    };

    expect(res.error).toContain('non-existent-plan');
    expect(res.availablePlans?.map((p) => p.planSlug)).toEqual(['core-banking']);
    expect(mockLoadAndEvaluatePlan).not.toHaveBeenCalled();
  });

  it('uses active live session elapsedMinutes when currentTimeMin is omitted', async () => {
    mockGetLiveSessionState.mockResolvedValue({
      active: true,
      startedAtMs: Date.now() - 18 * 60_000,
      elapsedMinutes: 18,
      startedByAccountId: 'acct-1',
    });

    mockLoadAndEvaluatePlan.mockImplementation(async ({ currentTimeMin }) => ({
      plan: samplePlan,
      resourceMode: 'JIRA_ASSIGNEE',
      tasks: sampleTasks,
      templateKeyMap: { T1: 'PZ-1', T2: 'PZ-2' },
      evaluation: evaluateCutoverPlan({
        planSlug: samplePlan.plan_slug,
        name: samplePlan.name,
        windowMinutes: samplePlan.window_minutes,
        rtoMinutes: samplePlan.rto_minutes,
        currentTimeMin,
        rollbackActive: false,
        tasks: sampleTasks,
      }),
    }));

    const res = (await evaluatePlanAction({ planSlug: 'core-banking' })) as {
      evaluatedAtMinute: number;
      liveSessionActive: boolean;
    };

    expect(res.evaluatedAtMinute).toBe(18);
    expect(res.liveSessionActive).toBe(true);
    expect(mockLoadAndEvaluatePlan).toHaveBeenCalledWith({
      plan: samplePlan,
      currentTimeMin: 18,
    });
  });

  it('validates slip inputs and simulates in memory with a single Jira graph load', async () => {
    const badRes = (await simulateSlipAction({
      taskKey: 'PZ-1',
      delayMinutes: -15,
    })) as { error?: string };
    expect(badRes.error).toContain('Invalid delayMinutes');
    expect(mockLoadAndEvaluatePlan).not.toHaveBeenCalled();

    mockLoadAndEvaluatePlan.mockResolvedValue({
      plan: samplePlan,
      resourceMode: 'JIRA_ASSIGNEE',
      tasks: sampleTasks,
      templateKeyMap: { T1: 'PZ-1', T2: 'PZ-2' },
      evaluation: evaluateCutoverPlan({
        planSlug: samplePlan.plan_slug,
        name: samplePlan.name,
        windowMinutes: samplePlan.window_minutes,
        rtoMinutes: samplePlan.rto_minutes,
        currentTimeMin: 0,
        rollbackActive: false,
        tasks: sampleTasks,
      }),
    });

    const simRes = (await simulateSlipAction({
      planSlug: 'core-banking',
      taskKey: 'T1',
      delayMinutes: 30,
    })) as {
      simulatedTaskKey: string;
      deltas: { windowDeltaMin: number; outageDeltaMin: number };
    };

    expect(mockLoadAndEvaluatePlan).toHaveBeenCalledTimes(1);
    expect(simRes.simulatedTaskKey).toBe('PZ-1');
    expect(simRes.deltas.windowDeltaMin).toBe(30);
    expect(simRes.deltas.outageDeltaMin).toBe(30);
  });

  it('verifies full SHA-256 chain integrity in getAuditBriefAction', async () => {
    mockLoadAndEvaluatePlan.mockResolvedValue({
      plan: samplePlan,
      resourceMode: 'JIRA_ASSIGNEE',
      tasks: sampleTasks,
      templateKeyMap: { T1: 'PZ-1', T2: 'PZ-2' },
      evaluation: evaluateCutoverPlan({
        planSlug: samplePlan.plan_slug,
        name: samplePlan.name,
        windowMinutes: samplePlan.window_minutes,
        rtoMinutes: samplePlan.rto_minutes,
        currentTimeMin: 0,
        rollbackActive: false,
        tasks: sampleTasks,
      }),
    });

    mockVerifyExecutionChain.mockResolvedValue({
      valid: true,
      totalEvents: 12,
      verifiedCount: 12,
      brokenAtEventId: null,
      chainHead: 'abcdef1234567890',
      events: [
        {
          id: 'e12',
          event_type: 'LIVE_CUTOVER_STARTED',
          issue_key: null,
          actor_account_id: 'u1',
          sim_minute_offset: 0,
          payload_json: '{}',
          prev_hash: 'GENESIS',
          entry_hash: 'abcdef1234567890',
          created_at_ms: Date.now(),
          valid: true,
        },
      ],
    });

    const brief = (await getAuditBriefAction({ planSlug: 'core-banking' })) as {
      auditTrail: {
        chainValid: boolean;
        eventCount: number;
        verifiedCount: number;
        sha256ChainHead: string;
      };
    };

    expect(brief.auditTrail.chainValid).toBe(true);
    expect(brief.auditTrail.eventCount).toBe(12);
    expect(brief.auditTrail.verifiedCount).toBe(12);
    expect(brief.auditTrail.sha256ChainHead).toBe('abcdef1234567890');
  });

  it('exposes Core Operation deterministic assessment and UNKNOWN signals to Rovo & MCP', async () => {
    mockListCoreMetas.mockResolvedValue([
      {
        operationId: 'op-fw-42',
        installationAri: 'ari:cloud:jira::site/test',
        createdBy: 'ops-lead',
        lastConfiguredBy: 'controls-eng',
        jiraProjectKey: 'FW',
        linkedJiraKeys: ['FW-1', 'FW-2'],
        window: null,
        resourceCapacities: [],
        updatedAtMs: Date.now(),
      },
    ]);
    mockGetCoreOp.mockResolvedValue({
      id: 'op-fw-42',
      name: 'Industrial Controller Firmware v4.2 Rollout',
      description: 'Three-stage rollout',
      outcome: { description: 'Rollout complete', successCriteria: ['Group 1-3 verified'] },
      scope: { included: ['Line A'], excluded: [] },
      lifecycle: 'IN_PROGRESS',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      stateVersion: 2,
    });
    mockGetCoreAgg.mockResolvedValue({
      recoveryPaths: [
        {
          id: 'rec-1',
          name: 'Rollback to v4.1',
          trigger: { type: 'CONSTRAINT_VIOLATION', description: 'Abort', id: 't1', sourceTaskIds: [] },
          maximumDurationMinutes: 45,
        },
      ],
    });
    mockListCoreTransitions.mockResolvedValue([]);
    mockAssembleCoreBundle.mockResolvedValue({
      latestDecision: {
        outcome: 'DEFER',
        explanation: 'Safety uncertainty on Stage 2 controller hardware revision.',
      },
      authorizationStatus: 'REVOKED',
      latestAuthorization: { actorId: 'approver-1' },
      assessmentIsCurrent: true,
      latestAssessment: {
        dimensions: [
          {
            dimension: 'SAFETY',
            status: 'UNKNOWN',
            explanation: 'Missing validation evidence for Rev-C.',
            findings: [{ status: 'UNKNOWN', message: 'Rev-C not in matrix' }],
          },
        ],
      },
      observations: [
        {
          source: { name: 'Field Engineer', type: 'HUMAN' },
          observation: {
            subject: 'controller_hw_revision_validated',
            value: { type: 'UNKNOWN', reason: 'Group 2 controller uses unvalidated Rev-C hardware' },
            observedAt: '2026-01-01T00:30:00Z',
          },
        },
      ],
    });

    const res = (await getOperationAssuranceAction(
      {},
      { installContext: 'ari:cloud:jira::site/test' },
    )) as {
      count: number;
      operations: Array<{
        decisionOutcome: string;
        authorizationStatus: string;
        unknownSignals: Array<{ reason: string }>;
      }>;
    };

    expect(res.count).toBe(1);
    expect(res.operations[0].decisionOutcome).toBe('DEFER');
    expect(res.operations[0].authorizationStatus).toBe('REVOKED');
    expect(res.operations[0].unknownSignals[0].reason).toContain('Rev-C');
  });

  it('passes installationAri from context.installContext into listPlans', async () => {
    mockListPlans.mockResolvedValue([samplePlan]);
    mockLoadAndEvaluatePlan.mockResolvedValue({
      plan: samplePlan,
      resourceMode: 'JIRA_ASSIGNEE',
      tasks: sampleTasks,
      templateKeyMap: { T1: 'PZ-1', T2: 'PZ-2' },
      evaluation: evaluateCutoverPlan({
        planSlug: samplePlan.plan_slug,
        name: samplePlan.name,
        windowMinutes: samplePlan.window_minutes,
        rtoMinutes: samplePlan.rto_minutes,
        currentTimeMin: 0,
        rollbackActive: false,
        tasks: sampleTasks,
      }),
    });

    await evaluatePlanAction(
      { planSlug: 'core-banking' },
      { installContext: 'ari:cloud:jira::site/tenant-a' },
    );

    expect(mockListPlans).toHaveBeenCalledWith(undefined, 'ari:cloud:jira::site/tenant-a');
  });
});
