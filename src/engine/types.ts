export type TaskPhase =
  | 'PREFLIGHT'
  | 'CUTOVER'
  | 'VALIDATE'
  | 'GO_LIVE'
  | 'POST_LIVE'
  | 'ROLLBACK';

export type ReversibilityClass = 'REVERSIBLE' | 'COMPENSATABLE' | 'IRREVERSIBLE';

export type ExecutionStatus = 'TODO' | 'IN_PROGRESS' | 'DONE';

export type PnrState =
  | 'PREFLIGHT_INVALID'
  | 'FEASIBLE'
  | 'AT_RISK_RECOVERABLE'
  | 'PNR_BREACHED_TEMPORAL'
  | 'PNR_CROSSED_STRUCTURAL'
  | 'ROLLBACK_ACTIVE'
  | 'COMPLETED_VERIFIED'
  | 'COMPLETED_RTO_BREACHED';

export interface CutoverTask {
  key: string;
  summary: string;
  phase: TaskPhase;
  plannedMinutes: number;
  ownerId: string | null;
  ownerName?: string;
  /** Upstream Jira issue keys that block this task (u -> this.key). */
  predecessors: string[];
  reversibility: ReversibilityClass;
  /** True if production service is offline while this task executes. */
  consumesRto: boolean;
  /** Linked rollback/compensation Jira keys (phase === 'ROLLBACK'). */
  rollbackKeys: string[];
  status: ExecutionStatus;
  actualStartMin?: number | null;
  actualEndMin?: number | null;
  reportedSlipMin?: number;
  runbookUrl?: string;
}

export interface CutoverPlanInput {
  planSlug: string;
  name: string;
  windowMinutes: number;
  rtoMinutes: number;
  /** Current elapsed execution minute (0 during preflight). */
  currentTimeMin: number;
  rollbackActive?: boolean;
  tasks: CutoverTask[];
}

export interface HygieneIssue {
  code:
    | 'CYCLE_DETECTED'
    | 'MISSING_DURATION'
    | 'UNOWNED_TASK'
    | 'MISSING_ROLLBACK_LINK'
    | 'UNKNOWN_PREDECESSOR'
    | 'CROSS_GRAPH_DEPENDENCY'
    | 'UNKNOWN_ROLLBACK_KEY';
  severity: 'ERROR' | 'WARNING';
  taskKeys: string[];
  message: string;
}

export interface ScheduledTaskInterval {
  key: string;
  ownerId: string | null;
  duration: number;
  start: number;
  end: number;
  earlyStart: number;
  earlyFinish: number;
  lateStart: number;
  lateFinish: number;
  totalFloat: number;
  isCriticalUnconstrained: boolean;
  topologicalDepth: number;
}

export interface ResourceConflict {
  ownerId: string;
  ownerName?: string;
  delayedTaskKey: string;
  blockingTaskKey: string;
  precedenceReadyAt: number;
  scheduledStartAt: number;
  /** Minutes this specific task waited due to owner contention. */
  taskWaitMinutes: number;
  /** Delta added to overall plan makespan compared to unconstrained CPM. */
  makespanImpactMinutes: number;
}

export interface ScheduleSummary {
  algorithm: 'CPM_UNCONSTRAINED' | 'SERIAL_SGS_RCPS_HEURISTIC';
  intervals: Record<string, ScheduledTaskInterval>;
  orderedKeys: string[];
  criticalPathKeys: string[];
  makespanEnd: number;
  outageStart: number | null;
  serviceUp: number | null;
  outageDuration: number;
  windowFeasible: boolean;
  windowMargin: number;
  rtoFeasible: boolean;
  rtoMargin: number;
}

export interface RollbackAnalysis {
  structuralPnrCrossed: boolean;
  irreversibleActiveKeys: string[];
  rollbackPossible: boolean;
  activeRollbackKeys: string[];
  rollbackDuration: number;
  rollbackIntervals: Record<string, ScheduledTaskInterval>;
  /** Latest safe decision minute bounded by Maintenance Window. */
  pnrWindowDeadline: number | null;
  /** Latest safe decision minute bounded by RTO (null if service is not down). */
  pnrRtoDeadline: number | null;
  /** Effective min(Window PNR, RTO PNR when service is offline). */
  effectivePnrDeadline: number | null;
  /** effectivePnrDeadline - currentTimeMin. Negative means PNR breached. */
  abortDecisionMargin: number | null;
  projectedForwardRestoration: number | null;
  projectedRollbackRestoration: number | null;
  projectedRollbackOutage: number | null;
  rollbackFasterThanForward: boolean;
}

export interface PlanEvaluationResult {
  planSlug: string;
  status: PnrState;
  recommendation: string;
  hygieneIssues: HygieneIssue[];
  cyclePath: string[] | null;
  cpm: ScheduleSummary | null;
  rcps: ScheduleSummary | null;
  resourceConflicts: ResourceConflict[];
  rollback: RollbackAnalysis | null;
}