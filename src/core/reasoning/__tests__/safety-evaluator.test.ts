import { describe, expect, it } from 'vitest';
import { Operation } from '../../domain/operation';
import { SafetyCheck, SafetyRequirement } from '../../domain/safety';
import { evaluateSafety, SafetyContext } from '../safety-evaluator';

const operation: Operation = {
  id: 'op-1',
  name: 'Production migration',
  description: 'Migrate the production database.',
  outcome: {
    description: 'Migration completes successfully.',
    successCriteria: ['Database is available'],
  },
  scope: {
    included: ['Database migration'],
    excluded: [],
  },
  lifecycle: 'PLANNED',
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
  stateVersion: 1,
};

const requirement: SafetyRequirement = {
  id: 'req-1',
  operationId: 'op-1',
  name: 'Verified backup',
  description: 'A restorable backup must exist before migration.',
  category: 'BACKUP',
};

const check: SafetyCheck = {
  id: 'check-1',
  requirementId: 'req-1',
  status: 'SATISFIED',
  explanation: 'A restore test completed successfully.',
    requiredClaimAssessmentIds: [],
  evidenceObservationIds: ['obs-1'],
};

const context = (
  requirements: SafetyRequirement[] = [requirement],
  checks: SafetyCheck[] = [check],
): SafetyContext => ({
  assessmentId: 'assessment-1',
  evaluatedAt: '2026-12-14T10:30:00.000Z',
  reasoningVersion: '1.0.0',
  operation,
  requirements,
  checks,
  claimAssessments: []
});

describe('evaluateSafety', () => {
  it('returns SATISFIED when all requirements are satisfied', () => {
    expect(evaluateSafety(context()).status).toBe('SATISFIED');
  });

  it('returns VIOLATED when a safety check is violated', () => {
    const result = evaluateSafety(context([requirement], [
      { ...check, status: 'VIOLATED' },
    ]));

    expect(result.status).toBe('VIOLATED');
  });

  it('returns UNKNOWN when a requirement has no check', () => {
    const result = evaluateSafety(context([requirement], []));

    expect(result.status).toBe('UNKNOWN');
    expect(result.findings[0].code).toBe('SAFETY_CHECK_MISSING');
  });

  it('preserves an explicitly UNKNOWN check', () => {
    const result = evaluateSafety(context([requirement], [
      { ...check, status: 'UNKNOWN' },
    ]));

    expect(result.status).toBe('UNKNOWN');
  });

  it('returns NOT_APPLICABLE when every requirement is not applicable', () => {
    const result = evaluateSafety(context([requirement], [
      { ...check, status: 'NOT_APPLICABLE' },
    ]));

    expect(result.status).toBe('NOT_APPLICABLE');
  });

  it('treats satisfied and not-applicable requirements as SATISFIED', () => {
    const secondRequirement = {
      ...requirement,
      id: 'req-2',
      name: 'Redundancy',
      category: 'REDUNDANCY' as const,
    };

    const result = evaluateSafety(
      context(
        [requirement, secondRequirement],
        [
          check,
          {
            ...check,
            id: 'check-2',
            requirementId: 'req-2',
            status: 'NOT_APPLICABLE',
          },
        ],
      ),
    );

    expect(result.status).toBe('SATISFIED');
  });

  it('does not declare safety when no requirements exist', () => {
    const result = evaluateSafety(context([], []));

    expect(result.status).toBe('UNKNOWN');
    expect(result.findings[0].code).toBe('NO_SAFETY_REQUIREMENTS_DEFINED');
  });

  it('returns UNKNOWN when multiple checks match one requirement', () => {
    const result = evaluateSafety(context([requirement], [
      check,
      { ...check, id: 'check-2', status: 'VIOLATED' },
    ]));

    expect(result.status).toBe('UNKNOWN');
    expect(result.findings[0].code).toBe('SAFETY_CHECK_AMBIGUOUS');
  });

  it('does not evaluate a requirement belonging to another operation', () => {
    const result = evaluateSafety(context([
      { ...requirement, operationId: 'op-2' },
    ]));

    expect(result.status).toBe('UNKNOWN');
    expect(result.findings[0].code).toBe('SAFETY_REQUIREMENT_OPERATION_MISMATCH');
  });

  it('preserves assessment metadata and evidence references', () => {
    const result = evaluateSafety(context());

    expect(result).toMatchObject({
      id: 'assessment-1',
      operationId: 'op-1',
      dimension: 'SAFETY',
      operationStateVersion: 1,
      reasoningVersion: '1.0.0',
    });
    expect(result.findings[0].evidenceObservationIds).toEqual(['obs-1']);
  });
});