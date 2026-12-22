import { invoke } from '../bridge';
import {
  ApproverListResponse,
  AuditReportResponse,
  AuthorityOperationStatusResponse,
  AuthorityOperationSubmission,
  AuthorityStatusResponse,
  BackendClaim,
  BackendCoreAuthorizationRecord,
  BackendCoreDecisionRecord,
  BackendCoreObservationRecord,
  BackendCoreSafetyConfig,
  BackendEvidenceReference,
  BackendEvidenceSourceType,
  BackendObservationValue,
  BackendOperation,
  BackendOperationAggregate,
  BackendOperationalTask,
  BackendRecoveryPath,
  BackendRecoveryPrerequisiteCheck,
  BackendSafetyCheck,
  BackendSafetyRequirement,
  CoreAuditReportResponse,
  CoreOperationHistoryResponse,
  CoreOperationResponse,
  ImportCandidateIssue,
  IssuePanelData,
  JiraProjectSummary,
  JiraUserSummary,
  LoadedPlanBundle,
  OperationLifecycle,
  PlanHeaderRow,
  PointZeroOpsProperty,
  ReversibilityClass,
  TaskPhase,
} from '../types';

/**
 * Centralized integration layer for all PointZero Forge backend resolvers.
 * Every payload and response type matches src/index.ts verbatim.
 */
export const pointzeroApi = {
  // --- Health & Migrations ---
  ping: () => invoke<{ ok: boolean; app: string; ts: number }>('ping'),

  ensureMigrations: () =>
    invoke<{ ok: boolean; applied: number }>('ensureMigrations'),

  // --- Core Versioned Operations ---
  listOperations: () =>
    invoke<{ operations: CoreOperationResponse[] }>('listOperations'),

  createOperation: (input: {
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
    jiraProjectKey?: string | null;
    linkedJiraKeys?: string[];
    window?: { earliestStartAt: string; latestFinishAt: string } | null;
    resourceCapacities?: Array<{ resourceId: string; availableUnits: number }>;
  }) => invoke<BackendOperation>('createOperation', input),

  getOperation: (operationId: string) =>
    invoke<CoreOperationResponse>('getOperation', { operationId }),

  configureOperation: (input: {
    operationId: string;
    expectedAggregateVersion?: number;
    tasks: BackendOperationalTask[];
    recoveryPaths: BackendRecoveryPath[];
    prerequisiteChecks: BackendRecoveryPrerequisiteCheck[];
    jiraProjectKey?: string | null;
    linkedJiraKeys?: string[];
    window?: { earliestStartAt: string; latestFinishAt: string } | null;
    resourceCapacities?: Array<{ resourceId: string; availableUnits: number }>;
  }) => invoke<BackendOperationAggregate>('configureOperation', input),

  configureOperationSafety: (input: {
    operationId: string;
    requirements: BackendSafetyRequirement[];
    checks: BackendSafetyCheck[];
    claims: BackendClaim[];
  }) =>
    invoke<{
      safetyConfig: BackendCoreSafetyConfig;
      decisionRecord: BackendCoreDecisionRecord;
    }>('configureOperationSafety', input),

  recordOperationObservation: (input: {
    operationId: string;
    sourceType?: BackendEvidenceSourceType;
    sourceName?: string;
    reference: BackendEvidenceReference;
    subject: string;
    value: BackendObservationValue;
    observedAt?: string;
    supersedesObservationId?: string | null;
  }) =>
    invoke<{
      observationRecord: BackendCoreObservationRecord;
      decisionRecord: BackendCoreDecisionRecord;
    }>('recordOperationObservation', input),

  evaluateCoreOperation: (operationId: string) =>
    invoke<BackendCoreDecisionRecord>('evaluateCoreOperation', { operationId }),

  authorizeCoreOperation: (input: {
    operationId: string;
    explanation: string;
  }) => invoke<BackendCoreAuthorizationRecord>('authorizeCoreOperation', input),

  revokeCoreOperationAuthorization: (input: {
    operationId: string;
    authorizationId: string;
    reason: string;
  }) =>
    invoke<BackendCoreAuthorizationRecord>('revokeCoreOperationAuthorization', input),

  updateCoreTaskStatus: (input: {
    operationId: string;
    taskId: string;
    targetLifecycle: BackendOperationalTask['lifecycle'];
    expectedAggregateVersion: number;
    overrideReason?: string;
  }) => invoke<BackendOperationAggregate>('updateCoreTaskStatus', input),

  seedFlagshipFirmwareScenario: (projectKey?: string) =>
    invoke<
      CoreOperationResponse & {
        decisionRecord: BackendCoreDecisionRecord;
        linkedJiraKeys?: string[];
        jiraSyncWarning?: string;
      }
    >('seedFlagshipFirmwareScenario', projectKey ? { projectKey } : {}),

  transitionOperation: (input: {
    operationId: string;
    targetLifecycle: OperationLifecycle;
    expectedStateVersion: number;
    reason: string;
  }) => invoke<BackendOperation>('transitionOperation', input),

  executeCoreRecoveryPath: (input: {
    operationId: string;
    recoveryPathId: string;
    expectedStateVersion: number;
    reason: string;
  }) => invoke<BackendOperation>('executeCoreRecoveryPath', input),

  listOperationHistory: (operationId: string) =>
    invoke<CoreOperationHistoryResponse>('listOperationHistory', { operationId }),

  exportCoreOperationMarkdown: (operationId: string) =>
    invoke<CoreAuditReportResponse>('exportCoreOperationMarkdown', { operationId }),

  // --- Operational Authority & Approvers ---
  getAuthorityStatus: () =>
    invoke<AuthorityStatusResponse>('getAuthorityStatus', {}),

  listOperationalApprovers: () =>
    invoke<ApproverListResponse>('listOperationalApprovers', {}),

  grantOperationalApprover: (input: {
    operationId: string;
    accountId: string;
    reason: string;
  }) => invoke<AuthorityOperationSubmission>('grantOperationalApprover', input),

  revokeOperationalApprover: (input: {
    operationId: string;
    accountId: string;
    reason: string;
  }) => invoke<AuthorityOperationSubmission>('revokeOperationalApprover', input),

  migrateLegacyOperationalApprover: () =>
    invoke<AuthorityOperationSubmission>('migrateLegacyOperationalApprover', {}),

  getAuthorityOperationStatus: (operationId: string) =>
    invoke<AuthorityOperationStatusResponse>('getAuthorityOperationStatus', {
      operationId,
    }),

  // --- Jira Projects, Users & Issues ---
  listProjects: () => invoke<JiraProjectSummary[]>('listProjects'),

  getAssignableUsers: (projectKey: string) =>
    invoke<JiraUserSummary[]>('getAssignableUsers', { projectKey }),

  searchJiraIssuesForImport: (input: {
    projectKey: string;
    planSlug: string;
    epicKey?: string;
    customJql?: string;
  }) =>
    invoke<{ jql: string; issues: ImportCandidateIssue[] }>(
      'searchJiraIssuesForImport',
      input
    ),

  getIssuePanelContext: (input: {
    issueKey: string;
    projectKey: string;
    simulatedSlipMinutes?: number;
  }) => invoke<IssuePanelData>('getIssuePanelContext', input),

  linkJiraIssueToOperation: (input: { operationId: string; issueKey: string }) =>
    invoke<{ ok: boolean; operationId: string; issueKey: string }>(
      'linkJiraIssueToOperation',
      input
    ),

  postCoreEvidenceCommentToJira: (input: { operationId: string; issueKey: string }) =>
    invoke<{ ok: boolean; commentId: string; chainHead: string }>(
      'postCoreEvidenceCommentToJira',
      input
    ),

  updateTaskOpsProperty: (issueKey: string, ops: PointZeroOpsProperty) =>
    invoke<{ ok: boolean; ops: PointZeroOpsProperty }>('updateTaskOpsProperty', {
      issueKey,
      ops,
    }),

  // --- Cutover Plans & Live Execution ---
  listPlans: (projectKey?: string) =>
    invoke<PlanHeaderRow[]>('listPlans', projectKey ? { projectKey } : {}),

  createOrUpdatePlan: (input: {
    projectKey: string;
    planSlug: string;
    name: string;
    windowMinutes: number;
    rtoMinutes: number;
  }) => invoke<PlanHeaderRow>('createOrUpdatePlan', input),

  seedDemoPlan: (projectKey: string, forceNew?: boolean) =>
    invoke<LoadedPlanBundle>('seedDemoPlan', { projectKey, forceNew }),

  loadPlanEvaluation: (input: {
    planId: string;
    currentTimeMin?: number;
    simulatedSlip?: { issueKey: string; delayMinutes: number };
  }) => invoke<LoadedPlanBundle>('loadPlanEvaluation', input),

  startLiveCutover: (planId: string, note?: string) =>
    invoke<LoadedPlanBundle>('startLiveCutover', { planId, note }),

  stopLiveCutover: (planId: string, reason?: string) =>
    invoke<LoadedPlanBundle>('stopLiveCutover', { planId, reason }),

  reassignTaskOwner: (input: {
    planId: string;
    issueKey: string;
    newAccountId?: string | null;
    newRoleName?: string;
    currentTimeMin?: number;
  }) => invoke<LoadedPlanBundle>('reassignTaskOwner', input),

  transitionTaskStatus: (input: {
    planId: string;
    issueKey: string;
    targetStatus: 'TODO' | 'IN_PROGRESS' | 'DONE';
    currentTimeMin?: number;
    overrideReason?: string;
  }) => invoke<LoadedPlanBundle>('transitionTaskStatus', input),

  recordTaskSlip: (input: {
    planId: string;
    issueKey: string;
    reportedSlipMin: number;
    currentTimeMin?: number;
    reason?: string;
  }) => invoke<LoadedPlanBundle>('recordTaskSlip', input),

  triggerAbortRollback: (input: {
    planId: string;
    currentTimeMin?: number;
    reason: string;
  }) => invoke<LoadedPlanBundle>('triggerAbortRollback', input),

  resetPlanExecution: (planId: string) =>
    invoke<LoadedPlanBundle>('resetPlanExecution', { planId }),

  calibrateFromActuals: (planId: string) =>
    invoke<{
      updatedKeys: Array<{ key: string; oldMin: number; newMin: number }>;
    }>('calibrateFromActuals', { planId }),

  createPlanTask: (input: {
    planId: string;
    summary: string;
    phase: TaskPhase;
    plannedMinutes: number;
    reversibility: ReversibilityClass;
    consumesRto: boolean;
    assigneeAccountId?: string | null;
    resourceRole?: string;
    predecessorKeys?: string[];
    rollbackKeys?: string[];
    currentTimeMin?: number;
  }) => invoke<LoadedPlanBundle & { createdKey: string }>('createPlanTask', input),

  toggleCyclePreflightTest: (planId: string, currentTimeMin?: number) =>
    invoke<
      LoadedPlanBundle & {
        cycleTestAction: 'INJECTED' | 'CLEARED';
        cycleEdge: string;
      }
    >('toggleCyclePreflightTest', { planId, currentTimeMin }),

  importJiraIssuesToPlan: (input: {
    planId: string;
    issueKeys: string[];
    defaultPhase: TaskPhase;
    defaultPlannedMinutes: number;
    defaultReversibility: ReversibilityClass;
    defaultConsumesRto: boolean;
    currentTimeMin?: number;
  }) =>
    invoke<LoadedPlanBundle & { importedCount: number }>(
      'importJiraIssuesToPlan',
      input
    ),

  updateTaskScheduleMeta: (input: {
    planId: string;
    issueKey: string;
    phase?: TaskPhase;
    plannedMinutes?: number;
    reversibility?: ReversibilityClass;
    consumesRto?: boolean;
    currentTimeMin?: number;
  }) => invoke<LoadedPlanBundle>('updateTaskScheduleMeta', input),

  // --- Audit & Evidence ---
  exportAuditMarkdown: (planId: string, currentTimeMin?: number) =>
    invoke<AuditReportResponse>('exportAuditMarkdown', {
      planId,
      currentTimeMin,
    }),

  postEvidenceCommentToJira: (input: {
    planId: string;
    issueKey: string;
    currentTimeMin?: number;
  }) =>
    invoke<{
      ok: boolean;
      issueKey: string;
      commentId: string;
      verification: AuditReportResponse['verification'];
    }>('postEvidenceCommentToJira', input),
};
