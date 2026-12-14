import { describe, it, expect } from 'vitest';
import { Claim, ClaimAssessment } from '../claims';
import { validateClaim, validateClaimAssessment, validateClaimRegistry } from '../claims.validation';

const claim: Claim = {
  id: 'claim-1',
  operationId: 'op-1',
  statement: 'Production database backup is verified',
  reference: { entityType: 'TASK', entityId: 'task-1' },
  subject: 'backup.verified',
  expectedValue: { type: 'BOOLEAN', value: true },
  createdAt: '2026-12-14T10:00:00.000Z',
};

const assessment: ClaimAssessment = {
  id: 'assessment-1',
  claimId: 'claim-1',
  operationId: 'op-1',
  status: 'SUPPORTED',
  supportingObservationIds: ['observation-1'],
  contradictingObservationIds: [],
  explanation: 'The backup verification record supports the claim.',
  evaluatedAt: '2026-12-14T10:05:00.000Z',
  operationStateVersion: 1,
  reasoningVersion: '1.0.0',
};

describe('validateClaim', () => {
  it('accepts a valid claim', () => {
    expect(validateClaim(claim)).toHaveLength(0);
  });

  it('rejects missing claim identity and statement', () => {
    const invalid = { ...claim, id: '', statement: ' ' };
    const codes = validateClaim(invalid).map(issue => issue.code);
    expect(codes).toContain('MISSING_CLAIM_ID');
    expect(codes).toContain('MISSING_CLAIM_STATEMENT');
  });

  it('rejects an invalid creation timestamp', () => {
    expect(validateClaim({ ...claim, createdAt: 'invalid-date' }).some(issue => issue.code === 'INVALID_CLAIM_TIME')).toBe(true);
  });
});

describe('validateClaimAssessment', () => {
  it('accepts a valid assessment', () => {
    expect(validateClaimAssessment(assessment)).toHaveLength(0);
  });

  it('accepts an assessment with both supporting and contradicting evidence', () => {
    const mixed = { ...assessment, contradictingObservationIds: ['observation-2'] };
    expect(validateClaimAssessment(mixed)).toHaveLength(0);
  });

  it('rejects a missing explanation', () => {
    expect(validateClaimAssessment({ ...assessment, explanation: ' ' }).some(issue => issue.code === 'MISSING_ASSESSMENT_EXPLANATION')).toBe(true);
  });

  it('rejects an invalid operation state version', () => {
    expect(validateClaimAssessment({ ...assessment, operationStateVersion: -1 }).some(issue => issue.code === 'INVALID_OPERATION_STATE_VERSION')).toBe(true);
  });

  it('rejects a missing reasoning version', () => {
    expect(validateClaimAssessment({ ...assessment, reasoningVersion: ' ' }).some(issue => issue.code === 'MISSING_REASONING_VERSION')).toBe(true);
  });

  it('rejects duplicate supporting observation IDs', () => {
    const invalid = { ...assessment, supportingObservationIds: ['observation-1', 'observation-1'] };
    expect(validateClaimAssessment(invalid).some(issue => issue.code === 'DUPLICATE_SUPPORTING_OBSERVATION')).toBe(true);
  });

  it('rejects empty contradicting observation IDs', () => {
    const invalid = { ...assessment, contradictingObservationIds: [' '] };
    expect(validateClaimAssessment(invalid).some(issue => issue.code === 'EMPTY_CONTRADICTING_OBSERVATION_ID')).toBe(true);
  });
});


describe('validateClaimRegistry', () => {
  it('accepts a valid claim assessment and its evidence', () => {
    const evidence = { id: 'observation-1', sourceId: 'source-1', operationId: 'op-1', reference: { entityType: 'TASK' as const, entityId: 'task-1' }, subject: 'backup.verified', value: { type: 'BOOLEAN' as const, value: true }, observedAt: '2026-12-14T10:00:00.000Z', recordedAt: '2026-12-14T10:01:00.000Z', supersedesObservationId: null };
    expect(validateClaimRegistry([claim], [assessment], [evidence])).toHaveLength(0);
  });

  it('rejects duplicate claim IDs', () => {
    expect(validateClaimRegistry([claim, claim], [], []).some(issue => issue.code === 'DUPLICATE_CLAIM_ID')).toBe(true);
  });

  it('rejects an unknown assessment claim', () => {
    expect(validateClaimRegistry([], [assessment], []).some(issue => issue.code === 'UNKNOWN_ASSESSMENT_CLAIM')).toBe(true);
  });

  it('rejects duplicate assessment IDs', () => {
    expect(validateClaimRegistry([claim], [assessment, assessment], []).some(issue => issue.code === 'DUPLICATE_ASSESSMENT_ID')).toBe(true);
  });

  it('rejects an assessment belonging to another operation', () => {
    const invalid = { ...assessment, operationId: 'op-2' };
    expect(validateClaimRegistry([claim], [invalid], []).some(issue => issue.code === 'ASSESSMENT_CLAIM_OPERATION_MISMATCH')).toBe(true);
  });

  it('rejects an unknown observation reference', () => {
    expect(validateClaimRegistry([claim], [assessment], []).some(issue => issue.code === 'UNKNOWN_ASSESSMENT_OBSERVATION')).toBe(true);
  });

  it('rejects evidence belonging to another operation', () => {
    const evidence = { id: 'observation-1', sourceId: 'source-1', operationId: 'op-2', reference: { entityType: 'TASK' as const, entityId: 'task-1' }, subject: 'backup.verified', value: { type: 'BOOLEAN' as const, value: true }, observedAt: '2026-12-14T10:00:00.000Z', recordedAt: '2026-12-14T10:01:00.000Z', supersedesObservationId: null };
    expect(validateClaimRegistry([claim], [assessment], [evidence]).some(issue => issue.code === 'ASSESSMENT_OBSERVATION_OPERATION_MISMATCH')).toBe(true);
  });

  it('rejects an observation assigned both evidence roles', () => {
    const mixed = { ...assessment, contradictingObservationIds: ['observation-1'] };
    expect(validateClaimRegistry([claim], [mixed], []).some(issue => issue.code === 'CONFLICTING_OBSERVATION_ROLE')).toBe(true);
  });

  it('allows multiple historical assessments for one claim', () => {
    const previous = { ...assessment, id: 'assessment-old', operationStateVersion: 0 };
    expect(validateClaimRegistry([claim], [previous, assessment], [{ id: 'observation-1', sourceId: 'source-1', operationId: 'op-1', reference: { entityType: 'TASK' as const, entityId: 'task-1' }, subject: 'backup.verified', value: { type: 'BOOLEAN' as const, value: true }, observedAt: '2026-12-14T10:00:00.000Z', recordedAt: '2026-12-14T10:01:00.000Z', supersedesObservationId: null }])).toHaveLength(0);
  });
});
