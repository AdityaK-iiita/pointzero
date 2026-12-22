import { DimensionAssessment, AssessmentFinding } from '../domain/assessment';
import { Operation } from '../domain/operation';
import { SafetyRequirement, SafetyCheck } from '../domain/safety';
import { aggregateAssessmentStatus } from './assessment-aggregation';
import { ClaimAssessment } from '../domain/claims';
import { resolveClaimDependencies } from './claim-dependency';

export interface SafetyContext {
  assessmentId: string;
  evaluatedAt: string;
  reasoningVersion: string;
  operation: Operation;
  requirements: SafetyRequirement[];
  checks: SafetyCheck[];
  claimAssessments: ClaimAssessment[];
}

export function evaluateSafety(context: SafetyContext): DimensionAssessment {
  const findings: AssessmentFinding[] = [];
  const reference = {
    entityType: 'OPERATION' as const,
    entityId: context.operation.id,
  };

  if (context.requirements.length === 0) {
    findings.push({
      code: 'NO_SAFETY_REQUIREMENTS_DEFINED',
      status: 'UNKNOWN',
      message: 'No safety requirements are defined; safety cannot be established.',
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  for (const requirement of context.requirements) {
    if (requirement.operationId !== context.operation.id) {
      findings.push({
        code: 'SAFETY_REQUIREMENT_OPERATION_MISMATCH',
        status: 'UNKNOWN',
        message: `Requirement "${requirement.name}" belongs to a different operation.`,
        reference,
    claimAssessmentIds: [],
        evidenceObservationIds: [],
      });
      continue;
    }

    const matchingChecks = context.checks.filter(
      check => check.requirementId === requirement.id,
    );

    if (matchingChecks.length === 0) {
      findings.push({
        code: 'SAFETY_CHECK_MISSING',
        status: 'UNKNOWN',
        message: `No check has been recorded for safety requirement "${requirement.name}".`,
        reference,
    claimAssessmentIds: [],
        evidenceObservationIds: [],
      });
      continue;
    }

    if (matchingChecks.length > 1) {
      findings.push({
        code: 'SAFETY_CHECK_AMBIGUOUS',
        status: 'UNKNOWN',
        message: `Multiple checks exist for safety requirement "${requirement.name}"; the result is ambiguous.`,
        reference,
    claimAssessmentIds: [],
        evidenceObservationIds: [],
      });
      continue;
    }

    const check = matchingChecks[0];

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
  code: `SAFETY_${requirement.category}_${resolved.status}`,
  status: resolved.status,
  message: `${requirement.name}: ${check.explanation}`,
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

  return {
    id: context.assessmentId,
    operationId: context.operation.id,
    dimension: 'SAFETY',
    status: aggregateAssessmentStatus(findings.map(finding => finding.status)),
    findings,
    explanation: 'Aggregated declared safety checks against operation requirements. This evaluation does not independently verify evidence authenticity or freshness.',
    evaluatedAt: context.evaluatedAt,
    operationStateVersion: context.operation.stateVersion,
    reasoningVersion: context.reasoningVersion,
  };
}