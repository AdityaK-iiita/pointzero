import { Operation } from '../domain/operation';
import { OperationAuthorization } from '../domain/authorization';
import { AuthorizationRevocation } from '../domain/authorization-revocation';
import { OperationalApproverRegistry } from '../domain/approver';

import { validateOperationAuthorization } from '../domain/authorization.validation';
import { validateAuthorizationRevocation } from '../domain/authorization-revocation.validation';
import { validateOperationalApproverRegistry } from '../domain/approver.validation';

export interface AuthorizationRevocationContext {
  revocationId: string;
  revokedAt: string;
  actorId: string;
  reason: string;
  operation: Operation;
  authorization: OperationAuthorization;
  approverRegistry: OperationalApproverRegistry;
}

export function evaluateAuthorizationRevocation(
  context: AuthorizationRevocationContext,
): AuthorizationRevocation {
  const {
    operation,
    authorization,
    approverRegistry,
  } = context;

  if (authorization.operationId !== operation.id) {
    throw new Error(
      'Cannot revoke an authorization belonging to another operation.',
    );
  }

  const authorizationIssues =
    validateOperationAuthorization(authorization);

  if (authorizationIssues.length > 0) {
    throw new Error(
      `Cannot revoke an invalid authorization: ${authorizationIssues
        .map(issue => issue.code)
        .join(', ')}`,
    );
  }

  if (authorization.outcome !== 'AUTHORIZED') {
    throw new Error('Cannot revoke an authorization that was not granted.');
  }

  const registryIssues =
    validateOperationalApproverRegistry(approverRegistry);

  if (registryIssues.length > 0) {
    throw new Error(
      `Invalid operational approver registry: ${registryIssues
        .map(issue => issue.code)
        .join(', ')}`,
    );
  }

  const approver = approverRegistry.approvers.find(
    candidate => candidate.actorId === context.actorId,
  );

  if (!approver || !approver.active) {
    throw new Error(
      'Actor is not an active designated operational approver.',
    );
  }

  const revocation: AuthorizationRevocation = {
    id: context.revocationId,
    authorizationId: authorization.id,
    operationId: operation.id,
    actorId: context.actorId,
    reason: context.reason,
    revokedAt: context.revokedAt,
    operationStateVersion: operation.stateVersion,
  };

  const revocationIssues =
    validateAuthorizationRevocation(revocation);

  if (revocationIssues.length > 0) {
    throw new Error(
      `Authorization revocation invariant violation: ${revocationIssues
        .map(issue => issue.code)
        .join(', ')}`,
    );
  }

  return revocation;
}