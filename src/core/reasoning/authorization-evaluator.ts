import { Operation } from '../domain/operation';
import { OperationDecision } from '../domain/decision';
import { OperationAuthorization } from '../domain/authorization';
import { OperationalApproverRegistry } from '../domain/approver';

import { validateOperationDecision } from '../domain/decision.validation';
import { validateOperationAuthorization } from '../domain/authorization.validation';
import { validateOperationalApproverRegistry } from '../domain/approver.validation';

export interface AuthorizationContext {
  authorizationId: string;
  authorizedAt: string;
  actorId: string;
  explanation: string;
  operation: Operation;
  decision: OperationDecision;
  approverRegistry: OperationalApproverRegistry;
}

export function evaluateAuthorization(
  context: AuthorizationContext,
): OperationAuthorization {
  const { operation, decision, approverRegistry } = context;

  if (decision.operationId !== operation.id) {
    throw new Error(
      'Cannot authorize a decision belonging to another operation.',
    );
  }

  if (decision.operationStateVersion !== operation.stateVersion) {
    throw new Error(
      'Cannot authorize a decision for a stale operation state.',
    );
  }

  const decisionIssues = validateOperationDecision(decision);

  if (decisionIssues.length > 0) {
    throw new Error(
      `Cannot authorize an invalid decision: ${decisionIssues
        .map(issue => issue.code)
        .join(', ')}`,
    );
  }

  if (decision.outcome !== 'PERMIT') {
    throw new Error(
      `Cannot authorize an operation with a ${decision.outcome} decision.`,
    );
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

  const authorization: OperationAuthorization = {
    id: context.authorizationId,
    operationId: operation.id,
    decisionId: decision.id,
    actorId: context.actorId,
    outcome: 'AUTHORIZED',
    explanation: context.explanation,
    authorizedAt: context.authorizedAt,
    operationStateVersion: operation.stateVersion,
  };

  const authorizationIssues =
    validateOperationAuthorization(authorization);

  if (authorizationIssues.length > 0) {
    throw new Error(
      `Authorization invariant violation: ${authorizationIssues
        .map(issue => issue.code)
        .join(', ')}`,
    );
  }

  return authorization;
}