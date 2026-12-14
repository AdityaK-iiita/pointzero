import { Operation } from '../domain/operation';
import { OperationalTask } from '../domain/task';
import { SafetyRequirement, SafetyCheck } from '../domain/safety';
import { RecoveryPath, RecoveryPrerequisiteCheck } from '../domain/recovery';
import { OperationAssessment } from '../domain/operation-assessment';

import { FeasibilityWindow, ResourceCapacity } from './feasibility';
import { evaluateFeasibility } from './feasibility-evaluator';
import { evaluateSafety } from './safety-evaluator';
import { evaluateRecoverability } from './recoverability-evaluator';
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
}

export function evaluateOperation(
  context: OperationAssessmentContext,
): OperationAssessment {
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
    }),

    evaluateRecoverability({
      ...shared,
      assessmentId: `${context.assessmentId}:RECOVERABILITY`,
      tasks: context.tasks,
      recoveryPaths: context.recoveryPaths,
      prerequisiteChecks: context.recoveryPrerequisiteChecks,
    }),
  ];

  return {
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
}