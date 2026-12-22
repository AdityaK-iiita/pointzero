
import { Operation } from '../domain/operation';
import { OperationalTask } from '../domain/task';
import { SafetyRequirement, SafetyCheck } from '../domain/safety';
import { RecoveryPath, RecoveryPrerequisiteCheck } from '../domain/recovery';
import { OperationAssessment } from '../domain/operation-assessment';
import { validateOperationAssessment } from '../domain/operation-assessment.validation';
import { Claim } from '../domain/claims';
import { Observation } from '../domain/evidence';
import { FeasibilityWindow, ResourceCapacity } from './feasibility';
import { evaluateFeasibility } from './feasibility-evaluator';
import { evaluateSafety } from './safety-evaluator';
import { evaluateRecoverability } from './recoverability-evaluator';
import { evaluateClaim } from './claim-evaluator';
import { aggregateAssessmentStatus } from './assessment-aggregation';

export interface OperationAssessmentContext {
  assessmentId: string;
  evaluatedAt: string;
  reasoningVersion: string;
  operation: Operation;
  tasks: OperationalTask[];
  resourceCapacities: ResourceCapacity[];
  window: FeasibilityWindow | null;
  safetyRequirements: SafetyRequirement[];
  safetyChecks: SafetyCheck[];
  recoveryPaths: RecoveryPath[];
  recoveryPrerequisiteChecks: RecoveryPrerequisiteCheck[];
  claims: Claim[];
  observations: Observation[];
  maxEvidenceAgeMs: number;
}

export function evaluateOperation(
  context: OperationAssessmentContext,
): OperationAssessment {
  const claimIds = context.claims.map(claim => claim.id);

  if (new Set(claimIds).size !== claimIds.length) {
    throw new Error('Claim IDs must be unique within an operation assessment.');
  }

  const claimAssessments = context.claims.map(claim =>
    evaluateClaim(claim, context.observations, {
      assessmentId: `${context.assessmentId}:CLAIM:${claim.id}`,
      evaluatedAt: context.evaluatedAt,
      maxAgeMs: context.maxEvidenceAgeMs,
      operationStateVersion: context.operation.stateVersion,
      reasoningVersion: context.reasoningVersion,
    }),
  );

  const shared = {
    evaluatedAt: context.evaluatedAt,
    reasoningVersion: context.reasoningVersion,
    operation: context.operation,
  };

  const dimensions = [
    evaluateFeasibility({
      ...shared,
      assessmentId: `${context.assessmentId}:FEASIBILITY`,
      tasks: context.tasks,
      resourceCapacities: context.resourceCapacities,
      window: context.window,
    }),
    evaluateSafety({
      ...shared,
      assessmentId: `${context.assessmentId}:SAFETY`,
      requirements: context.safetyRequirements,
      checks: context.safetyChecks,
      claimAssessments,
    }),
    evaluateRecoverability({
      ...shared,
      assessmentId: `${context.assessmentId}:RECOVERABILITY`,
      tasks: context.tasks,
      recoveryPaths: context.recoveryPaths,
      prerequisiteChecks: context.recoveryPrerequisiteChecks,
      claimAssessments,
    }),
  ];

  const assessment: OperationAssessment = {
    id: context.assessmentId,
    operationId: context.operation.id,
    status: aggregateAssessmentStatus(
      dimensions.map(dimension => dimension.status),
    ),
    dimensions,
    evaluatedAt: context.evaluatedAt,
    operationStateVersion: context.operation.stateVersion,
    reasoningVersion: context.reasoningVersion,
  };

  const validationIssues = validateOperationAssessment(assessment);

  if (validationIssues.length > 0) {
    const details = validationIssues
      .map(issue => `${issue.code} (${issue.field})`)
      .join(', ');

    throw new Error(
      `Operation assessment invariant violation: ${details}`,
    );
  }

  return assessment;
}
