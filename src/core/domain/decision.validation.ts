
import {
  OperationDecision,
  OperationDecisionOutcome,
} from './decision';

export interface DecisionValidationIssue {
  code: string;
  field: string;
  message: string;
}

const validOutcomes: OperationDecisionOutcome[] = [
  'PERMIT',
  'DENY',
  'DEFER',
];

export function validateOperationDecision(
  decision: OperationDecision,
): DecisionValidationIssue[] {
  const issues: DecisionValidationIssue[] = [];

  if (!decision.id.trim()) {
    issues.push({
      code: 'MISSING_DECISION_ID',
      field: 'id',
      message: 'Decision ID is required.',
    });
  }

  if (!decision.operationId.trim()) {
    issues.push({
      code: 'MISSING_DECISION_OPERATION',
      field: 'operationId',
      message: 'Operation ID is required.',
    });
  }

  if (!decision.assessmentId.trim()) {
    issues.push({
      code: 'MISSING_DECISION_ASSESSMENT',
      field: 'assessmentId',
      message: 'Assessment ID is required.',
    });
  }

  if (!validOutcomes.includes(decision.outcome)) {
    issues.push({
      code: 'INVALID_DECISION_OUTCOME',
      field: 'outcome',
      message: 'Decision outcome is invalid.',
    });
  }

  if (!decision.explanation.trim()) {
    issues.push({
      code: 'MISSING_DECISION_EXPLANATION',
      field: 'explanation',
      message: 'Decision explanation is required.',
    });
  }

  if (!Number.isFinite(Date.parse(decision.decidedAt))) {
    issues.push({
      code: 'INVALID_DECISION_TIME',
      field: 'decidedAt',
      message: 'Decision timestamp must be valid.',
    });
  }

  if (
    !Number.isInteger(decision.operationStateVersion) ||
    decision.operationStateVersion < 0
  ) {
    issues.push({
      code: 'INVALID_DECISION_STATE_VERSION',
      field: 'operationStateVersion',
      message: 'Operation state version must be a non-negative integer.',
    });
  }

  if (!decision.reasoningVersion.trim()) {
    issues.push({
      code: 'MISSING_DECISION_REASONING_VERSION',
      field: 'reasoningVersion',
      message: 'Reasoning version is required.',
    });
  }

  return issues;
}
