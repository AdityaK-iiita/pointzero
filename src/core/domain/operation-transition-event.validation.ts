import { OperationLifecycle } from './operation';
import { OperationTransitionEvent } from './operation-transition-event';

export interface OperationTransitionEventValidationIssue {
  code: string;
  field: string;
  message: string;
}

const validLifecycles: OperationLifecycle[] = [
  'DRAFT',
  'PLANNED',
  'READY',
  'IN_PROGRESS',
  'PAUSED',
  'RECOVERING',
  'COMPLETED',
  'FAILED',
  'CANCELLED',
];

export function validateOperationTransitionEvent(
  event: OperationTransitionEvent,
): OperationTransitionEventValidationIssue[] {
  const issues: OperationTransitionEventValidationIssue[] = [];

  if (!event.id.trim()) {
    issues.push({
      code: 'MISSING_TRANSITION_EVENT_ID',
      field: 'id',
      message: 'Transition event ID is required.',
    });
  }

  if (!event.operationId.trim()) {
    issues.push({
      code: 'MISSING_TRANSITION_EVENT_OPERATION',
      field: 'operationId',
      message: 'Operation ID is required.',
    });
  }

  if (!validLifecycles.includes(event.from)) {
    issues.push({
      code: 'INVALID_TRANSITION_SOURCE',
      field: 'from',
      message: 'Transition source lifecycle is invalid.',
    });
  }

  if (!validLifecycles.includes(event.to)) {
    issues.push({
      code: 'INVALID_TRANSITION_TARGET',
      field: 'to',
      message: 'Transition target lifecycle is invalid.',
    });
  }

  if (event.from === event.to) {
    issues.push({
      code: 'UNCHANGED_TRANSITION_STATE',
      field: 'to',
      message: 'Transition must change the lifecycle state.',
    });
  }

  if (!event.actorId.trim() || event.actorId === 'unknown-actor') {
    issues.push({
      code: 'INVALID_TRANSITION_ACTOR',
      field: 'actorId',
      message: 'A known transition actor is required.',
    });
  }

  if (!event.reason.trim()) {
    issues.push({
      code: 'MISSING_TRANSITION_REASON',
      field: 'reason',
      message: 'Transition reason is required.',
    });
  }

  if (!Number.isFinite(Date.parse(event.transitionedAt))) {
    issues.push({
      code: 'INVALID_TRANSITION_TIMESTAMP',
      field: 'transitionedAt',
      message: 'Transition timestamp must be valid.',
    });
  }

  if (
    !Number.isInteger(event.previousStateVersion) ||
    event.previousStateVersion < 0
  ) {
    issues.push({
      code: 'INVALID_PREVIOUS_STATE_VERSION',
      field: 'previousStateVersion',
      message: 'Previous state version must be a non-negative integer.',
    });
  }

  if (
    !Number.isInteger(event.resultingStateVersion) ||
    event.resultingStateVersion !== event.previousStateVersion + 1
  ) {
    issues.push({
      code: 'INVALID_RESULTING_STATE_VERSION',
      field: 'resultingStateVersion',
      message: 'Resulting state version must increment exactly once.',
    });
  }

  return issues;
}