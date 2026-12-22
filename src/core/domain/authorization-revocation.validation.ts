import { AuthorizationRevocation } from './authorization-revocation';

export interface AuthorizationRevocationValidationIssue {
  code: string;
  field: string;
  message: string;
}

export function validateAuthorizationRevocation(
  revocation: AuthorizationRevocation,
): AuthorizationRevocationValidationIssue[] {
  const issues: AuthorizationRevocationValidationIssue[] = [];

  if (!revocation.id.trim()) {
    issues.push({
      code: 'MISSING_REVOCATION_ID',
      field: 'id',
      message: 'Revocation ID is required.',
    });
  }

  if (!revocation.authorizationId.trim()) {
    issues.push({
      code: 'MISSING_REVOCATION_AUTHORIZATION',
      field: 'authorizationId',
      message: 'Target authorization ID is required.',
    });
  }

  if (!revocation.operationId.trim()) {
    issues.push({
      code: 'MISSING_REVOCATION_OPERATION',
      field: 'operationId',
      message: 'Operation ID is required.',
    });
  }

  if (
    !revocation.actorId.trim() ||
    revocation.actorId === 'unknown-actor'
  ) {
    issues.push({
      code: 'INVALID_REVOCATION_ACTOR',
      field: 'actorId',
      message: 'A known revoking actor is required.',
    });
  }

  if (!revocation.reason.trim()) {
    issues.push({
      code: 'MISSING_REVOCATION_REASON',
      field: 'reason',
      message: 'A revocation reason is required.',
    });
  }

  if (!Number.isFinite(Date.parse(revocation.revokedAt))) {
    issues.push({
      code: 'INVALID_REVOCATION_TIME',
      field: 'revokedAt',
      message: 'Revocation timestamp must be valid.',
    });
  }

  if (
    !Number.isInteger(revocation.operationStateVersion) ||
    revocation.operationStateVersion < 0
  ) {
    issues.push({
      code: 'INVALID_REVOCATION_STATE_VERSION',
      field: 'operationStateVersion',
      message: 'Operation state version must be a non-negative integer.',
    });
  }

  return issues;
}