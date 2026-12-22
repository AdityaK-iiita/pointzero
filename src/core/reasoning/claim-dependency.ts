import { AssessmentStatus } from '../domain/assessment';
import { ClaimAssessment } from '../domain/claims';

export interface ClaimDependencyMetadata {
  operationId: string;
  evaluatedAt: string;
  operationStateVersion: number;
  reasoningVersion: string;
}

export interface ClaimDependencyResolution {
  status: AssessmentStatus;
  claimAssessmentIds: string[];
  evidenceObservationIds: string[];
}

export function resolveClaimDependencies(
  declaredStatus: AssessmentStatus,
  requiredIds: string[],
  assessments: ClaimAssessment[],
  expected: ClaimDependencyMetadata,
): ClaimDependencyResolution {
  const evidenceObservationIds = new Set<string>();
  const claimAssessmentIds = [...requiredIds];
  let hasContradiction = false;
  let hasUnknown = false;

  for (const id of requiredIds) {
    const matches = assessments.filter(assessment => assessment.id === id);

    if (matches.length !== 1) {
      hasUnknown = true;
      continue;
    }

    const assessment = matches[0];

    const metadataMatches =
      assessment.operationId === expected.operationId &&
      assessment.evaluatedAt === expected.evaluatedAt &&
      assessment.operationStateVersion === expected.operationStateVersion &&
      assessment.reasoningVersion === expected.reasoningVersion;

    if (!metadataMatches) {
      hasUnknown = true;
      continue;
    }

    for (const observationId of assessment.supportingObservationIds) {
      evidenceObservationIds.add(observationId);
    }

    for (const observationId of assessment.contradictingObservationIds) {
      evidenceObservationIds.add(observationId);
    }

    if (assessment.status === 'CONTRADICTED') {
      hasContradiction = true;
    } else if (assessment.status !== 'SUPPORTED') {
      hasUnknown = true;
    }
  }

  return {
    status: hasContradiction
      ? 'VIOLATED'
      : hasUnknown
        ? 'UNKNOWN'
        : declaredStatus,
    claimAssessmentIds,
    evidenceObservationIds: [...evidenceObservationIds],
  };
}