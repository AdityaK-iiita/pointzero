import { describe, expect, it } from 'vitest';
import {
  SafetyRequirement,
  SafetyCheck,
} from '../safety';
import {
  validateSafetyRequirement,
  validateSafetyCheck,
  validateSafetyRegistry,
} from '../safety.validation';

const requirement: SafetyRequirement = {
  id: 'req-1',
  operationId: 'op-1',
  name: 'Verified backup',
  description: 'A restorable backup must exist.',
  category: 'BACKUP',
};

const check: SafetyCheck = {
  id: 'check-1',
  requirementId: 'req-1',
  status: 'SATISFIED',
  explanation: 'Restore test completed successfully.',
    requiredClaimAssessmentIds: [],
  evidenceObservationIds: ['obs-1'],
};

describe('validateSafetyRequirement', () => {
  it('accepts a valid requirement', () => {
    expect(validateSafetyRequirement(requirement)).toEqual([]);
  });

  it('rejects missing required fields', () => {
    const result = validateSafetyRequirement({
      ...requirement,
      id: ' ',
      operationId: ' ',
      name: ' ',
      description: ' ',
    });

    expect(result.map(issue => issue.code)).toEqual([
      'MISSING_SAFETY_REQUIREMENT_ID',
      'MISSING_OPERATION_ID',
      'MISSING_SAFETY_REQUIREMENT_NAME',
      'MISSING_SAFETY_REQUIREMENT_DESCRIPTION',
    ]);
  });

  it('rejects an invalid category', () => {
    const result = validateSafetyRequirement({
      ...requirement,
      category: 'INVALID' as SafetyRequirement['category'],
    });

    expect(result.map(issue => issue.code)).toContain('INVALID_SAFETY_CATEGORY');
  });
});

describe('validateSafetyCheck', () => {
  it('accepts a valid check', () => {
    expect(validateSafetyCheck(check)).toEqual([]);
  });

  it('rejects missing required fields', () => {
    const result = validateSafetyCheck({
      ...check,
      id: ' ',
      requirementId: ' ',
      explanation: ' ',
    });

    expect(result.map(issue => issue.code)).toEqual([
      'MISSING_SAFETY_CHECK_ID',
      'MISSING_SAFETY_CHECK_REQUIREMENT',
      'MISSING_SAFETY_CHECK_EXPLANATION',
    ]);
  });

  it('rejects invalid statuses', () => {
    const result = validateSafetyCheck({
      ...check,
      status: 'INVALID' as SafetyCheck['status'],
    });

    expect(result.map(issue => issue.code)).toContain('INVALID_SAFETY_CHECK_STATUS');
  });

  it('rejects empty and duplicate evidence IDs', () => {
    const result = validateSafetyCheck({
      ...check,
    requiredClaimAssessmentIds: [],
      evidenceObservationIds: ['obs-1', ' ', 'obs-1'],
    });

    expect(result.map(issue => issue.code)).toContain('EMPTY_SAFETY_EVIDENCE_ID');
    expect(result.map(issue => issue.code)).toContain('DUPLICATE_SAFETY_EVIDENCE');
  });
    it('rejects empty required claim assessment IDs', () => {
    const result = validateSafetyCheck({
      ...check,
      requiredClaimAssessmentIds: [' '],
    });

    expect(result.map(issue => issue.code)).toContain(
      'EMPTY_REQUIRED_CLAIM_ASSESSMENT_ID',
    );
  });

  it('rejects duplicate required claim assessment IDs', () => {
    const result = validateSafetyCheck({
      ...check,
      requiredClaimAssessmentIds: ['claim-1', 'claim-1'],
    });

    expect(result.map(issue => issue.code)).toContain(
      'DUPLICATE_REQUIRED_CLAIM_ASSESSMENT_ID',
    );
  });
});

describe('validateSafetyRegistry', () => {
  it('accepts a valid registry', () => {
    expect(validateSafetyRegistry([requirement], [check])).toEqual([]);
  });

  it('rejects duplicate requirement IDs', () => {
    const result = validateSafetyRegistry(
      [requirement, { ...requirement, name: 'Second requirement' }],
      [],
    );

    expect(result.map(issue => issue.code)).toContain('DUPLICATE_SAFETY_REQUIREMENT_ID');
  });

  it('rejects duplicate check IDs', () => {
    const result = validateSafetyRegistry(
      [requirement],
      [check, { ...check, requirementId: 'req-2' }],
    );

    expect(result.map(issue => issue.code)).toContain('DUPLICATE_SAFETY_CHECK_ID');
  });

  it('rejects checks referencing unknown requirements', () => {
    const result = validateSafetyRegistry(
      [requirement],
      [{ ...check, requirementId: 'missing-req' }],
    );

    expect(result.map(issue => issue.code)).toContain('UNKNOWN_SAFETY_REQUIREMENT');
  });

  it('rejects multiple checks for the same requirement', () => {
    const result = validateSafetyRegistry(
      [requirement],
      [check, { ...check, id: 'check-2' }],
    );

    expect(result.map(issue => issue.code)).toContain('DUPLICATE_REQUIREMENT_CHECK');
  });
});