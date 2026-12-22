import { Operation, OperationLifecycle } from '../domain/operation';
import { allowedOperationTransitions } from '../domain/operation-transition';
import { assertExpectedOperationVersion } from './operation-concurrency';

export interface OperationTransitionContext {
  operation: Operation;
  targetLifecycle: OperationLifecycle;
  transitionedAt: string;
  expectedStateVersion: number;
}

export function evaluateOperationTransition(
  context: OperationTransitionContext,
): Operation {
  const {
    operation,
    targetLifecycle,
    transitionedAt,
    expectedStateVersion,
  } = context;

  assertExpectedOperationVersion({
    operation,
    expectedStateVersion,
  });

  if (!Number.isFinite(Date.parse(transitionedAt))) {
    throw new Error('Transition timestamp must be valid.');
  }

  if (operation.lifecycle === targetLifecycle) {
    throw new Error('Operation is already in the requested lifecycle state.');
  }

  const allowed = allowedOperationTransitions.some(
    transition =>
      transition.from === operation.lifecycle &&
      transition.to === targetLifecycle,
  );

  if (!allowed) {
    throw new Error(
      `Invalid operation lifecycle transition: ${operation.lifecycle} -> ${targetLifecycle}.`,
    );
  }

  return {
    ...operation,
    lifecycle: targetLifecycle,
    updatedAt: transitionedAt,
    stateVersion: operation.stateVersion + 1,
  };
}