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

export interface JiraProjectSummary {
  id: string;
  key: string;
  name: string;
}

export interface JiraUserSummary {
  accountId: string;
  displayName: string;
  active: boolean;
}

export interface PlanHeaderRow {
  id: string;
  project_key: string;
  plan_slug: string;
  name: string;
  window_minutes: number;
  rto_minutes: number;
  status: string;
  started_at_ms: number | null;
  aborted_at_ms: number | null;
  completed_at_ms: number | null;
  updated_at_ms: number;
}

export interface CutoverTask {
  key: string;
  summary: string;
  phase: TaskPhase;
  plannedMinutes: number;
  ownerId: string | null;
  ownerName?: string;
  predecessors: string[];
  reversibility: ReversibilityClass;
  consumesRto: boolean;
  rollbackKeys: string[];
  status: ExecutionStatus;
  actualStartMin?: number | null;
  actualEndMin?: number | null;
  reportedSlipMin?: number;
  runbookUrl?: string;
}

export interface HygieneIssue {
  code: string;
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
  taskWaitMinutes: number;
  makespanImpactMinutes: number;
}

export interface ScheduleSummary {
  algorithm: string;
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
  pnrWindowDeadline: number | null;
  pnrRtoDeadline: number | null;
  effectivePnrDeadline: number | null;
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

export interface ExecutionEventRow {
  id: string;
  plan_id: string;
  event_type: string;
  issue_key: string | null;
  actor_account_id: string;
  sim_minute_offset: number;
  payload_json: string;
  entry_hash: string;
  created_at_ms: number;
}

export interface LoadedPlanBundle {
  plan: PlanHeaderRow;
  resourceMode: 'JIRA_ASSIGNEE' | 'ROLE_FALLBACK';
  tasks: CutoverTask[];
  templateKeyMap: Record<string, string>;
  evaluation: PlanEvaluationResult;
  events?: ExecutionEventRow[];
  liveSession?: LiveSessionState;
  evaluatedTimeMin?: number;
}

export interface PointZeroOpsProperty {
  planSlug: string;
  templateKey?: string;
  phase: TaskPhase;
  plannedMinutes: number;
  reversibility: ReversibilityClass;
  consumesRto: boolean;
  rollbackKeys: string[];
  resourceRole?: string;
  runbookUrl?: string;
}

export interface IssuePanelContextData {
  issueKey: string;
  summary: string;
  statusName: string;
  assigneeName: string;
  ops: PointZeroOpsProperty | null;
  planSummary: {
    planId: string;
    planName: string;
    status: PnrState;
    interval: ScheduledTaskInterval | null;
    conflicts: ResourceConflict[];
    rollback: RollbackAnalysis | null;
  } | null;
}

export interface VerifiedEventEntry {
  id: string;
  event_type: string;
  issue_key: string | null;
  actor_account_id: string;
  sim_minute_offset: number;
  payload_json: string;
  prev_hash: string;
  entry_hash: string;
  created_at_ms: number;
  valid: boolean;
}

export interface ChainVerificationResult {
  valid: boolean;
  totalEvents: number;
  verifiedCount: number;
  brokenAtEventId: string | null;
  chainHead: string;
  events: VerifiedEventEntry[];
}

export interface AuditReportResponse {
  markdown: string;
  latestHash: string;
  eventCount: number;
  verification: ChainVerificationResult;
}

export interface LiveSessionState {
  active: boolean;
  startedAtMs: number | null;
  elapsedMinutes: number;
  startedByAccountId: string | null;
}