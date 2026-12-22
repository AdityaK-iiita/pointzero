
import { describe, expect, it } from 'vitest';

import { Operation } from '../../domain/operation';
import { AssessmentStatus } from '../../domain/assessment';
import { OperationAssessment } from '../../domain/operation-assessment';
import { evaluateDecision } from '../decision-evaluator';

const evaluatedAt = '2026-12-15T10:00:00.000Z';
const reasoningVersion = '1.0.0';

function makeOperation(): Operation {
  return {
    id: 'operation-1',
    name: 'Test operation',
    description: 'Test operation description',
    outcome: {
      description: 'Complete the test operation',
      successCriteria: ['Operation completed'],
    },
    scope: {
      included: ['Test scope'],
      excluded: [],
    },
    lifecycle: 'PLANNED',
    createdAt: evaluatedAt,
    updatedAt: evaluatedAt,
    stateVersion: 1,
  };
}

function makeAssessment(
  status: AssessmentStatus,
): OperationAssessment {
  const dimensions = [
    'FEASIBILITY',
    'SAFETY',
    'RECOVERABILITY',
  ] as const;

  return {
    id: 'assessment-1',
    operationId: 'operation-1',
    status,
    evaluatedAt,
    operationStateVersion: 1,
    reasoningVersion,
    dimensions: dimensions.map(dimension => ({
      id: `assessment-${dimension}`,
      operationId: 'operation-1',
      dimension,
      status,
      findings: [
        {
          code: 'TEST_FINDING',
          status,
          message: 'Test assessment finding.',
          reference: null,
          evidenceObservationIds: [],
          claimAssessmentIds: [],
        },
      ],
      explanation: 'Test dimension assessment.',
      evaluatedAt,
      operationStateVersion: 1,
      reasoningVersion,
    })),
  };
}

function makeContext(status: AssessmentStatus) {
  return {
    decisionId: 'decision-1',
    decidedAt: evaluatedAt,
    reasoningVersion,
    operation: makeOperation(),
    assessment: makeAssessment(status),
  };
}

describe('evaluateDecision', () => {
  it('returns PERMIT for a SATISFIED assessment', () => {
    expect(evaluateDecision(makeContext('SATISFIED')).outcome)
      .toBe('PERMIT');
  });

  it('returns DENY for a VIOLATED assessment', () => {
    expect(evaluateDecision(makeContext('VIOLATED')).outcome)
      .toBe('DENY');
  });

  it('returns DEFER for an UNKNOWN assessment', () => {
    expect(evaluateDecision(makeContext('UNKNOWN')).outcome)
      .toBe('DEFER');
  });

  it('returns DEFER for a NOT_APPLICABLE assessment', () => {
    expect(evaluateDecision(makeContext('NOT_APPLICABLE')).outcome)
      .toBe('DEFER');
  });

  it('rejects an assessment belonging to another operation', () => {
    const context = makeContext('SATISFIED');
    context.assessment.operationId = 'another-operation';

    expect(() => evaluateDecision(context))
      .toThrow(/another operation/);
  });

  it('rejects a stale operation state version', () => {
    const context = makeContext('SATISFIED');
    context.operation.stateVersion = 2;

    expect(() => evaluateDecision(context))
      .toThrow(/stale operation assessment/);
  });

  it('rejects a mismatched reasoning version', () => {
    const context = makeContext('SATISFIED');
    context.reasoningVersion = '2.0.0';

    expect(() => evaluateDecision(context))
      .toThrow(/reasoning version/);
  });

  it('rejects an invalid assessment', () => {
    const context = makeContext('SATISFIED');
    context.assessment.id = '';

    expect(() => evaluateDecision(context))
      .toThrow(/invalid assessment/);
  });

  it('preserves operation and assessment references', () => {
    const decision = evaluateDecision(makeContext('SATISFIED'));

    expect(decision).toMatchObject({
      id: 'decision-1',
      operationId: 'operation-1',
      assessmentId: 'assessment-1',
      operationStateVersion: 1,
      reasoningVersion,
      decidedAt: evaluatedAt,
    });
  });

  it('does not change the operation lifecycle', () => {
    const context = makeContext('SATISFIED');
    const originalLifecycle = context.operation.lifecycle;

    evaluateDecision(context);

    expect(context.operation.lifecycle).toBe(originalLifecycle);
  });
});
