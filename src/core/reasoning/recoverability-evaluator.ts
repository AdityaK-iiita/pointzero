import { DimensionAssessment, AssessmentFinding } from '../domain/assessment';
import { Operation } from '../domain/operation';
import { OperationalTask } from '../domain/task';
import {
  RecoveryPath,
  RecoveryPrerequisiteCheck,
} from '../domain/recovery';
import { aggregateAssessmentStatus } from './assessment-aggregation';
import { ClaimAssessment } from '../domain/claims';
import { resolveClaimDependencies } from './claim-dependency';

export interface RecoverabilityContext {
  assessmentId: string;
  evaluatedAt: string;
  reasoningVersion: string;
  operation: Operation;
  tasks: OperationalTask[];
  recoveryPaths: RecoveryPath[];
  prerequisiteChecks: RecoveryPrerequisiteCheck[];
  claimAssessments: ClaimAssessment[];
}

export function evaluateRecoverability(
  context: RecoverabilityContext,
): DimensionAssessment {
  const findings: AssessmentFinding[] = [];
  const taskIds = new Set(context.tasks.map(task => task.id));

  const reference = {
    entityType: 'OPERATION' as const,
    entityId: context.operation.id,
  };

  if (context.recoveryPaths.length === 0) {
    findings.push({
      code: 'NO_RECOVERY_PATH',
      status: 'UNKNOWN',
      message: 'No recovery path is defined for this operation.',
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  for (const path of context.recoveryPaths) {
    if (path.operationId !== context.operation.id) {
      findings.push({
        code: 'RECOVERY_OPERATION_MISMATCH',
        status: 'UNKNOWN',
        message: `Recovery path "${path.name}" belongs to another operation.`,
        reference,
    claimAssessmentIds: [],
        evidenceObservationIds: [],
      });
      continue;
    }

    for (const taskId of path.recoveryTaskIds) {
      if (!taskIds.has(taskId)) {
        findings.push({
          code: 'RECOVERY_TASK_MISSING',
          status: 'VIOLATED',
          message: `Recovery task "${taskId}" does not exist.`,
          reference,
    claimAssessmentIds: [],
          evidenceObservationIds: [],
        });
      }
    }

    for (const taskId of path.trigger.sourceTaskIds) {
      if (!taskIds.has(taskId)) {
        findings.push({
          code: 'RECOVERY_TRIGGER_TASK_MISSING',
          status: 'VIOLATED',
          message: `Trigger source task "${taskId}" does not exist.`,
          reference,
    claimAssessmentIds: [],
          evidenceObservationIds: [],
        });
      }
    }

    for (const prerequisite of path.prerequisites) {
      if (!prerequisite.required) continue;

      const matches = context.prerequisiteChecks.filter(
        check =>
          check.recoveryPathId === path.id &&
          check.prerequisiteId === prerequisite.id,
      );

      if (matches.length === 0) {
        findings.push({
          code: 'RECOVERY_PREREQUISITE_UNKNOWN',
          status: 'UNKNOWN',
          message: `Required prerequisite "${prerequisite.description}" has not been assessed.`,
          reference,
    claimAssessmentIds: [],
          evidenceObservationIds: [],
        });
        continue;
      }

      if (matches.length > 1) {
        findings.push({
          code: 'RECOVERY_PREREQUISITE_AMBIGUOUS',
          status: 'UNKNOWN',
          message: `Multiple checks exist for prerequisite "${prerequisite.description}".`,
          reference,
    claimAssessmentIds: [],
          evidenceObservationIds: [],
        });
        continue;
      }

      const check = matches[0];

      const resolved = resolveClaimDependencies(
  check.status,
  check.requiredClaimAssessmentIds,
  context.claimAssessments,
  {
    operationId: context.operation.id,
    evaluatedAt: context.evaluatedAt,
    operationStateVersion: context.operation.stateVersion,
    reasoningVersion: context.reasoningVersion,
  },
);

findings.push({
  code: `RECOVERY_PREREQUISITE_${resolved.status}`,
  status: resolved.status,
  message: `${prerequisite.description}: ${check.explanation}`,
  reference,
  claimAssessmentIds: resolved.claimAssessmentIds,
  evidenceObservationIds: [
    ...new Set([
      ...check.evidenceObservationIds,
      ...resolved.evidenceObservationIds,
    ]),
  ],
});

    }

    if (path.durationEstimate === null || path.maximumDurationMinutes === null) {
      findings.push({
        code: 'RECOVERY_DURATION_UNKNOWN',
        status: 'UNKNOWN',
        message: `Recovery duration or acceptable recovery limit is unknown for "${path.name}".`,
        reference,
    claimAssessmentIds: [],
        evidenceObservationIds: [],
      });
    } else {
      const estimate = path.durationEstimate;
      const limit = path.maximumDurationMinutes;

      const status =
        estimate.minimumMinutes > limit
          ? 'VIOLATED'
          : estimate.maximumMinutes <= limit
            ? 'SATISFIED'
            : 'UNKNOWN';

      findings.push({
        code: `RECOVERY_DURATION_${status}`,
        status,
        message:
          status === 'SATISFIED'
            ? `The estimated maximum recovery duration of ${estimate.maximumMinutes} minutes is within the ${limit}-minute limit.`
            : status === 'VIOLATED'
              ? `Even the minimum estimated recovery duration of ${estimate.minimumMinutes} minutes exceeds the ${limit}-minute limit.`
              : `The recovery duration interval overlaps the ${limit}-minute limit.`,
        reference,
    claimAssessmentIds: [],
        evidenceObservationIds: [],
      });
    }
  }

  return {
    id: context.assessmentId,
    operationId: context.operation.id,
    dimension: 'RECOVERABILITY',
    status: aggregateAssessmentStatus(findings.map(finding => finding.status)),
    findings,
    explanation: 'Evaluated recovery path integrity, prerequisite readiness, and recovery duration compatibility. Authorization and independent evidence verification are not assessed.',
    evaluatedAt: context.evaluatedAt,
    operationStateVersion: context.operation.stateVersion,
    reasoningVersion: context.reasoningVersion,
  };
}