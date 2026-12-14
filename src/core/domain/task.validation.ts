import { DurationEstimate, OperationalTask } from './task';

export interface TaskValidationIssue {
  code: string;
  field: string;
  message: string;
}

export function validateDurationEstimate(value: DurationEstimate): TaskValidationIssue[] {
  const issues: TaskValidationIssue[] = [];
  const values = [value.minimumMinutes, value.expectedMinutes, value.maximumMinutes];
  if (!values.every(Number.isFinite)) {
    issues.push({ code: 'INVALID_DURATION', field: 'duration', message: 'Duration values must be finite numbers.' });
    return issues;
  }
  if (values.some((v) => v < 0)) {
    issues.push({ code: 'NEGATIVE_DURATION', field: 'duration', message: 'Duration values cannot be negative.' });
  }
  if (value.minimumMinutes > value.expectedMinutes || value.expectedMinutes > value.maximumMinutes) {
    issues.push({ code: 'INVALID_DURATION_RANGE', field: 'duration', message: 'Duration must satisfy minimum <= expected <= maximum.' });
  }
  return issues;
}

export function validateOperationalTask(task: OperationalTask): TaskValidationIssue[] {
  const issues: TaskValidationIssue[] = [];
  if (!task.id.trim()) issues.push({ code: 'MISSING_TASK_ID', field: 'id', message: 'Task ID is required.' });
  if (!task.operationId.trim()) issues.push({ code: 'MISSING_OPERATION_ID', field: 'operationId', message: 'Operation ID is required.' });
  if (!task.name.trim()) issues.push({ code: 'MISSING_TASK_NAME', field: 'name', message: 'Task name is required.' });
  if (task.duration) issues.push(...validateDurationEstimate(task.duration));
  const dependencyIds = task.dependencies.map((d) => d.predecessorTaskId);
  if (dependencyIds.includes(task.id)) issues.push({ code: 'SELF_DEPENDENCY', field: 'dependencies', message: 'A task cannot depend on itself.' });
  if (new Set(dependencyIds).size !== dependencyIds.length) issues.push({ code: 'DUPLICATE_DEPENDENCY', field: 'dependencies', message: 'Dependency references must be unique.' });
  if (task.requiredResources.some((r) => !r.resourceId.trim() || !Number.isFinite(r.requiredUnits) || r.requiredUnits <= 0)) {
    issues.push({ code: 'INVALID_RESOURCE_REQUIREMENT', field: 'requiredResources', message: 'Resources need an ID and a finite positive unit requirement.' });
  }
  return issues;
}
