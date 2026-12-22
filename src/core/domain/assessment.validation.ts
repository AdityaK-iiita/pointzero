
import { AssessmentDimension, AssessmentFinding, DimensionAssessment } from './assessment';

import { aggregateAssessmentStatus } from '../reasoning/assessment-aggregation';

export interface AssessmentValidationIssue {
  code: string;
  field: string;
  message: string;
}

const dimensions: AssessmentDimension[] = ['FEASIBILITY', 'SAFETY', 'RECOVERABILITY'];

const statuses = ['SATISFIED', 'VIOLATED', 'UNKNOWN', 'NOT_APPLICABLE'];

export function validateAssessmentFinding(finding: AssessmentFinding): AssessmentValidationIssue[] {
  const issues: AssessmentValidationIssue[] = [];

  if (!finding.code.trim()) issues.push({ code: 'MISSING_FINDING_CODE', field: 'code', message: 'Finding code is required.' });

  if (!statuses.includes(finding.status)) issues.push({ code: 'INVALID_FINDING_STATUS', field: 'status', message: 'Finding status is invalid.' });

  if (!finding.message.trim()) issues.push({ code: 'MISSING_FINDING_MESSAGE', field: 'message', message: 'Finding message is required.' });

  if (new Set(finding.evidenceObservationIds).size !== finding.evidenceObservationIds.length) {
    issues.push({ code: 'DUPLICATE_FINDING_EVIDENCE', field: 'evidenceObservationIds', message: 'Finding evidence references must be unique.' });
  }

  if (finding.evidenceObservationIds.some(id => !id.trim())) {
    issues.push({ code: 'EMPTY_FINDING_EVIDENCE_ID', field: 'evidenceObservationIds', message: 'Finding evidence IDs cannot be empty.' });
  }

  if (new Set(finding.claimAssessmentIds).size !== finding.claimAssessmentIds.length) {
    issues.push({
      code: 'DUPLICATE_FINDING_CLAIM_ASSESSMENT',
      field: 'claimAssessmentIds',
      message: 'Finding claim assessment references must be unique.',
    });
  }

  if (finding.claimAssessmentIds.some(id => !id.trim())) {
    issues.push({
      code: 'EMPTY_FINDING_CLAIM_ASSESSMENT_ID',
      field: 'claimAssessmentIds',
      message: 'Finding claim assessment IDs cannot be empty.',
    });
  }

  return issues;
}

export function validateDimensionAssessment(assessment: DimensionAssessment): AssessmentValidationIssue[] {
  const issues: AssessmentValidationIssue[] = [];

  if (!assessment.id.trim()) issues.push({ code: 'MISSING_ASSESSMENT_ID', field: 'id', message: 'Assessment ID is required.' });

  if (!assessment.operationId.trim()) issues.push({ code: 'MISSING_ASSESSMENT_OPERATION', field: 'operationId', message: 'Assessment operation ID is required.' });

  if (!dimensions.includes(assessment.dimension)) issues.push({ code: 'INVALID_ASSESSMENT_DIMENSION', field: 'dimension', message: 'Assessment dimension is invalid.' });

  if (!statuses.includes(assessment.status)) issues.push({ code: 'INVALID_ASSESSMENT_STATUS', field: 'status', message: 'Assessment status is invalid.' });

  if (!assessment.explanation.trim()) issues.push({ code: 'MISSING_ASSESSMENT_EXPLANATION', field: 'explanation', message: 'Assessment explanation is required.' });

  if (!Number.isFinite(Date.parse(assessment.evaluatedAt))) issues.push({ code: 'INVALID_ASSESSMENT_TIME', field: 'evaluatedAt', message: 'Assessment time must be valid.' });

  if (!Number.isInteger(assessment.operationStateVersion) || assessment.operationStateVersion < 0) issues.push({ code: 'INVALID_OPERATION_STATE_VERSION', field: 'operationStateVersion', message: 'Operation state version must be a non-negative integer.' });

  if (!assessment.reasoningVersion.trim()) issues.push({ code: 'MISSING_REASONING_VERSION', field: 'reasoningVersion', message: 'Reasoning version is required.' });

  if (!Array.isArray(assessment.findings)) {
    issues.push({ code: 'INVALID_ASSESSMENT_FINDINGS', field: 'findings', message: 'Assessment findings must be an array.' });
  } else {
    assessment.findings.forEach(finding => issues.push(...validateAssessmentFinding(finding)));
  }

  if (Array.isArray(assessment.findings) && assessment.findings.every(finding => statuses.includes(finding.status)) && statuses.includes(assessment.status)) {
    const expectedStatus = aggregateAssessmentStatus(assessment.findings.map(finding => finding.status));

    if (assessment.status !== expectedStatus) issues.push({ code: 'ASSESSMENT_STATUS_MISMATCH', field: 'status', message: 'Assessment status does not match the aggregation of its findings.' });
  }

  return issues;
}

export function validateAssessmentRegistry(assessments: DimensionAssessment[]): AssessmentValidationIssue[] {
  const issues: AssessmentValidationIssue[] = [];

  const ids = new Set<string>();

  for (const assessment of assessments) {
    issues.push(...validateDimensionAssessment(assessment));

    if (ids.has(assessment.id)) issues.push({ code: 'DUPLICATE_DIMENSION_ASSESSMENT_ID', field: 'id', message: 'Dimension assessment IDs must be unique.' });

    ids.add(assessment.id);
  }

  return issues;
}
