
import { AssessmentStatus } from './assessment';
import {
  RecoveryPath,
  RecoveryPrerequisiteCheck,
  RecoveryTriggerType,
} from './recovery';
import { validateDurationEstimate } from './task.validation';

export interface RecoveryValidationIssue {
  code: string;
  field: string;
  message: string;
}

const triggerTypes: RecoveryTriggerType[] = [
  'TASK_FAILURE',
  'CONSTRAINT_VIOLATION',
  'DEADLINE_AT_RISK',
  'MANUAL_ABORT',
  'STATE_DIVERGENCE',
];

const assessmentStatuses: AssessmentStatus[] = [
  'SATISFIED',
  'VIOLATED',
  'UNKNOWN',
  'NOT_APPLICABLE',
];

export function validateRecoveryPath(
  path: RecoveryPath,
): RecoveryValidationIssue[] {
  const issues: RecoveryValidationIssue[] = [];

  if (!path.id.trim()) {
    issues.push({ code: 'MISSING_RECOVERY_ID', field: 'id', message: 'Recovery path ID is required.' });
  }
  if (!path.operationId.trim()) {
    issues.push({ code: 'MISSING_OPERATION_ID', field: 'operationId', message: 'Operation ID is required.' });
  }
  if (!path.name.trim()) {
    issues.push({ code: 'MISSING_RECOVERY_NAME', field: 'name', message: 'Recovery path name is required.' });
  }
  if (!path.trigger.id.trim()) {
    issues.push({ code: 'MISSING_TRIGGER_ID', field: 'trigger.id', message: 'Recovery trigger ID is required.' });
  }
  if (!triggerTypes.includes(path.trigger.type)) {
    issues.push({ code: 'INVALID_RECOVERY_TRIGGER', field: 'trigger.type', message: 'Recovery trigger type is invalid.' });
  }
  if (!path.trigger.description.trim()) {
    issues.push({ code: 'MISSING_TRIGGER_DESCRIPTION', field: 'trigger.description', message: 'Recovery trigger description is required.' });
  }
  if (!path.outcome.description.trim()) {
    issues.push({ code: 'MISSING_RECOVERY_OUTCOME', field: 'outcome.description', message: 'Recovery outcome description is required.' });
  }
  if (
    path.outcome.acceptableStateCriteria.length === 0 ||
    path.outcome.acceptableStateCriteria.some(value => !value.trim())
  ) {
    issues.push({ code: 'INVALID_RECOVERY_CRITERIA', field: 'outcome.acceptableStateCriteria', message: 'Recovery needs non-empty acceptable-state criteria.' });
  }
  if (path.prerequisites.some(item => !item.id.trim())) {
    issues.push({ code: 'MISSING_RECOVERY_PREREQUISITE_ID', field: 'prerequisites', message: 'Every recovery prerequisite needs an ID.' });
  }
  if (path.prerequisites.some(item => !item.description.trim())) {
    issues.push({ code: 'MISSING_RECOVERY_PREREQUISITE_DESCRIPTION', field: 'prerequisites', message: 'Every recovery prerequisite needs a description.' });
  }
  if (path.trigger.sourceTaskIds.some(id => !id.trim())) {
    issues.push({ code: 'MISSING_TRIGGER_SOURCE_TASK_ID', field: 'trigger.sourceTaskIds', message: 'Trigger source task IDs cannot be empty.' });
  }
  if (new Set(path.trigger.sourceTaskIds).size !== path.trigger.sourceTaskIds.length) {
    issues.push({ code: 'DUPLICATE_TRIGGER_SOURCE_TASK', field: 'trigger.sourceTaskIds', message: 'Trigger source task IDs must be unique.' });
  }
  if (path.recoveryTaskIds.some(id => !id.trim())) {
    issues.push({ code: 'MISSING_RECOVERY_TASK_ID', field: 'recoveryTaskIds', message: 'Recovery task IDs cannot be empty.' });
  }
  if (new Set(path.prerequisites.map(item => item.id)).size !== path.prerequisites.length) {
    issues.push({ code: 'DUPLICATE_RECOVERY_PREREQUISITE', field: 'prerequisites', message: 'Recovery prerequisite IDs must be unique.' });
  }
  if (new Set(path.recoveryTaskIds).size !== path.recoveryTaskIds.length) {
    issues.push({ code: 'DUPLICATE_RECOVERY_TASK', field: 'recoveryTaskIds', message: 'Recovery task IDs must be unique.' });
  }

  if (path.durationEstimate !== null && path.durationEstimate !== undefined) {
    issues.push(
      ...validateDurationEstimate(path.durationEstimate).map(issue => ({
        ...issue,
        field: 'durationEstimate.' + issue.field,
      })),
    );
  }

  if (
    path.maximumDurationMinutes !== null &&
    (!Number.isFinite(path.maximumDurationMinutes) || path.maximumDurationMinutes < 0)
  ) {
    issues.push({ code: 'INVALID_RECOVERY_DURATION', field: 'maximumDurationMinutes', message: 'Maximum recovery duration must be finite and non-negative.' });
  }

  return issues;
}

export function validateRecoveryPrerequisiteCheck(
  check: RecoveryPrerequisiteCheck,
): RecoveryValidationIssue[] {
  const issues: RecoveryValidationIssue[] = [];

  if (!check.id.trim()) {
    issues.push({ code: 'MISSING_RECOVERY_CHECK_ID', field: 'id', message: 'Prerequisite check ID is required.' });
  }
  if (!check.recoveryPathId.trim()) {
    issues.push({ code: 'MISSING_RECOVERY_CHECK_PATH_ID', field: 'recoveryPathId', message: 'Prerequisite check must reference a recovery path.' });
  }
  if (!check.prerequisiteId.trim()) {
    issues.push({ code: 'MISSING_RECOVERY_CHECK_PREREQUISITE_ID', field: 'prerequisiteId', message: 'Prerequisite check must reference a prerequisite.' });
  }
  if (!assessmentStatuses.includes(check.status)) {
    issues.push({ code: 'INVALID_RECOVERY_CHECK_STATUS', field: 'status', message: 'Prerequisite check status is invalid.' });
  }
  if (!check.explanation.trim()) {
    issues.push({ code: 'MISSING_RECOVERY_CHECK_EXPLANATION', field: 'explanation', message: 'Prerequisite check explanation is required.' });
  }
  if (check.evidenceObservationIds.some(id => !id.trim())) {
    issues.push({ code: 'MISSING_RECOVERY_CHECK_EVIDENCE_ID', field: 'evidenceObservationIds', message: 'Evidence observation IDs cannot be empty.' });
  }
  if (new Set(check.evidenceObservationIds).size !== check.evidenceObservationIds.length) {
    issues.push({ code: 'DUPLICATE_RECOVERY_CHECK_EVIDENCE', field: 'evidenceObservationIds', message: 'Evidence observation IDs must be unique.' });
  }
  if (check.requiredClaimAssessmentIds.some(id => !id.trim())) {
    issues.push({ code: 'EMPTY_REQUIRED_CLAIM_ASSESSMENT_ID', field: 'requiredClaimAssessmentIds', message: 'Required claim assessment IDs cannot be empty.' });
  }
  if (new Set(check.requiredClaimAssessmentIds).size !== check.requiredClaimAssessmentIds.length) {
    issues.push({ code: 'DUPLICATE_REQUIRED_CLAIM_ASSESSMENT_ID', field: 'requiredClaimAssessmentIds', message: 'Required claim assessment IDs must be unique.' });
  }

  return issues;
}

export function validateRecoveryPrerequisiteChecks(
  paths: RecoveryPath[],
  checks: RecoveryPrerequisiteCheck[],
): RecoveryValidationIssue[] {
  const issues: RecoveryValidationIssue[] = [];
  const pathsById = new Map(paths.map(path => [path.id, path]));
  const checkIds = new Set<string>();
  const checkedPairs = new Set<string>();

  for (const check of checks) {
    issues.push(...validateRecoveryPrerequisiteCheck(check));

    if (checkIds.has(check.id)) {
      issues.push({ code: 'DUPLICATE_RECOVERY_CHECK_ID', field: 'checks', message: 'Prerequisite check IDs must be unique.' });
    }
    checkIds.add(check.id);

    const path = pathsById.get(check.recoveryPathId);
    if (!path) {
      issues.push({ code: 'UNKNOWN_RECOVERY_CHECK_PATH', field: 'recoveryPathId', message: 'Prerequisite check references an unknown recovery path.' });
      continue;
    }

    if (!path.prerequisites.some(item => item.id === check.prerequisiteId)) {
      issues.push({ code: 'UNKNOWN_RECOVERY_CHECK_PREREQUISITE', field: 'prerequisiteId', message: 'Prerequisite check references an unknown prerequisite.' });
    }

    const pair = JSON.stringify([check.recoveryPathId, check.prerequisiteId]);
    if (checkedPairs.has(pair)) {
      issues.push({ code: 'DUPLICATE_RECOVERY_PREREQUISITE_CHECK', field: 'checks', message: 'A recovery prerequisite can have only one check per recovery path.' });
    }
    checkedPairs.add(pair);
  }

  return issues;
}
