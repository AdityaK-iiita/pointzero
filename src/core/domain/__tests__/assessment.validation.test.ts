
import { describe, expect, it } from 'vitest';

import { DimensionAssessment, AssessmentFinding } from '../assessment';

import {
  validateAssessmentFinding,
  validateDimensionAssessment,
  validateAssessmentRegistry,
} from '../assessment.validation';

const finding: AssessmentFinding = {
  code: 'BACKUP_VERIFIED',
  status: 'SATISFIED',
  message: 'Backup verification evidence is present.',
  reference: { entityType: 'TASK', entityId: 'task-1' },
  claimAssessmentIds: [],
  evidenceObservationIds: ['observation-1'],
};

const assessment: DimensionAssessment = {
  id: 'dimension-assessment-1',
  operationId: 'op-1',
  dimension: 'SAFETY',
  status: 'SATISFIED',
  findings: [finding],
  explanation: 'All evaluated safety requirements are satisfied.',
  evaluatedAt: '2026-12-14T10:05:00.000Z',
  operationStateVersion: 1,
  reasoningVersion: '1.0.0',
};

describe('validateAssessmentFinding', () => {
  it('accepts a valid finding', () =>
    expect(validateAssessmentFinding(finding)).toHaveLength(0));

  it('rejects a missing finding code', () =>
    expect(
      validateAssessmentFinding({ ...finding, code: '' }).some(
        issue => issue.code === 'MISSING_FINDING_CODE',
      ),
    ).toBe(true));

  it('rejects duplicate evidence IDs', () =>
    expect(
      validateAssessmentFinding({
        ...finding,
        evidenceObservationIds: ['observation-1', 'observation-1'],
      }).some(issue => issue.code === 'DUPLICATE_FINDING_EVIDENCE'),
    ).toBe(true));

  it('rejects empty claim assessment IDs', () =>
    expect(
      validateAssessmentFinding({
        ...finding,
        claimAssessmentIds: [''],
      }).some(issue => issue.code === 'EMPTY_FINDING_CLAIM_ASSESSMENT_ID'),
    ).toBe(true));

  it('rejects duplicate claim assessment IDs', () =>
    expect(
      validateAssessmentFinding({
        ...finding,
        claimAssessmentIds: ['claim-assessment-1', 'claim-assessment-1'],
      }).some(issue => issue.code === 'DUPLICATE_FINDING_CLAIM_ASSESSMENT'),
    ).toBe(true));
});

describe('validateDimensionAssessment', () => {
  it('accepts a valid dimension assessment', () =>
    expect(validateDimensionAssessment(assessment)).toHaveLength(0));

  it('accepts UNKNOWN when its findings aggregate to UNKNOWN', () =>
    expect(
      validateDimensionAssessment({
        ...assessment,
        status: 'UNKNOWN',
        findings: [{ ...finding, status: 'UNKNOWN' }],
      }),
    ).toHaveLength(0));

  it('accepts NOT_APPLICABLE when all findings are not applicable', () =>
    expect(
      validateDimensionAssessment({
        ...assessment,
        status: 'NOT_APPLICABLE',
        findings: [{ ...finding, status: 'NOT_APPLICABLE' }],
      }),
    ).toHaveLength(0));

  it('rejects a status that contradicts its findings', () =>
    expect(
      validateDimensionAssessment({
        ...assessment,
        status: 'UNKNOWN',
      }).some(issue => issue.code === 'ASSESSMENT_STATUS_MISMATCH'),
    ).toBe(true));

  it('rejects SATISFIED when a finding is violated', () =>
    expect(
      validateDimensionAssessment({
        ...assessment,
        findings: [{ ...finding, status: 'VIOLATED' }],
      }).some(issue => issue.code === 'ASSESSMENT_STATUS_MISMATCH'),
    ).toBe(true));

  it('rejects an invalid dimension', () =>
    expect(
      validateDimensionAssessment({
        ...assessment,
        dimension: 'SECURITY' as DimensionAssessment['dimension'],
      }).some(issue => issue.code === 'INVALID_ASSESSMENT_DIMENSION'),
    ).toBe(true));

  it('rejects a negative state version', () =>
    expect(
      validateDimensionAssessment({
        ...assessment,
        operationStateVersion: -1,
      }).some(issue => issue.code === 'INVALID_OPERATION_STATE_VERSION'),
    ).toBe(true));

  it('rejects an invalid evaluation timestamp', () =>
    expect(
      validateDimensionAssessment({
        ...assessment,
        evaluatedAt: 'invalid',
      }).some(issue => issue.code === 'INVALID_ASSESSMENT_TIME'),
    ).toBe(true));
});

describe('validateAssessmentRegistry', () => {
  it('accepts unique assessments', () =>
    expect(validateAssessmentRegistry([assessment])).toHaveLength(0));

  it('rejects duplicate assessment IDs', () =>
    expect(
      validateAssessmentRegistry([assessment, assessment]).some(
        issue => issue.code === 'DUPLICATE_DIMENSION_ASSESSMENT_ID',
      ),
    ).toBe(true));
});
