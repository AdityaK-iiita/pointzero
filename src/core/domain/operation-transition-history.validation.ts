import { Operation } from './operation';
import { OperationTransitionEvent } from './operation-transition-event';
import { validateOperationTransitionEvent } from './operation-transition-event.validation';

export interface OperationTransitionHistoryValidationIssue {
  code: string;
  field: string;
  message: string;
}

export function validateOperationTransitionHistory(
  operation: Operation,
  events: OperationTransitionEvent[],
): OperationTransitionHistoryValidationIssue[] {
  const issues: OperationTransitionHistoryValidationIssue[] = [];
  const seenIds = new Set<string>();

  if (!Number.isInteger(operation.stateVersion) || operation.stateVersion < 0) {
    issues.push({
      code: 'INVALID_OPERATION_STATE_VERSION',
      field: 'stateVersion',
      message: 'Operation state version must be a non-negative integer.',
    });
  }

  for (let index = 0; index < events.length; index++) {
    const event = events[index];
    const eventIssues = validateOperationTransitionEvent(event);

    for (const issue of eventIssues) {
      issues.push({
        code: issue.code,
        field: `events[${index}].${issue.field}`,
        message: issue.message,
      });
    }

    if (event.operationId !== operation.id) {
      issues.push({
        code: 'TRANSITION_HISTORY_OPERATION_MISMATCH',
        field: `events[${index}].operationId`,
        message: 'Transition event belongs to another operation.',
      });
    }

    if (seenIds.has(event.id)) {
      issues.push({
        code: 'DUPLICATE_TRANSITION_EVENT_ID',
        field: `events[${index}].id`,
        message: 'Transition event IDs must be unique.',
      });
    }

    seenIds.add(event.id);

    if (index === 0) {
      continue;
    }

    const previous = events[index - 1];

    if (event.previousStateVersion !== previous.resultingStateVersion) {
      issues.push({
        code: 'BROKEN_TRANSITION_VERSION_CONTINUITY',
        field: `events[${index}].previousStateVersion`,
        message: 'Transition event versions are not continuous.',
      });
    }

    if (event.from !== previous.to) {
      issues.push({
        code: 'BROKEN_TRANSITION_LIFECYCLE_CONTINUITY',
        field: `events[${index}].from`,
        message: 'Transition lifecycle does not continue from the previous event.',
      });
    }

    if (
      Number.isFinite(Date.parse(event.transitionedAt)) &&
      Number.isFinite(Date.parse(previous.transitionedAt)) &&
      Date.parse(event.transitionedAt) < Date.parse(previous.transitionedAt)
    ) {
      issues.push({
        code: 'NON_CHRONOLOGICAL_TRANSITION_HISTORY',
        field: `events[${index}].transitionedAt`,
        message: 'Transition timestamps must be chronological.',
      });
    }
  }

  if (events.length > 0) {
    const lastEvent = events[events.length - 1];

    if (lastEvent.to !== operation.lifecycle) {
      issues.push({
        code: 'TRANSITION_HISTORY_LIFECYCLE_MISMATCH',
        field: 'lifecycle',
        message: 'Latest transition does not match the operation lifecycle.',
      });
    }

    if (lastEvent.resultingStateVersion !== operation.stateVersion) {
      issues.push({
        code: 'TRANSITION_HISTORY_VERSION_MISMATCH',
        field: 'stateVersion',
        message: 'Latest transition does not match the operation state version.',
      });
    }
  }

  return issues;
}