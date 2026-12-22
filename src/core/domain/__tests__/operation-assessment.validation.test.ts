import { describe, expect, it } from 'vitest';
import { AssessmentDimension, DimensionAssessment } from '../assessment';
import { OperationAssessment } from '../operation-assessment';
import { validateOperationAssessment } from '../operation-assessment.validation';

const dimensions: AssessmentDimension[] = [
  'FEASIBILITY',
  'SAFETY',
  'RECOVERABILITY',
];

const makeDimension = (
  dimension: AssessmentDimension,
): DimensionAssessment => ({
  id: `assessment-${dimension}`,
  operationId: 'op-1',
  dimension,
  status: 'SATISFIED',
  findings: [{
    code: 'CHECK_PASSED',
    status: 'SATISFIED',
    message: 'The check passed.',
    reference: null,
    claimAssessmentIds: [],
  evidenceObservationIds: [],
  }],
  explanation: 'Dimension evaluated.',
  evaluatedAt: '2026-12-14T10:30:00.000Z',
  operationStateVersion: 1,
  reasoningVersion: '1.0.0',
});

const makeAssessment = (
  overrides: Partial<OperationAssessment> = {},
): OperationAssessment => ({
  id: 'operation-assessment-1',
  operationId: 'op-1',
  status: 'SATISFIED',
  dimensions: dimensions.map(makeDimension),
  evaluatedAt: '2026-12-14T10:30:00.000Z',
  operationStateVersion: 1,
  reasoningVersion: '1.0.0',
  ...overrides,
});

describe('validateOperationAssessment', () => {
  it('accepts a complete consistent operation assessment', () => {
    expect(validateOperationAssessment(makeAssessment())).toEqual([]);
  });

  it('rejects a missing dimension', () => {
    const assessment = makeAssessment({
      dimensions: dimensions.slice(0, 2).map(makeDimension),
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'MISSING_ASSESSMENT_DIMENSION',
    )).toBe(true);
  });

  it('rejects duplicate dimensions', () => {
    const assessment = makeAssessment({
      dimensions: [
        makeDimension('FEASIBILITY'),
        makeDimension('FEASIBILITY'),
        makeDimension('RECOVERABILITY'),
      ],
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'DUPLICATE_ASSESSMENT_DIMENSION',
    )).toBe(true);
  });

  it('rejects duplicate dimension assessment IDs', () => {
    const safety = makeDimension('SAFETY');

    const assessment = makeAssessment({
      dimensions: [
        makeDimension('FEASIBILITY'),
        safety,
        { ...makeDimension('RECOVERABILITY'), id: safety.id },
      ],
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'DUPLICATE_OPERATION_DIMENSION_ASSESSMENT_ID',
    )).toBe(true);
  });

  it('rejects a dimension belonging to another operation', () => {
    const assessment = makeAssessment({
      dimensions: [
        makeDimension('FEASIBILITY'),
        { ...makeDimension('SAFETY'), operationId: 'op-2' },
        makeDimension('RECOVERABILITY'),
      ],
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'DIMENSION_OPERATION_MISMATCH',
    )).toBe(true);
  });

  it('rejects mismatched operation state versions', () => {
    const assessment = makeAssessment({
      dimensions: [
        makeDimension('FEASIBILITY'),
        { ...makeDimension('SAFETY'), operationStateVersion: 2 },
        makeDimension('RECOVERABILITY'),
      ],
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'DIMENSION_STATE_VERSION_MISMATCH',
    )).toBe(true);
  });

  it('rejects mismatched reasoning versions', () => {
    const assessment = makeAssessment({
      dimensions: [
        makeDimension('FEASIBILITY'),
        { ...makeDimension('SAFETY'), reasoningVersion: '2.0.0' },
        makeDimension('RECOVERABILITY'),
      ],
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'DIMENSION_REASONING_VERSION_MISMATCH',
    )).toBe(true);
  });

  it('rejects mismatched evaluation timestamps', () => {
    const assessment = makeAssessment({
      dimensions: [
        makeDimension('FEASIBILITY'),
        { ...makeDimension('SAFETY'), evaluatedAt: '2026-12-14T11:00:00.000Z' },
        makeDimension('RECOVERABILITY'),
      ],
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'DIMENSION_TIME_MISMATCH',
    )).toBe(true);
  });

  it('rejects an incorrect overall status', () => {
    const assessment = makeAssessment({
      status: 'UNKNOWN',
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'OPERATION_ASSESSMENT_STATUS_MISMATCH',
    )).toBe(true);
  });

  it('rejects an overall SATISFIED status when a dimension is VIOLATED', () => {
    const assessment = makeAssessment({
      dimensions: [
        makeDimension('FEASIBILITY'),
        { ...makeDimension('SAFETY'), status: 'VIOLATED' },
        makeDimension('RECOVERABILITY'),
      ],
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'OPERATION_ASSESSMENT_STATUS_MISMATCH',
    )).toBe(true);
  });

  it('rejects an invalid operation state version', () => {
    const assessment = makeAssessment({
      operationStateVersion: -1,
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'INVALID_OPERATION_ASSESSMENT_STATE_VERSION',
    )).toBe(true);
  });

  it('rejects a missing reasoning version', () => {
    const assessment = makeAssessment({
      reasoningVersion: ' ',
    });

    expect(validateOperationAssessment(assessment).some(
      issue => issue.code === 'MISSING_OPERATION_REASONING_VERSION',
    )).toBe(true);
  });
});