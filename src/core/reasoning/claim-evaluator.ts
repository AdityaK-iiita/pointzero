import { Claim, ClaimAssessment } from '../domain/claims';
import { Observation, ObservationValue } from '../domain/evidence';

export interface ClaimEvaluationPolicy {
  assessmentId: string;
  evaluatedAt: string;
  maxAgeMs: number;
  operationStateVersion: number;
  reasoningVersion: string;
}

function sameReference(a: Claim['reference'], b: Observation['reference']): boolean {
  return a.entityType === b.entityType && a.entityId === b.entityId;
}

function compareValues(
  expected: ObservationValue,
  actual: ObservationValue,
): 'MATCH' | 'CONFLICT' | 'INCOMPARABLE' {
  if (expected.type === 'UNKNOWN' || actual.type === 'UNKNOWN') {
    return 'INCOMPARABLE';
  }

  if (expected.type !== actual.type) return 'INCOMPARABLE';

  switch (expected.type) {
    case 'BOOLEAN':
      return expected.value === (actual as typeof expected).value ? 'MATCH' : 'CONFLICT';

    case 'STRING':
      return expected.value === (actual as typeof expected).value ? 'MATCH' : 'CONFLICT';

    case 'NUMBER': {
      const numberActual = actual as typeof expected;
      if (expected.unit !== numberActual.unit) return 'INCOMPARABLE';
      return expected.value === numberActual.value ? 'MATCH' : 'CONFLICT';
    }
  }
}

export function evaluateClaim(
  claim: Claim,
  observations: Observation[],
  policy: ClaimEvaluationPolicy,
): ClaimAssessment {
  const evaluatedTime = Date.parse(policy.evaluatedAt);

  if (!Number.isFinite(evaluatedTime)) {
    throw new Error('Claim evaluation time must be a valid date.');
  }

  if (!Number.isFinite(policy.maxAgeMs) || policy.maxAgeMs < 0) {
    throw new Error('Maximum evidence age must be a non-negative finite number.');
  }

  if (!Number.isInteger(policy.operationStateVersion) || policy.operationStateVersion < 0) {
    throw new Error('Operation state version must be a non-negative integer.');
  }

  if (!policy.assessmentId.trim() || !policy.reasoningVersion.trim()) {
    throw new Error('Assessment ID and reasoning version are required.');
  }

  const relevant = observations.filter(observation =>
    observation.operationId === claim.operationId &&
    observation.subject === claim.subject &&
    sameReference(claim.reference, observation.reference),
  );

  const supersededIds = new Set(
    relevant
      .map(observation => observation.supersedesObservationId)
      .filter((id): id is string => id !== null),
  );

  const current = relevant.filter(observation => !supersededIds.has(observation.id));

  const supportingObservationIds: string[] = [];
  const contradictingObservationIds: string[] = [];
  const excluded: string[] = [];

  for (const observation of current) {
    const observedTime = Date.parse(observation.observedAt);
    const age = evaluatedTime - observedTime;

    if (!Number.isFinite(observedTime) || age < 0 || age > policy.maxAgeMs) {
      excluded.push(observation.id);
      continue;
    }

    const comparison = compareValues(claim.expectedValue, observation.value);

    if (comparison === 'MATCH') {
      supportingObservationIds.push(observation.id);
    } else if (comparison === 'CONFLICT') {
      contradictingObservationIds.push(observation.id);
    } else {
      excluded.push(observation.id);
    }
  }

  let status: ClaimAssessment['status'];
  let explanation: string;

  if (contradictingObservationIds.length > 0) {
    status = 'CONTRADICTED';
    explanation = supportingObservationIds.length > 0
      ? 'Current evidence contains both supporting and contradicting observations. The claim is conservatively classified as contradicted.'
      : 'Current comparable evidence contradicts the expected claim value.';
  } else if (supportingObservationIds.length > 0) {
    status = 'SUPPORTED';
    explanation = 'Current comparable evidence matches the expected claim value.';
  } else {
    status = 'INSUFFICIENT';
    explanation = 'No current, fresh, comparable evidence establishes or contradicts the claim.';
  }

  if (excluded.length > 0) {
    explanation += ` ${excluded.length} observation(s) were excluded because they were stale, future-dated, unknown, or incomparable.`;
  }

  return {
    id: policy.assessmentId,
    claimId: claim.id,
    operationId: claim.operationId,
    status,
    supportingObservationIds,
    contradictingObservationIds,
    explanation,
    evaluatedAt: policy.evaluatedAt,
    operationStateVersion: policy.operationStateVersion,
    reasoningVersion: policy.reasoningVersion,
  };
}