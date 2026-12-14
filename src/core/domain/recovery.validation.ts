import { RecoveryPath, RecoveryTriggerType } from './recovery';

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

export function validateRecoveryPath(path: RecoveryPath): RecoveryValidationIssue[] {
  const issues: RecoveryValidationIssue[] = [];

  if (!path.id.trim()) issues.push({ code: 'MISSING_RECOVERY_ID', field: 'id', message: 'Recovery path ID is required.' });
  if (!path.operationId.trim()) issues.push({ code: 'MISSING_OPERATION_ID', field: 'operationId', message: 'Operation ID is required.' });
  if (!path.name.trim()) issues.push({ code: 'MISSING_RECOVERY_NAME', field: 'name', message: 'Recovery path name is required.' });
  if (!path.trigger.id.trim()) issues.push({ code: 'MISSING_TRIGGER_ID', field: 'trigger.id', message: 'Recovery trigger ID is required.' });
  if (!triggerTypes.includes(path.trigger.type)) issues.push({ code: 'INVALID_RECOVERY_TRIGGER', field: 'trigger.type', message: 'Recovery trigger type is invalid.' });
  if (!path.trigger.description.trim()) issues.push({ code: 'MISSING_TRIGGER_DESCRIPTION', field: 'trigger.description', message: 'Recovery trigger description is required.' });
  if (!path.outcome.description.trim()) issues.push({ code: 'MISSING_RECOVERY_OUTCOME', field: 'outcome.description', message: 'Recovery outcome description is required.' });
  if (path.outcome.acceptableStateCriteria.length === 0 || path.outcome.acceptableStateCriteria.some(value => !value.trim())) issues.push({ code: 'INVALID_RECOVERY_CRITERIA', field: 'outcome.acceptableStateCriteria', message: 'Recovery needs non-empty acceptable-state criteria.' });
  if (path.prerequisites.some(item => !item.id.trim())) issues.push({ code: 'MISSING_RECOVERY_PREREQUISITE_ID', field: 'prerequisites', message: 'Every recovery prerequisite needs an ID.' });
  if (path.prerequisites.some(item => !item.description.trim())) issues.push({ code: 'MISSING_RECOVERY_PREREQUISITE_DESCRIPTION', field: 'prerequisites', message: 'Every recovery prerequisite needs a description.' });
  if (path.trigger.sourceTaskIds.some(id => !id.trim())) issues.push({ code: 'MISSING_TRIGGER_SOURCE_TASK_ID', field: 'trigger.sourceTaskIds', message: 'Trigger source task IDs cannot be empty.' });
  if (new Set(path.trigger.sourceTaskIds).size !== path.trigger.sourceTaskIds.length) issues.push({ code: 'DUPLICATE_TRIGGER_SOURCE_TASK', field: 'trigger.sourceTaskIds', message: 'Trigger source task IDs must be unique.' });
  if (path.recoveryTaskIds.some(id => !id.trim())) issues.push({ code: 'MISSING_RECOVERY_TASK_ID', field: 'recoveryTaskIds', message: 'Recovery task IDs cannot be empty.' });
  if (new Set(path.prerequisites.map(item => item.id)).size !== path.prerequisites.length) issues.push({ code: 'DUPLICATE_RECOVERY_PREREQUISITE', field: 'prerequisites', message: 'Recovery prerequisite IDs must be unique.' });
  if (new Set(path.recoveryTaskIds).size !== path.recoveryTaskIds.length) issues.push({ code: 'DUPLICATE_RECOVERY_TASK', field: 'recoveryTaskIds', message: 'Recovery task IDs must be unique.' });
  if (path.maximumDurationMinutes !== null && (!Number.isFinite(path.maximumDurationMinutes) || path.maximumDurationMinutes < 0)) issues.push({ code: 'INVALID_RECOVERY_DURATION', field: 'maximumDurationMinutes', message: 'Maximum recovery duration must be finite and non-negative.' });

  return issues;
}
