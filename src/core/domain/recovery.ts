import { AssessmentStatus } from './assessment';
import { DurationEstimate } from './task';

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

export interface RecoveryPrerequisiteCheck {
  id: string;
  recoveryPathId: string;
  prerequisiteId: string;
  status: AssessmentStatus;
  explanation: string;
  evidenceObservationIds: string[];
  requiredClaimAssessmentIds: string[],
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
  durationEstimate: DurationEstimate | null;
  maximumDurationMinutes: number | null;
}