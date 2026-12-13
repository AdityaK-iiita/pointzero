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
}));

vi.mock('../../jira/graphLoader', () => ({
  loadAndEvaluatePlan: (...args: unknown[]) => mockLoadAndEvaluatePlan(...args),
}));

import {
  evaluatePlanAction,
  getAuditBriefAction,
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
});
