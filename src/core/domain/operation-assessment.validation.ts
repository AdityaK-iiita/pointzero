import { AssessmentDimension } from './assessment';
import { OperationAssessment } from './operation-assessment';
import { validateDimensionAssessment } from './assessment.validation';
import { aggregateAssessmentStatus } from '../reasoning/assessment-aggregation';

export interface OperationAssessmentValidationIssue {
  code: string;
  field: string;
  message: string;
}

const requiredDimensions: AssessmentDimension[] = [
  'FEASIBILITY',
  'SAFETY',
  'RECOVERABILITY',
];

const statuses = [
  'SATISFIED',
  'VIOLATED',
  'UNKNOWN',
  'NOT_APPLICABLE',
];

export function validateOperationAssessment(
  assessment: OperationAssessment,
): OperationAssessmentValidationIssue[] {
  const issues: OperationAssessmentValidationIssue[] = [];

  if (!assessment.id.trim()) {
    issues.push({
      code: 'MISSING_OPERATION_ASSESSMENT_ID',
      field: 'id',
      message: 'Operation assessment ID is required.',
    });
  }

  if (!assessment.operationId.trim()) {
    issues.push({
      code: 'MISSING_OPERATION_ASSESSMENT_OPERATION',
      field: 'operationId',
      message: 'Operation ID is required.',
    });
  }

  if (!statuses.includes(assessment.status)) {
    issues.push({
      code: 'INVALID_OPERATION_ASSESSMENT_STATUS',
      field: 'status',
      message: 'Operation assessment status is invalid.',
    });
  }

  if (!Number.isFinite(Date.parse(assessment.evaluatedAt))) {
    issues.push({
      code: 'INVALID_OPERATION_ASSESSMENT_TIME',
      field: 'evaluatedAt',
      message: 'Operation assessment time must be valid.',
    });
  }

  if (
    !Number.isInteger(assessment.operationStateVersion) ||
    assessment.operationStateVersion < 0
  ) {
    issues.push({
      code: 'INVALID_OPERATION_ASSESSMENT_STATE_VERSION',
      field: 'operationStateVersion',
      message: 'Operation state version must be a non-negative integer.',
    });
  }

  if (!assessment.reasoningVersion.trim()) {
    issues.push({
      code: 'MISSING_OPERATION_REASONING_VERSION',
      field: 'reasoningVersion',
      message: 'Reasoning version is required.',
    });
  }

  if (!Array.isArray(assessment.dimensions)) {
    issues.push({
      code: 'INVALID_OPERATION_ASSESSMENT_DIMENSIONS',
      field: 'dimensions',
      message: 'Dimension assessments must be an array.',
    });

    return issues;
  }

  const seenDimensions = new Set<string>();
  const seenIds = new Set<string>();

  for (const dimension of assessment.dimensions) {
    issues.push(...validateDimensionAssessment(dimension));

    if (seenDimensions.has(dimension.dimension)) {
      issues.push({
        code: 'DUPLICATE_ASSESSMENT_DIMENSION',
        field: 'dimensions',
        message: `Dimension ${dimension.dimension} appears more than once.`,
      });
    }

    seenDimensions.add(dimension.dimension);

    if (seenIds.has(dimension.id)) {
      issues.push({
        code: 'DUPLICATE_OPERATION_DIMENSION_ASSESSMENT_ID',
        field: 'dimensions',
        message: 'Dimension assessment IDs must be unique.',
      });
    }

    seenIds.add(dimension.id);

    if (dimension.operationId !== assessment.operationId) {
      issues.push({
        code: 'DIMENSION_OPERATION_MISMATCH',
        field: 'dimensions',
        message: 'All dimensions must belong to the assessed operation.',
      });
    }

    if (dimension.evaluatedAt !== assessment.evaluatedAt) {
      issues.push({
        code: 'DIMENSION_TIME_MISMATCH',
        field: 'dimensions',
        message: 'All dimensions must share the operation assessment time.',
      });
    }

    if (
      dimension.operationStateVersion !==
      assessment.operationStateVersion
    ) {
      issues.push({
        code: 'DIMENSION_STATE_VERSION_MISMATCH',
        field: 'dimensions',
        message: 'All dimensions must use the same operation state version.',
      });
    }

    if (dimension.reasoningVersion !== assessment.reasoningVersion) {
      issues.push({
        code: 'DIMENSION_REASONING_VERSION_MISMATCH',
        field: 'dimensions',
        message: 'All dimensions must use the same reasoning version.',
      });
    }
  }

  for (const required of requiredDimensions) {
    if (!seenDimensions.has(required)) {
      issues.push({
        code: 'MISSING_ASSESSMENT_DIMENSION',
        field: 'dimensions',
        message: `Required dimension ${required} is missing.`,
      });
    }
  }

  if (
    assessment.dimensions.length === requiredDimensions.length &&
    assessment.dimensions.every(dimension =>
      statuses.includes(dimension.status),
    ) &&
    statuses.includes(assessment.status)
  ) {
    const expectedStatus = aggregateAssessmentStatus(
      assessment.dimensions.map(dimension => dimension.status),
    );

    if (assessment.status !== expectedStatus) {
      issues.push({
        code: 'OPERATION_ASSESSMENT_STATUS_MISMATCH',
        field: 'status',
        message: 'Overall status does not match the dimension assessments.',
      });
    }
  }

  return issues;
}