import { describe, expect, it } from 'vitest';
import { ClaimAssessment } from '../../domain/claims';
import { resolveClaimDependencies } from '../claim-dependency';

const expected = {
  operationId: 'op-1',
  evaluatedAt: '2026-12-14T10:30:00.000Z',
  operationStateVersion: 1,
  reasoningVersion: '1.0.0',
};

const assessment: ClaimAssessment = {
  id: 'claim-assessment-1',
  claimId: 'claim-1',
  operationId: 'op-1',
  status: 'SUPPORTED',
  supportingObservationIds: ['obs-1'],
  contradictingObservationIds: [],
  explanation: 'Evidence supports the claim.',
  evaluatedAt: expected.evaluatedAt,
  operationStateVersion: 1,
  reasoningVersion: '1.0.0',
};

describe('resolveClaimDependencies', () => {
  it('preserves declared status for supported dependencies', () => {
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1'],
      [assessment],
      expected,
    );
    expect(result.status).toBe('SATISFIED');
    expect(result.evidenceObservationIds).toEqual(['obs-1']);
  });

  it('returns UNKNOWN for a missing dependency', () => {
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['missing'],
      [assessment],
      expected,
    );
    expect(result.status).toBe('UNKNOWN');
    expect(result.evidenceObservationIds).toEqual([]);
  });
  it('returns UNKNOWN for duplicate assessment IDs', () => {
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1'],
      [assessment, assessment],
      expected,
    );
    expect(result.status).toBe('UNKNOWN');
    expect(result.evidenceObservationIds).toEqual([]);
  });

  it('returns UNKNOWN for insufficient evidence', () => {
    const insufficient: ClaimAssessment = {
      ...assessment,
      status: 'INSUFFICIENT',
      supportingObservationIds: [],
    };
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1'],
      [insufficient],
      expected,
    );
    expect(result.status).toBe('UNKNOWN');
    expect(result.evidenceObservationIds).toEqual([]);
  });
  it('rejects a different operation ID', () => {
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1'],
      [{ ...assessment, operationId: 'op-2' }],
      expected,
    );
    expect(result.status).toBe('UNKNOWN');
    expect(result.evidenceObservationIds).toEqual([]);
  });

  it('rejects a different evaluation timestamp', () => {
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1'],
      [{ ...assessment, evaluatedAt: '2026-12-14T10:20:00.000Z' }],
      expected,
    );
    expect(result.status).toBe('UNKNOWN');
  });

  it('rejects an older operation state version', () => {
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1'],
      [{ ...assessment, operationStateVersion: 0 }],
      expected,
    );
    expect(result.status).toBe('UNKNOWN');
  });

  it('rejects a different reasoning version', () => {
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1'],
      [{ ...assessment, reasoningVersion: '0.9.0' }],
      expected,
    );
    expect(result.status).toBe('UNKNOWN');
  });
  it('returns VIOLATED for a contradicted dependency', () => {
    const contradicted: ClaimAssessment = {
      ...assessment,
      status: 'CONTRADICTED',
      supportingObservationIds: [],
      contradictingObservationIds: ['obs-2'],
    };
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1'],
      [contradicted],
      expected,
    );
    expect(result.status).toBe('VIOLATED');
    expect(result.evidenceObservationIds).toEqual(['obs-2']);
  });

  it('gives contradiction precedence over a missing dependency', () => {
    const contradicted: ClaimAssessment = {
      ...assessment,
      status: 'CONTRADICTED',
      supportingObservationIds: [],
      contradictingObservationIds: ['obs-2'],
    };
    const result = resolveClaimDependencies(
      'SATISFIED',
      ['claim-assessment-1', 'missing'],
      [contradicted],
      expected,
    );
    expect(result.status).toBe('VIOLATED');
  });

  it('preserves declared status when no dependencies are required', () => {
    const result = resolveClaimDependencies(
      'NOT_APPLICABLE',
      [],
      [],
      expected,
    );
    expect(result.status).toBe('NOT_APPLICABLE');
    expect(result.claimAssessmentIds).toEqual([]);
    expect(result.evidenceObservationIds).toEqual([]);
  });
});
