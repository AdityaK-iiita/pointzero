import { Operation } from '../domain/operation';
import { OperationTransitionEvent } from '../domain/operation-transition-event';
import { evaluateOperationTransition } from './operation-transition-evaluator';

export interface OperationTransitionEventContext {
  eventId: string;
  actorId: string;
  reason: string;
  transitionedAt: string;
  operation: Operation;
  targetLifecycle: Operation['lifecycle'];
  expectedStateVersion: number;
}

export interface OperationTransitionResult {
  operation: Operation;
  event: OperationTransitionEvent;
}

export function evaluateOperationTransitionEvent(
  context: OperationTransitionEventContext,
): OperationTransitionResult {
  const { operation } = context;

  if (!context.actorId.trim() || context.actorId === 'unknown-actor') {
    throw new Error('A known transition actor is required.');
  }

  if (!context.eventId.trim()) {
    throw new Error('Transition event ID is required.');
  }

  if (!context.reason.trim()) {
    throw new Error('Transition reason is required.');
  }

  const updatedOperation = evaluateOperationTransition({
    operation,
    targetLifecycle: context.targetLifecycle,
    transitionedAt: context.transitionedAt,
    expectedStateVersion: context.expectedStateVersion,
  });

  const event: OperationTransitionEvent = {
    id: context.eventId,
    operationId: operation.id,
    from: operation.lifecycle,
    to: updatedOperation.lifecycle,
    actorId: context.actorId,
    reason: context.reason,
    transitionedAt: context.transitionedAt,
    previousStateVersion: operation.stateVersion,
    resultingStateVersion: updatedOperation.stateVersion,
  };

  return {
    operation: updatedOperation,
    event,
  };
}