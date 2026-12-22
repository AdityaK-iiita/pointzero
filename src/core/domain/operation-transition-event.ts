import { OperationLifecycle } from './operation';

export interface OperationTransitionEvent {
  id: string;
  operationId: string;
  from: OperationLifecycle;
  to: OperationLifecycle;
  actorId: string;
  reason: string;
  transitionedAt: string;
  previousStateVersion: number;
  resultingStateVersion: number;
}