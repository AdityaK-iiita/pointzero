import { OperationLifecycle } from './operation';

export interface OperationTransition {
  from: OperationLifecycle;
  to: OperationLifecycle;
}

export const allowedOperationTransitions: OperationTransition[] = [
  { from: 'DRAFT', to: 'PLANNED' },
  { from: 'DRAFT', to: 'CANCELLED' },

  { from: 'PLANNED', to: 'READY' },
  { from: 'PLANNED', to: 'DRAFT' },
  { from: 'PLANNED', to: 'CANCELLED' },

  { from: 'READY', to: 'IN_PROGRESS' },
  { from: 'READY', to: 'PAUSED' },
  { from: 'READY', to: 'CANCELLED' },

  { from: 'IN_PROGRESS', to: 'PAUSED' },
  { from: 'IN_PROGRESS', to: 'RECOVERING' },
  { from: 'IN_PROGRESS', to: 'COMPLETED' },
  { from: 'IN_PROGRESS', to: 'FAILED' },
  { from: 'IN_PROGRESS', to: 'CANCELLED' },

  { from: 'PAUSED', to: 'READY' },
  { from: 'PAUSED', to: 'IN_PROGRESS' },
  { from: 'PAUSED', to: 'RECOVERING' },
  { from: 'PAUSED', to: 'CANCELLED' },

  { from: 'RECOVERING', to: 'IN_PROGRESS' },
  { from: 'RECOVERING', to: 'PAUSED' },
  { from: 'RECOVERING', to: 'FAILED' },
  { from: 'RECOVERING', to: 'CANCELLED' },
];