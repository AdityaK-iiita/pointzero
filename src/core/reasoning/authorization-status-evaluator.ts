import { Operation } from '../domain/operation';
import { OperationAuthorization } from '../domain/authorization';
import { AuthorizationRevocation } from '../domain/authorization-revocation';

import { validateOperationAuthorization } from '../domain/authorization.validation';
import { validateAuthorizationRevocation } from '../domain/authorization-revocation.validation';

export type AuthorizationStatus =
  | 'ACTIVE'
  | 'STALE'
  | 'REVOKED';

export interface AuthorizationStatusContext {
  operation: Operation;
  authorization: OperationAuthorization;
  revocations: AuthorizationRevocation[];
}

export function evaluateAuthorizationStatus(
  context: AuthorizationStatusContext,
): AuthorizationStatus {
  const {
    operation,
    authorization,
    revocations,
  } = context;

  if (authorization.operationId !== operation.id) {
    throw new Error(
      'Authorization belongs to another operation.',
    );
  }

  const authorizationIssues =
    validateOperationAuthorization(authorization);

  if (authorizationIssues.length > 0) {
    throw new Error(
      `Cannot evaluate invalid authorization: ${authorizationIssues
        .map(issue => issue.code)
        .join(', ')}`,
    );
  }

  if (authorization.outcome !== 'AUTHORIZED') {
    throw new Error(
      'Cannot evaluate the status of an authorization that was not granted.',
    );
  }

  for (const revocation of revocations) {
    const issues = validateAuthorizationRevocation(revocation);

    if (issues.length > 0) {
      throw new Error(
        `Cannot evaluate invalid revocation: ${issues
          .map(issue => issue.code)
          .join(', ')}`,
      );
    }

    if (revocation.operationId !== operation.id) {
      throw new Error(
        'Revocation belongs to another operation.',
      );
    }
  }

  const isRevoked = revocations.some(
    revocation =>
      revocation.authorizationId === authorization.id,
  );

  if (isRevoked) {
    return 'REVOKED';
  }

  if (
    authorization.operationStateVersion !== operation.stateVersion
  ) {
    return 'STALE';
  }

  return 'ACTIVE';
}