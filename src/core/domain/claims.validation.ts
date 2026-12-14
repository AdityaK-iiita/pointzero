import { Claim, ClaimAssessment } from './claims';
import { Observation, ObservationValue } from './evidence';

export interface ClaimValidationIssue {
  code: string;
  field: string;
  message: string;
}

function validateValue(value: ObservationValue, field: string): ClaimValidationIssue[] {
  const issues: ClaimValidationIssue[] = [];

  if (value.type === 'STRING' && !value.value.trim()) {
    issues.push({ code: 'EMPTY_CLAIM_VALUE', field, message: 'Claim string value cannot be empty.' });
  }

  if (value.type === 'NUMBER') {
    if (!Number.isFinite(value.value)) {
      issues.push({ code: 'INVALID_CLAIM_NUMBER', field, message: 'Claim numeric value must be finite.' });
    }
    if (value.unit !== null && !value.unit.trim()) {
      issues.push({ code: 'INVALID_CLAIM_UNIT', field, message: 'Claim numeric unit cannot be empty.' });
    }
  }

  if (value.type === 'UNKNOWN' && !value.reason.trim()) {
    issues.push({ code: 'MISSING_CLAIM_UNKNOWN_REASON', field, message: 'Unknown claim value requires a reason.' });
  }

  return issues;
}

export function validateClaim(claim: Claim): ClaimValidationIssue[] {
  const issues: ClaimValidationIssue[] = [];

  if (!claim.id.trim()) issues.push({ code: 'MISSING_CLAIM_ID', field: 'id', message: 'Claim ID is required.' });
  if (!claim.operationId.trim()) issues.push({ code: 'MISSING_CLAIM_OPERATION', field: 'operationId', message: 'Claim operation ID is required.' });
  if (!claim.statement.trim()) issues.push({ code: 'MISSING_CLAIM_STATEMENT', field: 'statement', message: 'Claim statement is required.' });
  if (!claim.subject.trim()) issues.push({ code: 'MISSING_CLAIM_SUBJECT', field: 'subject', message: 'Machine-readable claim subject is required.' });
  if (!claim.reference.entityId.trim()) issues.push({ code: 'MISSING_CLAIM_REFERENCE', field: 'reference.entityId', message: 'Claim reference entity ID is required.' });
  if (!['OPERATION', 'TASK', 'RECOVERY_PATH'].includes(claim.reference.entityType)) {
    issues.push({ code: 'INVALID_CLAIM_REFERENCE_TYPE', field: 'reference.entityType', message: 'Claim reference type is invalid.' });
  }

  issues.push(...validateValue(claim.expectedValue, 'expectedValue'));

  if (!Number.isFinite(Date.parse(claim.createdAt))) {
    issues.push({ code: 'INVALID_CLAIM_TIME', field: 'createdAt', message: 'Claim creation time must be a valid date.' });
  }

  return issues;
}

export function validateClaimAssessment(assessment: ClaimAssessment): ClaimValidationIssue[] {
  const issues: ClaimValidationIssue[] = [];

  if (!assessment.id.trim()) issues.push({ code: 'MISSING_ASSESSMENT_ID', field: 'id', message: 'Assessment ID is required.' });
  if (!assessment.claimId.trim()) issues.push({ code: 'MISSING_ASSESSMENT_CLAIM', field: 'claimId', message: 'Assessment claim ID is required.' });
  if (!assessment.operationId.trim()) issues.push({ code: 'MISSING_ASSESSMENT_OPERATION', field: 'operationId', message: 'Assessment operation ID is required.' });
  if (!['SUPPORTED', 'CONTRADICTED', 'INSUFFICIENT'].includes(assessment.status)) issues.push({ code: 'INVALID_ASSESSMENT_STATUS', field: 'status', message: 'Assessment status is invalid.' });
  if (!assessment.explanation.trim()) issues.push({ code: 'MISSING_ASSESSMENT_EXPLANATION', field: 'explanation', message: 'Assessment explanation is required.' });
  if (!Number.isFinite(Date.parse(assessment.evaluatedAt))) issues.push({ code: 'INVALID_ASSESSMENT_TIME', field: 'evaluatedAt', message: 'Assessment time must be a valid date.' });
  if (!Number.isInteger(assessment.operationStateVersion) || assessment.operationStateVersion < 0) issues.push({ code: 'INVALID_OPERATION_STATE_VERSION', field: 'operationStateVersion', message: 'Operation state version must be a non-negative integer.' });
  if (!assessment.reasoningVersion.trim()) issues.push({ code: 'MISSING_REASONING_VERSION', field: 'reasoningVersion', message: 'Reasoning version is required.' });
  if (new Set(assessment.supportingObservationIds).size !== assessment.supportingObservationIds.length) issues.push({ code: 'DUPLICATE_SUPPORTING_OBSERVATION', field: 'supportingObservationIds', message: 'Supporting observation IDs must be unique.' });
  if (new Set(assessment.contradictingObservationIds).size !== assessment.contradictingObservationIds.length) issues.push({ code: 'DUPLICATE_CONTRADICTING_OBSERVATION', field: 'contradictingObservationIds', message: 'Contradicting observation IDs must be unique.' });
  if (assessment.supportingObservationIds.some(id => !id.trim())) issues.push({ code: 'EMPTY_SUPPORTING_OBSERVATION_ID', field: 'supportingObservationIds', message: 'Supporting observation IDs cannot be empty.' });
  if (assessment.contradictingObservationIds.some(id => !id.trim())) issues.push({ code: 'EMPTY_CONTRADICTING_OBSERVATION_ID', field: 'contradictingObservationIds', message: 'Contradicting observation IDs cannot be empty.' });

  return issues;
}

export function validateClaimRegistry(
  claims: Claim[],
  assessments: ClaimAssessment[],
  observations: Observation[],
): ClaimValidationIssue[] {
  const issues: ClaimValidationIssue[] = [];
  const claimById = new Map<string, Claim>();
  const observationById = new Map<string, Observation>();
  const assessmentIds = new Set<string>();

  for (const claim of claims) {
    issues.push(...validateClaim(claim));
    if (claimById.has(claim.id)) {
      issues.push({ code: 'DUPLICATE_CLAIM_ID', field: 'claims', message: 'Claim IDs must be unique.' });
    } else {
      claimById.set(claim.id, claim);
    }
  }

  for (const observation of observations) {
    if (!observationById.has(observation.id)) observationById.set(observation.id, observation);
  }

  for (const assessment of assessments) {
    issues.push(...validateClaimAssessment(assessment));

    if (assessmentIds.has(assessment.id)) {
      issues.push({ code: 'DUPLICATE_ASSESSMENT_ID', field: 'assessments', message: 'Assessment IDs must be unique.' });
    }
    assessmentIds.add(assessment.id);

    const claim = claimById.get(assessment.claimId);

    if (!claim) {
      issues.push({ code: 'UNKNOWN_ASSESSMENT_CLAIM', field: 'claimId', message: 'Assessment references an unknown claim.' });
    } else if (claim.operationId !== assessment.operationId) {
      issues.push({ code: 'ASSESSMENT_CLAIM_OPERATION_MISMATCH', field: 'operationId', message: 'Assessment and claim must belong to the same operation.' });
    }

    const supporting = new Set(assessment.supportingObservationIds);

    for (const id of assessment.contradictingObservationIds) {
      if (supporting.has(id)) {
        issues.push({ code: 'CONFLICTING_OBSERVATION_ROLE', field: 'contradictingObservationIds', message: 'An observation cannot be both supporting and contradicting in the same assessment.' });
      }
    }

    for (const id of [...assessment.supportingObservationIds, ...assessment.contradictingObservationIds]) {
      const observation = observationById.get(id);

      if (!observation) {
        issues.push({ code: 'UNKNOWN_ASSESSMENT_OBSERVATION', field: 'supportingObservationIds', message: 'Assessment references an unknown observation: ' + id });
      } else {
        if (observation.operationId !== assessment.operationId) {
          issues.push({ code: 'ASSESSMENT_OBSERVATION_OPERATION_MISMATCH', field: 'operationId', message: 'Assessment and referenced observation must belong to the same operation.' });
        }

        if (claim && (
          observation.subject !== claim.subject ||
          observation.reference.entityType !== claim.reference.entityType ||
          observation.reference.entityId !== claim.reference.entityId
        )) {
          issues.push({ code: 'ASSESSMENT_OBSERVATION_CLAIM_MISMATCH', field: 'supportingObservationIds', message: 'Assessment evidence must match the claim subject and reference.' });
        }
      }
    }
  }

  return issues;
}