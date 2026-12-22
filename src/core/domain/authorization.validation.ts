import {
  OperationAuthorization,
  AuthorizationOutcome,
} from './authorization';

export interface AuthorizationValidationIssue {
  code: string;
  field: string;
  message: string;
}

const validOutcomes: AuthorizationOutcome[] = [
  'AUTHORIZED',
  'REJECTED',
];

export function validateOperationAuthorization(
  authorization: OperationAuthorization,
): AuthorizationValidationIssue[] {
  const issues: AuthorizationValidationIssue[] = [];

  if (!authorization.id.trim()) {
    issues.push({
      code: 'MISSING_AUTHORIZATION_ID',
      field: 'id',
      message: 'Authorization ID is required.',
    });
  }

  if (!authorization.operationId.trim()) {
    issues.push({
      code: 'MISSING_AUTHORIZATION_OPERATION',
      field: 'operationId',
      message: 'Operation ID is required.',
    });
  }

  if (!authorization.decisionId.trim()) {
    issues.push({
      code: 'MISSING_AUTHORIZATION_DECISION',
      field: 'decisionId',
      message: 'Decision ID is required.',
    });
  }

  if (
    !authorization.actorId.trim() ||
    authorization.actorId === 'unknown-actor'
  ) {
    issues.push({
      code: 'INVALID_AUTHORIZATION_ACTOR',
      field: 'actorId',
      message: 'A known authorizing actor is required.',
    });
  }

  if (!validOutcomes.includes(authorization.outcome)) {
    issues.push({
      code: 'INVALID_AUTHORIZATION_OUTCOME',
      field: 'outcome',
      message: 'Authorization outcome is invalid.',
    });
  }

  if (!authorization.explanation.trim()) {
    issues.push({
      code: 'MISSING_AUTHORIZATION_EXPLANATION',
      field: 'explanation',
      message: 'Authorization explanation is required.',
    });
  }

  if (!Number.isFinite(Date.parse(authorization.authorizedAt))) {
    issues.push({
      code: 'INVALID_AUTHORIZATION_TIME',
      field: 'authorizedAt',
      message: 'Authorization timestamp must be valid.',
    });
  }

  if (
    !Number.isInteger(authorization.operationStateVersion) ||
    authorization.operationStateVersion < 0
  ) {
    issues.push({
      code: 'INVALID_AUTHORIZATION_STATE_VERSION',
      field: 'operationStateVersion',
      message: 'Operation state version must be a non-negative integer.',
    });
  }

  return issues;
}