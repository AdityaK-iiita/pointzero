export type RecoveryTriggerType =
  | 'TASK_FAILURE'
  | 'CONSTRAINT_VIOLATION'
  | 'DEADLINE_AT_RISK'
  | 'MANUAL_ABORT'
  | 'STATE_DIVERGENCE';

export interface RecoveryTrigger {
  id: string;
  type: RecoveryTriggerType;
  description: string;
  sourceTaskIds: string[];
}

export interface RecoveryPrerequisite {
  id: string;
  description: string;
  required: boolean;
}

export interface RecoveryOutcome {
  description: string;
  acceptableStateCriteria: string[];
}

export interface RecoveryPath {
  id: string;
  operationId: string;
  name: string;
  trigger: RecoveryTrigger;
  prerequisites: RecoveryPrerequisite[];
  recoveryTaskIds: string[];
  outcome: RecoveryOutcome;
  maximumDurationMinutes: number | null;
  authorized: boolean;
}
