import { Operation } from './operation';
import { OperationalTask } from './task';
import { RecoveryPath, RecoveryPrerequisiteCheck } from './recovery';
import { OperationTransitionEvent } from './operation-transition-event';
import { validateOperation } from './operation.validation';
import { validateOperationTransitionHistory } from './operation-transition-history.validation';

export interface OperationIntegrityValidationIssue {
  code: string;
  field: string;
  message: string;
}

export function validateOperationIntegrity(
  operation: Operation,
  tasks: OperationalTask[],
  events: OperationTransitionEvent[],
  recoveryPaths: RecoveryPath[] = [],
  prerequisiteChecks: RecoveryPrerequisiteCheck[] = [],
): OperationIntegrityValidationIssue[] {
  const operationIssues = validateOperation(
    operation,
    tasks,
    recoveryPaths,
    prerequisiteChecks,
  );

  const historyIssues = validateOperationTransitionHistory(
    operation,
    events,
  );

  return [
    ...operationIssues,
    ...historyIssues,
  ];
}