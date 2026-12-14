export type TaskLifecycle =
  | 'NOT_STARTED'
  | 'READY'
  | 'IN_PROGRESS'
  | 'BLOCKED'
  | 'COMPLETED'
  | 'FAILED'
  | 'SKIPPED';

export type Reversibility =
  | 'REVERSIBLE'
  | 'COMPENSATABLE'
  | 'IRREVERSIBLE'
  | 'UNKNOWN';

export interface DurationEstimate {
  minimumMinutes: number;
  expectedMinutes: number;
  maximumMinutes: number;
}

export interface TaskDependency {
  predecessorTaskId: string;
  relationship: 'FINISH_TO_START';
}

export interface ResourceRequirement {
  resourceId: string;
  requiredUnits: number;
}

export interface OperationalTask {
  id: string;
  operationId: string;
  name: string;
  description: string;
  lifecycle: TaskLifecycle;
  dependencies: TaskDependency[];
  requiredResources: ResourceRequirement[];
  duration: DurationEstimate | null;
  reversibility: Reversibility;
}
