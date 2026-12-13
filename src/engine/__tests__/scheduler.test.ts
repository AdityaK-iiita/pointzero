import { describe, expect, it } from 'vitest';
import { evaluateCutoverPlan, simulateTaskSlip } from '../scheduler';
import { CutoverPlanInput, CutoverTask } from '../types';

function createCoreBankingTasks(t5Owner = 'alex'): CutoverTask[] {
  return [
    {
      key: 'T1',
      summary: 'Snapshot Legacy DB & Verify Backups',
      phase: 'PREFLIGHT',
      plannedMinutes: 20,
      ownerId: 'alex',
      ownerName: 'Alex (DBA)',
      predecessors: [],
      reversibility: 'REVERSIBLE',
      consumesRto: false,
      rollbackKeys: [],
      status: 'TODO',
    },
    {
      key: 'T2',
      summary: 'Pre-warm Cloud KMS & IAM Policies',
      phase: 'PREFLIGHT',
      plannedMinutes: 15,
      ownerId: 'elena',
      ownerName: 'Elena (Sec)',
      predecessors: [],
      reversibility: 'REVERSIBLE',
      consumesRto: false,
      rollbackKeys: [],
      status: 'TODO',
    },
    {
      key: 'T3',
      summary: 'Drain & Freeze Legacy Payments Traffic',
      phase: 'CUTOVER',
      plannedMinutes: 10,
      ownerId: 'priya',
      ownerName: 'Priya (Net)',
      predecessors: ['T1', 'T2'],
      reversibility: 'REVERSIBLE',
      consumesRto: true,
      rollbackKeys: ['T12'],
      status: 'TODO',
    },
    {
      key: 'T4',
      summary: 'Final Delta DB Sync & Schema Cutover',
      phase: 'CUTOVER',
      plannedMinutes: 35,
      ownerId: 'alex',
      ownerName: 'Alex (DBA)',
      predecessors: ['T3'],
      reversibility: 'COMPENSATABLE',
      consumesRto: true,
      rollbackKeys: ['T13'],
      status: 'TODO',
    },
    {
      key: 'T5',
      summary: 'Re-index Read Replicas & Audit Ledger',
      phase: 'CUTOVER',
      plannedMinutes: 30,
      ownerId: t5Owner,
      ownerName: t5Owner === 'alex' ? 'Alex (DBA)' : 'Devon (Backup DBA)',
      predecessors: ['T3'],
      reversibility: 'REVERSIBLE',
      consumesRto: true,
      rollbackKeys: ['T13'],
      status: 'TODO',
    },
    {
      key: 'T6',
      summary: 'Rotate Cloud TLS Certs & API Keys',
      phase: 'CUTOVER',
      plannedMinutes: 20,
      ownerId: 'elena',
      ownerName: 'Elena (Sec)',
      predecessors: ['T3'],
      reversibility: 'REVERSIBLE',
      consumesRto: true,
      rollbackKeys: [],
      status: 'TODO',
    },
    {
      key: 'T7',
      summary: 'Switch Core Microservices to Cloud DB',
      phase: 'CUTOVER',
      plannedMinutes: 20,
      ownerId: 'marcus',
      ownerName: 'Marcus (App)',
      predecessors: ['T4', 'T5', 'T6'],
      reversibility: 'REVERSIBLE',
      consumesRto: true,
      rollbackKeys: ['T14'],
      status: 'TODO',
    },
    {
      key: 'T8',
      summary: 'Automated Ledger Balance Reconciliation',
      phase: 'VALIDATE',
      plannedMinutes: 15,
      ownerId: 'sam',
      ownerName: 'Sam (QA)',
      predecessors: ['T7'],
      reversibility: 'REVERSIBLE',
      consumesRto: true,
      rollbackKeys: [],
      status: 'TODO',
    },
    {
      key: 'T9',
      summary: 'Synthetic Payment Smoke Tests',
      phase: 'VALIDATE',
      plannedMinutes: 15,
      ownerId: 'marcus',
      ownerName: 'Marcus (App)',
      predecessors: ['T7'],
      reversibility: 'REVERSIBLE',
      consumesRto: true,
      rollbackKeys: [],
      status: 'TODO',
    },
    {
      key: 'T10',
      summary: 'DNS Cutover & Open Production Traffic',
      phase: 'GO_LIVE',
      plannedMinutes: 10,
      ownerId: 'priya',
      ownerName: 'Priya (Net)',
      predecessors: ['T8', 'T9'],
      reversibility: 'REVERSIBLE',
      consumesRto: true,
      rollbackKeys: ['T12'],
      status: 'TODO',
    },
    {
      key: 'T11',
      summary: 'Decommission Legacy Write Nodes',
      phase: 'POST_LIVE',
      plannedMinutes: 15,
      ownerId: 'alex',
      ownerName: 'Alex (DBA)',
      predecessors: ['T10'],
      reversibility: 'IRREVERSIBLE',
      consumesRto: false,
      rollbackKeys: [],
      status: 'TODO',
    },
    // Rollback DAG
    {
      key: 'T14',
      summary: 'Repoint Microservices to Legacy DB',
      phase: 'ROLLBACK',
      plannedMinutes: 15,
      ownerId: 'marcus',
      ownerName: 'Marcus (App)',
      predecessors: [],
      reversibility: 'REVERSIBLE',
      consumesRto: false,
      rollbackKeys: [],
      status: 'TODO',
    },
    {
      key: 'T13',
      summary: 'Restore Legacy Snapshot & Replay Delta',
      phase: 'ROLLBACK',
      plannedMinutes: 25,
      ownerId: 'alex',
      ownerName: 'Alex (DBA)',
      predecessors: ['T14'],
      reversibility: 'REVERSIBLE',
      consumesRto: false,
      rollbackKeys: [],
      status: 'TODO',
    },
    {
      key: 'T12',
      summary: 'Re-open Legacy DNS & Traffic Gate',
      phase: 'ROLLBACK',
      plannedMinutes: 10,
      ownerId: 'priya',
      ownerName: 'Priya (Net)',
      predecessors: ['T13'],
      reversibility: 'REVERSIBLE',
      consumesRto: false,
      rollbackKeys: [],
      status: 'TODO',
    },
  ];
}

function makePlan(tasks: CutoverTask[], currentTimeMin = 0): CutoverPlanInput {
  return {
    planSlug: 'cb-cut-2026',
    name: 'Core Banking Ledger Cloud Cutover',
    windowMinutes: 180,
    rtoMinutes: 110,
    currentTimeMin,
    tasks,
  };
}

describe('PointZero Deterministic Scheduling & Dual PNR Engine', () => {
  it('Test 1: detects circular dependency and returns exact cycle path', () => {
    const tasks = createCoreBankingTasks('devon');
    const t4 = tasks.find((t) => t.key === 'T4')!;
    t4.predecessors.push('T7'); // Creates cycle T4 -> T7 -> T4

    const result = evaluateCutoverPlan(makePlan(tasks));

    expect(result.status).toBe('PREFLIGHT_INVALID');
    expect(result.cyclePath).toEqual(['T4', 'T7', 'T4']);
    expect(result.hygieneIssues.some((i) => i.code === 'CYCLE_DETECTED')).toBe(true);
  });

  it('Test 2: computes unconstrained CPM baseline accurately (125m window, 90m outage)', () => {
    const result = evaluateCutoverPlan(makePlan(createCoreBankingTasks('alex')));

    expect(result.cpm).not.toBeNull();
    expect(result.cpm!.makespanEnd).toBe(125);
    expect(result.cpm!.outageStart).toBe(20);
    expect(result.cpm!.serviceUp).toBe(110);
    expect(result.cpm!.outageDuration).toBe(90);
    expect(result.cpm!.windowMargin).toBe(55);
    expect(result.cpm!.rtoMargin).toBe(20);
    expect(result.cpm!.criticalPathKeys).toEqual([
      'T1',
      'T3',
      'T4',
      'T7',
      'T8',
      'T9',
      'T10',
      'T11',
    ]);
  });

  it('Test 3: Serial-SGS RCPS detects Alex bottleneck -> Window PASS (155m) but RTO FAIL (120m)', () => {
    const result = evaluateCutoverPlan(makePlan(createCoreBankingTasks('alex')));

    expect(result.rcps).not.toBeNull();
    expect(result.rcps!.intervals['T5'].start).toBe(65);
    expect(result.rcps!.intervals['T5'].end).toBe(95);
    expect(result.rcps!.makespanEnd).toBe(155);
    expect(result.rcps!.windowFeasible).toBe(true);
    expect(result.rcps!.windowMargin).toBe(25);
    expect(result.rcps!.outageDuration).toBe(120);
    expect(result.rcps!.rtoFeasible).toBe(false);
    expect(result.rcps!.rtoMargin).toBe(-10);

    expect(result.resourceConflicts).toHaveLength(1);
    expect(result.resourceConflicts[0]).toMatchObject({
      ownerId: 'alex',
      delayedTaskKey: 'T5',
      blockingTaskKey: 'T4',
      taskWaitMinutes: 35,
      makespanImpactMinutes: 30,
    });
    expect(result.status).toBe('AT_RISK_RECOVERABLE');
  });

  it('Test 4: reassigning T5 to Devon resolves bottleneck -> FEASIBLE baseline', () => {
    const result = evaluateCutoverPlan(makePlan(createCoreBankingTasks('devon')));

    expect(result.resourceConflicts).toHaveLength(0);
    expect(result.rcps!.makespanEnd).toBe(125);
    expect(result.rcps!.outageDuration).toBe(90);
    expect(result.rcps!.windowFeasible).toBe(true);
    expect(result.rcps!.rtoFeasible).toBe(true);
    expect(result.status).toBe('FEASIBLE');
  });

  it('Test 5: mid-execution +30m slip on T4 at t=65 -> RTO breach, Rollback viable (35m, PNR t=95)', () => {
    const tasks = createCoreBankingTasks('devon');
    const setDone = (k: string, s: number, e: number) => {
      const t = tasks.find((x) => x.key === k)!;
      t.status = 'DONE';
      t.actualStartMin = s;
      t.actualEndMin = e;
    };
    setDone('T1', 0, 20);
    setDone('T2', 0, 15);
    setDone('T3', 20, 30);
    setDone('T5', 30, 60);
    setDone('T6', 30, 50);

    const t4 = tasks.find((x) => x.key === 'T4')!;
    t4.status = 'IN_PROGRESS';
    t4.actualStartMin = 30;

    const result = simulateTaskSlip(makePlan(tasks, 65), 'T4', 30);

    expect(result.rcps!.outageDuration).toBe(120);
    expect(result.rcps!.rtoFeasible).toBe(false);
    expect(result.rollback!.activeRollbackKeys).toEqual(['T12', 'T13']);
    expect(result.rollback!.rollbackDuration).toBe(35);
    expect(result.rollback!.pnrRtoDeadline).toBe(95);
    expect(result.rollback!.pnrWindowDeadline).toBe(145);
    expect(result.rollback!.effectivePnrDeadline).toBe(95);
    expect(result.rollback!.abortDecisionMargin).toBe(30);
    expect(result.rollback!.projectedRollbackRestoration).toBe(100);
    expect(result.rollback!.projectedRollbackOutage).toBe(80);
    expect(result.rollback!.rollbackFasterThanForward).toBe(true);
    expect(result.status).toBe('AT_RISK_RECOVERABLE');
  });

  it('Test 6: starting T7 at t=95 expands rollback to 50m -> RTO-PNR breached (-15m), forward is faster', () => {
    const tasks = createCoreBankingTasks('devon');
    const setDone = (k: string, s: number, e: number) => {
      const t = tasks.find((x) => x.key === k)!;
      t.status = 'DONE';
      t.actualStartMin = s;
      t.actualEndMin = e;
    };
    setDone('T1', 0, 20);
    setDone('T2', 0, 15);
    setDone('T3', 20, 30);
    setDone('T4', 30, 95); // Finished 30m late
    setDone('T5', 30, 60);
    setDone('T6', 30, 50);

    const t7 = tasks.find((x) => x.key === 'T7')!;
    t7.status = 'IN_PROGRESS';
    t7.actualStartMin = 95;

    const result = evaluateCutoverPlan(makePlan(tasks, 95));

    expect(result.rollback!.activeRollbackKeys).toEqual(['T12', 'T13', 'T14']);
    expect(result.rollback!.rollbackDuration).toBe(50);
    expect(result.rollback!.pnrRtoDeadline).toBe(80);
    expect(result.rollback!.effectivePnrDeadline).toBe(80);
    expect(result.rollback!.abortDecisionMargin).toBe(-15);
    expect(result.rollback!.projectedForwardRestoration).toBe(140);
    expect(result.rollback!.projectedRollbackRestoration).toBe(145);
    expect(result.rollback!.rollbackFasterThanForward).toBe(false);
    expect(result.status).toBe('PNR_BREACHED_TEMPORAL');
  });

  it('Test 7: starting IRREVERSIBLE task T11 triggers Structural PNR -> rollback impossible', () => {
    const tasks = createCoreBankingTasks('devon');
    for (const k of ['T1', 'T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'T8', 'T9', 'T10']) {
      tasks.find((x) => x.key === k)!.status = 'DONE';
    }
    const t11 = tasks.find((x) => x.key === 'T11')!;
    t11.status = 'IN_PROGRESS';
    t11.actualStartMin = 110;

    const result = evaluateCutoverPlan(makePlan(tasks, 112));

    expect(result.rollback!.structuralPnrCrossed).toBe(true);
    expect(result.rollback!.irreversibleActiveKeys).toEqual(['T11']);
    expect(result.rollback!.rollbackPossible).toBe(false);
    expect(result.status).toBe('PNR_CROSSED_STRUCTURAL');
  });
});