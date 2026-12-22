
import { Operation } from '../domain/operation';
import { OperationAssessment } from '../domain/operation-assessment';
import { OperationDecision } from '../domain/decision';
import { validateOperationAssessment } from '../domain/operation-assessment.validation';
import { validateOperationDecision } from '../domain/decision.validation';

export interface DecisionContext {
  decisionId: string;
  decidedAt: string;
  reasoningVersion: string;
  operation: Operation;
  assessment: OperationAssessment;
}

export function evaluateDecision(
  context: DecisionContext,
): OperationDecision {
  const { operation, assessment } = context;

  if (assessment.operationId !== operation.id) {
    throw new Error(
      'Cannot decide from an assessment belonging to another operation.',
    );
  }

  if (assessment.operationStateVersion !== operation.stateVersion) {
    throw new Error(
      'Cannot decide from a stale operation assessment.',
    );
  }

  if (assessment.reasoningVersion !== context.reasoningVersion) {
    throw new Error(
      'Assessment reasoning version does not match the decision context.',
    );
  }

  const assessmentIssues = validateOperationAssessment(assessment);

  if (assessmentIssues.length > 0) {
    throw new Error(
      `Cannot decide from an invalid assessment: ${assessmentIssues
        .map(issue => issue.code)
        .join(', ')}`,
    );
  }

  const outcome =
    assessment.status === 'SATISFIED'
      ? 'PERMIT'
      : assessment.status === 'VIOLATED'
        ? 'DENY'
        : 'DEFER';

  const explanation =
    outcome === 'PERMIT'
      ? 'All required operational assessment dimensions are satisfied.'
      : outcome === 'DENY'
        ? 'At least one operational assessment dimension is violated.'
        : 'The available assessment does not establish that the operation may proceed.';

  const decision: OperationDecision = {
    id: context.decisionId,
    operationId: operation.id,
    assessmentId: assessment.id,
    outcome,
    explanation,
    decidedAt: context.decidedAt,
    operationStateVersion: operation.stateVersion,
    reasoningVersion: context.reasoningVersion,
  };

  const decisionIssues = validateOperationDecision(decision);

  if (decisionIssues.length > 0) {
    throw new Error(
      `Decision invariant violation: ${decisionIssues
        .map(issue => issue.code)
        .join(', ')}`,
    );
  }

  return decision;
}
