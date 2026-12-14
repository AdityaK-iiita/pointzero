
import { Operation } from './operation';
import { OperationalTask } from './task';
import { validateOperationalTask, TaskValidationIssue } from './task.validation';
import {
  RecoveryPath,
  RecoveryPrerequisiteCheck,
} from './recovery';
import {
  validateRecoveryPath,
  validateRecoveryPrerequisiteChecks,
} from './recovery.validation';

export function validateOperation(
  operation: Operation,
  tasks: OperationalTask[],
  recoveryPaths: RecoveryPath[] = [],
  prerequisiteChecks: RecoveryPrerequisiteCheck[] = [],
): TaskValidationIssue[] {
  const issues: TaskValidationIssue[] = [];
  const ids = new Set(tasks.map(task => task.id));

  if (!operation.id.trim()) {
    issues.push({ code: 'MISSING_OPERATION_ID', field: 'id', message: 'Operation ID is required.' });
  }

  if (!operation.name.trim()) {
    issues.push({ code: 'MISSING_OPERATION_NAME', field: 'name', message: 'Operation name is required.' });
  }

  for (const task of tasks) {
    issues.push(...validateOperationalTask(task));

    if (task.operationId !== operation.id) {
      issues.push({ code: 'TASK_OPERATION_MISMATCH', field: 'operationId', message: 'Task belongs to another operation.' });
    }

    for (const dep of task.dependencies) {
      if (!ids.has(dep.predecessorTaskId)) {
        issues.push({ code: 'MISSING_DEPENDENCY', field: 'dependencies', message: 'Dependency task does not exist: ' + dep.predecessorTaskId });
      }
    }
  }

  if (ids.size !== tasks.length) {
    issues.push({ code: 'DUPLICATE_TASK_ID', field: 'tasks', message: 'Task IDs must be unique.' });
  }

  const recoveryIds = new Set<string>();

  for (const path of recoveryPaths) {
    issues.push(...validateRecoveryPath(path));

    if (path.operationId !== operation.id) {
      issues.push({ code: 'RECOVERY_OPERATION_MISMATCH', field: 'operationId', message: 'Recovery path belongs to another operation.' });
    }

    if (recoveryIds.has(path.id)) {
      issues.push({ code: 'DUPLICATE_RECOVERY_PATH_ID', field: 'recoveryPaths', message: 'Recovery path IDs must be unique.' });
    }

    recoveryIds.add(path.id);

    if (path.trigger.type === 'TASK_FAILURE' && path.trigger.sourceTaskIds.length === 0) {
      issues.push({ code: 'MISSING_TRIGGER_SOURCE_TASK', field: 'trigger.sourceTaskIds', message: 'A task-failure trigger must identify at least one source task.' });
    }

    for (const sourceTaskId of path.trigger.sourceTaskIds) {
      if (!ids.has(sourceTaskId)) {
        issues.push({ code: 'MISSING_TRIGGER_SOURCE_TASK', field: 'trigger.sourceTaskIds', message: 'Trigger source task does not exist: ' + sourceTaskId });
      }
    }

    for (const taskId of path.recoveryTaskIds) {
      if (!ids.has(taskId)) {
        issues.push({ code: 'MISSING_RECOVERY_TASK', field: 'recoveryTaskIds', message: 'Recovery task does not exist: ' + taskId });
      }
    }
  }

  issues.push(
    ...validateRecoveryPrerequisiteChecks(recoveryPaths, prerequisiteChecks),
  );

  if (hasDependencyCycle(tasks)) {
    issues.push({ code: 'DEPENDENCY_CYCLE', field: 'dependencies', message: 'Operation contains a circular task dependency.' });
  }

  return issues;
}

export function hasDependencyCycle(tasks: OperationalTask[]): boolean {
  const taskIds = [...new Set(tasks.map(task => task.id))].sort();
  const taskSet = new Set(taskIds);
  const indegree = new Map(taskIds.map(id => [id, 0]));
  const outgoing = new Map(taskIds.map(id => [id, [] as string[]]));

  for (const task of tasks) {
    const predecessors = new Set(task.dependencies.map(dep => dep.predecessorTaskId));

    for (const predecessor of predecessors) {
      if (!taskSet.has(predecessor)) continue;

      outgoing.get(predecessor)!.push(task.id);
      indegree.set(task.id, indegree.get(task.id)! + 1);
    }
  }

  const ready = taskIds.filter(id => indegree.get(id) === 0);
  let processed = 0;
  let queueIndex = 0;

  while (queueIndex < ready.length) {
    const current = ready[queueIndex++];
    processed++;

    for (const next of outgoing.get(current)!) {
      indegree.set(next, indegree.get(next)! - 1);

      if (indegree.get(next) === 0) {
        ready.push(next);
      }
    }
  }

  return processed !== taskIds.length;
}
