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

export interface OperationOutcome {
  description: string;
  successCriteria: string[];
}

export interface OperationScope {
  included: string[];
  excluded: string[];
}

export interface Operation {
  id: string;
  name: string;
  description: string;
  outcome: OperationOutcome;
  scope: OperationScope;
  lifecycle: OperationLifecycle;
  createdAt: string;
  updatedAt: string;
  stateVersion: number;
}
