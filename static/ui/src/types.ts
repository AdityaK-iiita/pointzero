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

/* ============================================================================
 * PointZero Core Domain & Operational Assurance Types
 * ============================================================================ */

export type GlobalDestination =
  | 'COMMAND_CENTER'
  | 'OPERATIONS'
  | 'INTELLIGENCE'
  | 'ADMINISTRATION';

export type ControlRoomSection =
  | 'OVERVIEW'
  | 'CONFIGURATION'
  | 'ASSESSMENT'
  | 'EXECUTION'
  | 'RECOVERY'
  | 'EVIDENCE';

export type UserRoleLens = 'OPS_LEAD' | 'ENGINEER' | 'APPROVER';

export type DataSourceMode = 'DEMO_SCENARIO' | 'LIVE_FORGE';

/** Exact backend OperationLifecycle states from src/core/domain/operation.ts */
export type OperationLifecycle =
  | 'DRAFT'
  | 'PLANNED'
  | 'READY'
  | 'IN_PROGRESS'
  | 'PAUSED'
  | 'RECOVERING'
  | 'COMPLETED'
  | 'FAILED'
  | 'CANCELLED';

/** Exact backend AssessmentStatus from src/core/domain/assessment.ts */
export type AssessmentStatus =
  | 'SATISFIED'
  | 'VIOLATED'
  | 'UNKNOWN'
  | 'NOT_APPLICABLE';

export type AssessmentDimension =
  | 'FEASIBILITY'
  | 'SAFETY'
  | 'RECOVERABILITY';

export type HealthSeverity = 'NOMINAL' | 'CAUTION' | 'DEGRADED' | 'CRITICAL' | 'UNKNOWN';

export type UncertaintyLevel = 'ACCEPTABLE' | 'MITIGABLE' | 'CRITICAL';

export type ProvenanceKind = 'SYSTEM_OBSERVED' | 'HUMAN_REPORTED' | 'INFERRED';

export type ChangeImpactClass = 'INFORMATIONAL' | 'MATERIAL' | 'CRITICAL';

export type AuthorizationValidity =
  | 'AUTHORIZED_ACTIVE'
  | 'PENDING_APPROVAL'
  | 'INVALIDATED_BY_CHANGE'
  | 'NOT_REQUESTED'
  | 'REJECTED'
  | 'REVOKED';

export interface BackendOperation {
  id: string;
  name: string;
  description: string;
  outcome: {
    description: string;
    successCriteria: string[];
  };
  scope: {
    included: string[];
    excluded: string[];
  };
  lifecycle: OperationLifecycle;
  createdAt: string;
  updatedAt: string;
  stateVersion: number;
}

export interface BackendOperationalTask {
  id: string;
  operationId: string;
  name: string;
  description: string;
  lifecycle:
    | 'NOT_STARTED'
    | 'READY'
    | 'IN_PROGRESS'
    | 'BLOCKED'
    | 'COMPLETED'
    | 'FAILED'
    | 'SKIPPED';
  dependencies: Array<{ predecessorTaskId: string; relationship: 'FINISH_TO_START' }>;
  requiredResources: Array<{ resourceId: string; requiredUnits: number }>;
  duration: {
    minimumMinutes: number;
    expectedMinutes: number;
    maximumMinutes: number;
  } | null;
  reversibility: 'REVERSIBLE' | 'COMPENSATABLE' | 'IRREVERSIBLE' | 'UNKNOWN';
}

export interface BackendRecoveryPath {
  id: string;
  operationId: string;
  name: string;
  trigger: {
    id: string;
    type:
      | 'TASK_FAILURE'
      | 'CONSTRAINT_VIOLATION'
      | 'DEADLINE_AT_RISK'
      | 'MANUAL_ABORT'
      | 'STATE_DIVERGENCE';
    description: string;
    sourceTaskIds: string[];
  };
  prerequisites: Array<{
    id: string;
    description: string;
    required: boolean;
  }>;
  recoveryTaskIds: string[];
  outcome: {
    description: string;
    acceptableStateCriteria: string[];
  };
  durationEstimate: {
    minimumMinutes: number;
    expectedMinutes: number;
    maximumMinutes: number;
  } | null;
  maximumDurationMinutes: number | null;
}

export interface BackendRecoveryPrerequisiteCheck {
  id: string;
  recoveryPathId: string;
  prerequisiteId: string;
  status: AssessmentStatus;
  explanation: string;
  evidenceObservationIds: string[];
  requiredClaimAssessmentIds: string[];
}

export interface BackendTransitionEvent {
  id: string;
  operationId: string;
  from: OperationLifecycle;
  to: OperationLifecycle;
  actorId: string;
  reason: string;
  transitionedAt: string;
  previousStateVersion: number;
  resultingStateVersion: number;
}

export interface BackendOperationAggregate {
  operation: BackendOperation;
  aggregateVersion: number;
  tasks: BackendOperationalTask[];
  recoveryPaths: BackendRecoveryPath[];
  prerequisiteChecks: BackendRecoveryPrerequisiteCheck[];
  transitionEvents: BackendTransitionEvent[];
}

export interface BackendApprover {
  accountId: string;
  grantedBy: string;
  grantedAtMs: number;
}

export interface BackendCoreOperationMeta {
  operationId: string;
  installationAri: string;
  createdBy: string;
  lastConfiguredBy: string | null;
  jiraProjectKey: string | null;
  linkedJiraKeys: string[];
  window: { earliestStartAt: string; latestFinishAt: string } | null;
  resourceCapacities: Array<{ resourceId: string; availableUnits: number }>;
  updatedAtMs: number;
}

export type BackendSafetyRequirementCategory =
  | 'BACKUP'
  | 'REDUNDANCY'
  | 'AUTHORIZATION'
  | 'PREFLIGHT'
  | 'MONITORING'
  | 'CHANGE_CONTROL'
  | 'CUSTOM';

export interface BackendSafetyRequirement {
  id: string;
  operationId: string;
  name: string;
  description: string;
  category: BackendSafetyRequirementCategory;
}

export interface BackendSafetyCheck {
  id: string;
  requirementId: string;
  status: AssessmentStatus;
  explanation: string;
  evidenceObservationIds: string[];
  requiredClaimAssessmentIds: string[];
}

export type BackendObservationValue =
  | { type: 'STRING'; value: string }
  | { type: 'NUMBER'; value: number; unit: string | null }
  | { type: 'BOOLEAN'; value: boolean }
  | { type: 'UNKNOWN'; reason: string };

export interface BackendEvidenceReference {
  entityType: 'OPERATION' | 'TASK' | 'RECOVERY_PATH';
  entityId: string;
}

export interface BackendClaim {
  id: string;
  operationId: string;
  statement: string;
  reference: BackendEvidenceReference;
  subject: string;
  expectedValue: BackendObservationValue;
  createdAt: string;
}

export type BackendEvidenceSourceType =
  | 'HUMAN'
  | 'MONITORING'
  | 'CI_CD'
  | 'DATABASE'
  | 'EXTERNAL_SYSTEM'
  | 'INTERNAL_SYSTEM';

export interface BackendEvidenceSource {
  id: string;
  type: BackendEvidenceSourceType;
  name: string;
  description: string;
}

export interface BackendObservation {
  id: string;
  sourceId: string;
  operationId: string;
  reference: BackendEvidenceReference;
  subject: string;
  value: BackendObservationValue;
  observedAt: string;
  recordedAt: string;
  supersedesObservationId: string | null;
}

export interface BackendCoreSafetyConfig {
  operationId: string;
  safetyVersion: number;
  requirements: BackendSafetyRequirement[];
  checks: BackendSafetyCheck[];
  claims: BackendClaim[];
  updatedBy: string;
  updatedAtMs: number;
}

export interface BackendCoreObservationRecord {
  id: string;
  operationId: string;
  source: BackendEvidenceSource;
  observation: BackendObservation;
  recordedBy: string;
  recordedAtMs: number;
}

export interface BackendAssessmentFinding {
  code: string;
  status: AssessmentStatus;
  message: string;
  reference: BackendEvidenceReference | null;
  evidenceObservationIds: string[];
  claimAssessmentIds: string[];
}

export interface BackendDimensionAssessment {
  id: string;
  operationId: string;
  dimension: AssessmentDimension;
  status: AssessmentStatus;
  findings: BackendAssessmentFinding[];
  explanation: string;
  evaluatedAt: string;
  operationStateVersion: number;
  reasoningVersion: string;
}

export interface BackendOperationAssessment {
  id: string;
  operationId: string;
  status: AssessmentStatus;
  dimensions: BackendDimensionAssessment[];
  evaluatedAt: string;
  operationStateVersion: number;
  reasoningVersion: string;
}

export type OperationDecisionOutcome = 'PERMIT' | 'DENY' | 'DEFER';

export interface BackendOperationDecision {
  id: string;
  operationId: string;
  assessmentId: string;
  outcome: OperationDecisionOutcome;
  explanation: string;
  decidedAt: string;
  operationStateVersion: number;
  reasoningVersion: string;
}

export interface BackendCoreDecisionRecord {
  id: string;
  operationId: string;
  stateVersion: number;
  aggregateVersion: number;
  safetyVersion: number;
  assessment: BackendOperationAssessment;
  decision: BackendOperationDecision;
  createdBy: string;
  createdAtMs: number;
}

export interface BackendOperationAuthorization {
  id: string;
  operationId: string;
  decisionId: string;
  actorId: string;
  outcome: 'AUTHORIZED' | 'REJECTED';
  explanation: string;
  authorizedAt: string;
  operationStateVersion: number;
}

export interface BackendAuthorizationRevocation {
  id: string;
  authorizationId: string;
  operationId: string;
  actorId: string;
  reason: string;
  revokedAt: string;
  operationStateVersion: number;
}

export interface BackendCoreAuthorizationRecord {
  id: string;
  operationId: string;
  decisionId: string;
  stateVersion: number;
  aggregateVersion: number;
  safetyVersion: number;
  actorId: string;
  authorization: BackendOperationAuthorization;
  revocations: BackendAuthorizationRevocation[];
  createdAtMs: number;
}

export interface CoreLedgerVerification {
  valid: boolean;
  totalEvents: number;
  verifiedCount: number;
  brokenAtEventId: string | null;
  chainHead: string;
  events: Array<{
    id: string;
    operationId: string;
    installationAri: string;
    eventType: string;
    actorId: string;
    operationStateVersion: number;
    payloadJson: string;
    prevHash: string;
    entryHash: string;
    createdAtMs: number;
    valid: boolean;
  }>;
}

export interface CoreAuditReportResponse {
  markdown: string;
  latestHash: string;
  eventCount: number;
  verification: CoreLedgerVerification;
}

export interface CoreOperationResponse {
  operation: BackendOperation;
  aggregate: BackendOperationAggregate | null;
  transitionEvents: BackendTransitionEvent[];
  meta?: BackendCoreOperationMeta | null;
  safetyConfig?: BackendCoreSafetyConfig | null;
  observations?: BackendCoreObservationRecord[];
  latestAssessment?: BackendOperationAssessment | null;
  latestDecision?: BackendOperationDecision | null;
  decisionRecord?: BackendCoreDecisionRecord | null;
  latestAuthorization?: BackendOperationAuthorization | null;
  authorizationStatus?: 'ACTIVE' | 'STALE' | 'REVOKED' | 'NONE';
  revocations?: BackendAuthorizationRevocation[];
  assessmentIsCurrent?: boolean;
  linkedJiraIssues?: Array<{
    key: string;
    summary: string;
    statusName: string;
    assigneeName: string;
  }>;
  ledgerVerification?: CoreLedgerVerification;
}

export interface CoreOperationHistoryResponse {
  operation: BackendOperation;
  aggregateHistory: BackendOperationAggregate[];
  transitionEvents: BackendTransitionEvent[];
}

export interface ApproverAuditEvent {
  eventId: string;
  operationId: string;
  installationAri: string;
  eventType: string;
  targetAccountId: string;
  actorAccountId: string;
  reason: string;
  createdAtMs: number;
}

export interface ApproverListResponse {
  currentActorAccountId: string;
  approvers: BackendApprover[];
  auditEvents?: ApproverAuditEvent[];
}

export interface AuthorityStatusResponse {
  currentActorAccountId: string;
  isApprover: boolean;
  approverCount: number;
  isGlobalAdmin: boolean;
}

export interface AuthorityOperationSubmission {
  success: boolean;
  status: 'QUEUED' | 'APPLIED' | 'REJECTED';
  operationId: string;
}

export interface AuthorityOperationStatusResponse {
  operationId: string;
  status: 'QUEUED' | 'APPLIED' | 'REJECTED';
  failureReason: string | null;
  updatedAtMs: number;
}

export interface ImportCandidateIssue {
  key: string;
  summary: string;
  statusName: string;
  issueTypeName: string;
  assigneeName: string;
  labels: string[];
  alreadyInPlan: boolean;
}

export interface IssuePanelPlanSummary {
  planId: string;
  planSlug: string;
  planName: string;
  status: PnrState;
  recommendation: string;
  windowMinutes: number;
  rtoMinutes: number;
  makespanEnd: number | null;
  outageDuration: number | null;
  windowMargin: number | null;
  rtoMargin: number | null;
  evaluatedTimeMin: number;
  isLive: boolean;
  hasCycle: boolean;
  resourceMode: 'JIRA_ASSIGNEE' | 'ROLE_FALLBACK';
  interval: ScheduledTaskInterval | null;
  issueConflicts: ResourceConflict[];
  allConflicts: ResourceConflict[];
  rollback: {
    structuralPnrCrossed: boolean;
    irreversibleActiveKeys: string[];
    effectivePnrDeadline: number | null;
    rollbackDuration: number;
    activeRollbackKeys: string[];
  } | null;
  availableRoles: string[];
  taskCount: number;
}

export interface IssuePanelLinkedOperation {
  operationId: string;
  name: string;
  lifecycle: OperationLifecycle;
  stateVersion: number;
  decisionOutcome: OperationDecisionOutcome | null;
  decisionExplanation: string | null;
  authorizationStatus: 'ACTIVE' | 'STALE' | 'REVOKED' | 'NONE';
  authorizedBy: string | null;
  feasibilityStatus: AssessmentStatus;
  safetyStatus: AssessmentStatus;
  recoverabilityStatus: AssessmentStatus;
  missingEvidenceCount: number;
  recoveryPathCount: number;
  taskCount: number;
  completedTaskCount: number;
  claims: Array<{
    id: string;
    subject: string;
    statement: string;
    reference: BackendEvidenceReference;
  }>;
  ledgerValid: boolean | null;
  ledgerEventCount: number;
}

export interface IssuePanelData {
  issueKey: string;
  projectKey: string;
  summary: string;
  statusName: string;
  assigneeName: string;
  ops: PointZeroOpsProperty | null;
  planSummary: IssuePanelPlanSummary | null;
  linkedOperations?: IssuePanelLinkedOperation[];
  availableOperations?: Array<{
    operationId: string;
    name: string;
    lifecycle: OperationLifecycle;
  }>;
  assignableUsers: JiraUserSummary[];
  availablePlans: Array<{
    id: string;
    planSlug: string;
    name: string;
    windowMinutes: number;
    rtoMinutes: number;
  }>;
}

export interface InterventionRecord {
  id: string;
  operationId: string;
  operationCode: string;
  operationName: string;
  title: string;
  severity: 'CRITICAL' | 'HIGH' | 'MODERATE' | 'ADVISORY';
  category:
    | 'SAFETY_CONCERN'
    | 'UNVALIDATED_EVIDENCE'
    | 'EXECUTION_DEVIATION'
    | 'APPROVAL_INVALIDATED'
    | 'RECOVERY_NARROWING'
    | 'PENDING_DECISION'
    | 'DEPENDENCY_BLOCKER';
  observedFacts: string[];
  operationalInterpretation: string;
  affectedEntities: {
    stages: string[];
    tasks: string[];
    systems: string[];
    dependencies: string[];
  };
  consequenceOfInaction: string;
  requiredAction: string;
  responsibleRole: UserRoleLens;
  responsibleOwner: string;
  provenance: ProvenanceKind;
  detectedAt: string;
  timeSensitivity: string;
  proximityToPnr: string;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  resolved: boolean;
  resolutionNote?: string;
}

export interface UncertaintyItem {
  id: string;
  level: UncertaintyLevel;
  dimension: AssessmentDimension;
  whatIsUnknown: string;
  whyItMatters: string;
  evidenceQuality: 'VERIFIED' | 'PARTIAL' | 'MISSING' | 'STALE';
  howToReduce: string;
  blocksExecution: boolean;
}

export interface DimensionPanelData {
  dimension: AssessmentDimension;
  status: AssessmentStatus;
  health: HealthSeverity;
  determinationHeadline: string;
  keyReasoning: string[];
  blockingConditions: string[];
  assumptions: string[];
  uncertainties: UncertaintyItem[];
  requiredActions: string[];
  supportingEvidenceIds: string[];
  detailedReasoning: string;
}

export interface OperationCondition {
  id: string;
  kind: 'PREREQUISITE' | 'CONSTRAINT' | 'RISK_CONDITION' | 'INVARIANT';
  title: string;
  description: string;
  status: AssessmentStatus;
  mustHoldDuringExecution: boolean;
  owner: string;
  provenance: ProvenanceKind;
  lastVerifiedAt: string | null;
  affectedStages: string[];
}

export interface DeploymentStage {
  id: string;
  order: number;
  name: string;
  targetGroup: string;
  status: 'PENDING' | 'IN_PROGRESS' | 'PAUSED' | 'BLOCKED' | 'COMPLETED' | 'RECOVERING';
  prerequisites: string[];
  verificationStatus: 'UNVERIFIED' | 'VERIFIED' | 'ATTENTION_REQUIRED';
  guardrailNote?: string;
  taskKeys: string[];
}

export interface OperationTaskDetail {
  key: string;
  jiraIssueKey?: string;
  jiraStatus?: 'TODO' | 'IN_PROGRESS' | 'DONE';
  summary: string;
  stageId: string;
  stageName: string;
  phase: TaskPhase;
  team: string;
  assignee: string;
  assigneeRole: string;
  status: 'NOT_STARTED' | 'READY' | 'IN_PROGRESS' | 'BLOCKED' | 'COMPLETED' | 'FAILED';
  plannedMinutes: number;
  actualMinutes?: number | null;
  reportedSlipMinutes?: number;
  predecessors: string[];
  reversibility: ReversibilityClass;
  consumesRto: boolean;
  constraints: string[];
  blockerNote?: string;
  unexpectedCondition?: string;
  canCompleteWithoutNextStageAuth: boolean;
}

export interface OperationRecoveryOption {
  id: string;
  name: string;
  applicableStages: string[];
  viability: 'VIABLE' | 'DEGRADED' | 'UNAVAILABLE';
  reversibilityClass: ReversibilityClass;
  estimatedDurationMin: number;
  maxAllowedDurationMin: number;
  pnrCondition: string;
  prerequisites: Array<{
    id: string;
    label: string;
    status: AssessmentStatus;
    evidenceNote: string;
  }>;
  consequences: string[];
  constraints: string[];
  requiresApprovalFrom: string;
}

export interface OperationalSignal {
  id: string;
  operationId: string;
  source: string;
  sourceKind:
    | 'JIRA_ISSUE'
    | 'ENGINEER_REPORT'
    | 'OPS_LEAD_OBSERVATION'
    | 'APPROVER_DECISION'
    | 'EXECUTION_EVENT';
  provenance: ProvenanceKind;
  reliability: 'AUTHORITATIVE' | 'VERIFIED_HUMAN' | 'REQUIRES_VALIDATION';
  timestamp: string;
  affectedEntity: string;
  summary: string;
  operationalImpact: string;
}

export interface EvidenceRecord {
  id: string;
  operationId: string;
  category:
    | 'CONFIGURATION_HISTORY'
    | 'ASSESSMENT_EVIDENCE'
    | 'DECISION_RECORD'
    | 'EXECUTION_HISTORY';
  title: string;
  detail: string;
  provenance: ProvenanceKind;
  source: string;
  actor: string;
  timestamp: string;
  operationVersion: number;
  linkedEntity: string;
  changeImpact?: ChangeImpactClass;
  hashSnippet?: string;
}

export interface MultidimensionalHealth {
  overall: HealthSeverity;
  feasibility: HealthSeverity;
  safety: HealthSeverity;
  recoverability: HealthSeverity;
  execution: HealthSeverity;
  authorization: HealthSeverity;
  evidenceCompleteness: HealthSeverity;
}

export interface AuthorizationState {
  status: AuthorizationValidity;
  approverName: string | null;
  approverRole: string | null;
  authorizedAt: string | null;
  authorizedVersion: number | null;
  currentVersion: number;
  invalidationReason: string | null;
  separationOfDutiesNote: string;
}

export interface OperationRecord {
  id: string;
  code: string;
  name: string;
  category:
    | 'FIRMWARE_DEPLOYMENT'
    | 'HARDWARE_COMMISSIONING'
    | 'INFRASTRUCTURE_CHANGE'
    | 'SOFTWARE_RELEASE';
  objective: string;
  expectedOutcome: string;
  successCriteria: string[];
  scopeIncluded: string[];
  scopeExcluded: string[];
  owner: string;
  ownerTeam: string;
  approver: string;
  teams: string[];
  systemsAndComponents: string[];
  jiraProjectKey: string;
  linkedJiraKeys: string[];
  lifecycle: OperationLifecycle;
  health: MultidimensionalHealth;
  stateVersion: number;
  aggregateVersion: number;
  createdAt: string;
  updatedAt: string;
  scheduledWindow: string;
  rtoBudgetMinutes: number;
  windowCapMinutes: number;
  mostImportantConcern: string | null;
  readinessSummary: string;
  authorization: AuthorizationState;
  assessmentMeta: {
    assessedVersion: number;
    lastAssessedAt: string;
    validForCurrentVersion: boolean;
    reassessmentRequired: boolean;
    overallStatus: AssessmentStatus;
    overallDetermination: string;
    dimensions: DimensionPanelData[];
  };
  stages: DeploymentStage[];
  tasks: OperationTaskDetail[];
  conditions: OperationCondition[];
  interventions: InterventionRecord[];
  recoveryPosition: {
    currentPosition: string;
    viabilitySummary: string;
    pnrAwareness: string;
    narrowingWindowWarning: string | null;
    options: OperationRecoveryOption[];
    history: Array<{
      id: string;
      timestamp: string;
      action: string;
      actor: string;
      outcome: string;
    }>;
  };
  signals: OperationalSignal[];
  evidence: EvidenceRecord[];
  milestones: Array<{
    id: string;
    label: string;
    targetTime: string;
    status: 'DONE' | 'ACTIVE' | 'BLOCKED' | 'UPCOMING';
  }>;
  criticalDependencies: Array<{
    id: string;
    from: string;
    to: string;
    impact: string;
    status: 'SATISFIED' | 'AT_RISK' | 'BLOCKED';
  }>;
  missingInformation: string[];
  cutoverBundle?: LoadedPlanBundle;
  cutoverAudit?: AuditReportResponse;
  coreBundle?: CoreOperationResponse;
  sourceKind: 'DEMO' | 'CORE_BACKEND' | 'JIRA_PLAN';
}

export interface NotificationItem {
  id: string;
  operationId: string;
  operationCode: string;
  title: string;
  body: string;
  kind: 'ACTIONABLE' | 'INFORMATIONAL';
  targetRoles: UserRoleLens[];
  targetSurface: 'COMMAND_CENTER' | 'OPERATION' | 'ENGINEER' | 'APPROVER';
  createdAt: string;
  acknowledged: boolean;
  resolved: boolean;
  escalationStatus?: string;
}

export interface IntelligenceInsight {
  id: string;
  category:
    | 'BOTTLENECK'
    | 'RISK_PATTERN'
    | 'EXECUTION_PERFORMANCE'
    | 'RECOVERY_EFFECTIVENESS';
  title: string;
  findingType: 'OBSERVED_PATTERN' | 'INFERRED_CONCLUSION';
  sampleSizeNote: string;
  sufficientData: boolean;
  summary: string;
  evidenceDetails: string;
  sourceOperations: Array<{ id: string; code: string; name: string }>;
  recommendedConsideration: string;
}

export interface OperationDraft {
  id: string;
  savedAt: string;
  currentStep: 1 | 2 | 3 | 4 | 5;
  name: string;
  category: OperationRecord['category'];
  objective: string;
  expectedOutcome: string;
  successCriteria: string[];
  scopeIncluded: string[];
  scopeExcluded: string[];
  owner: string;
  approver: string;
  jiraProjectKey: string;
  linkedJiraKeys: string[];
  systemsAndComponents: string[];
  windowCapMinutes: number;
  rtoBudgetMinutes: number;
  tasks: Array<{
    id: string;
    summary: string;
    stage: string;
    assignee: string;
    plannedMinutes: number;
    reversibility: ReversibilityClass;
    predecessors: string[];
  }>;
  conditions: Array<{
    id: string;
    kind: OperationCondition['kind'];
    title: string;
    description: string;
    mustHoldDuringExecution: boolean;
  }>;
  recoverySummary: string;
  pnrDefinition: string;
}
