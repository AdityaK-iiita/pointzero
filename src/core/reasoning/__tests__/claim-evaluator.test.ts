import { describe, it, expect } from 'vitest';
import { Claim } from '../../domain/claims';
import { Observation } from '../../domain/evidence';
import { evaluateClaim } from '../claim-evaluator';

const claim: Claim = {
  id: 'claim-1',
  operationId: 'op-1',
  statement: 'Production database backup is verified',
  reference: { entityType: 'TASK', entityId: 'task-1' },
  subject: 'backup.verified',
  expectedValue: { type: 'BOOLEAN', value: true },
  createdAt: '2026-12-14T10:00:00.000Z',
};

const policy = {
  assessmentId: 'assessment-1',
  evaluatedAt: '2026-12-14T10:10:00.000Z',
  maxAgeMs: 60 * 60 * 1000,
  operationStateVersion: 1,
  reasoningVersion: '1.0.0',
};

const observation: Observation = {
  id: 'observation-1',
  sourceId: 'source-1',
  operationId: 'op-1',
  reference: { entityType: 'TASK', entityId: 'task-1' },
  subject: 'backup.verified',
  value: { type: 'BOOLEAN', value: true },
  observedAt: '2026-12-14T10:00:00.000Z',
  recordedAt: '2026-12-14T10:01:00.000Z',
  supersedesObservationId: null,
};

describe('evaluateClaim', () => {
  it('supports a claim with matching current evidence', () => {
    const result = evaluateClaim(claim, [observation], policy);
    expect(result.status).toBe('SUPPORTED');
    expect(result.supportingObservationIds).toEqual(['observation-1']);
  });

  it('contradicts a claim with conflicting current evidence', () => {
    const conflicting = {
      ...observation,
      value: { type: 'BOOLEAN' as const, value: false },
    };

    const result = evaluateClaim(claim, [conflicting], policy);
    expect(result.status).toBe('CONTRADICTED');
    expect(result.contradictingObservationIds).toEqual(['observation-1']);
  });

  it('excludes stale evidence', () => {
    const stale = {
      ...observation,
      observedAt: '2026-12-14T08:00:00.000Z',
    };

    const result = evaluateClaim(claim, [stale], policy);
    expect(result.status).toBe('INSUFFICIENT');
    expect(result.supportingObservationIds).toHaveLength(0);
  });

  it('excludes superseded observations', () => {
    const current = {
      ...observation,
      id: 'observation-2',
      value: { type: 'BOOLEAN' as const, value: false },
      observedAt: '2026-12-14T10:05:00.000Z',
      recordedAt: '2026-12-14T10:06:00.000Z',
      supersedesObservationId: 'observation-1',
    };

    const result = evaluateClaim(claim, [observation, current], policy);
    expect(result.status).toBe('CONTRADICTED');
    expect(result.supportingObservationIds).toHaveLength(0);
    expect(result.contradictingObservationIds).toEqual(['observation-2']);
  });

  it('does not treat unknown observations as support or contradiction', () => {
    const unknown = {
      ...observation,
      value: { type: 'UNKNOWN' as const, reason: 'Verification unavailable' },
    };

    const result = evaluateClaim(claim, [unknown], policy);
    expect(result.status).toBe('INSUFFICIENT');
    expect(result.supportingObservationIds).toHaveLength(0);
    expect(result.contradictingObservationIds).toHaveLength(0);
  });

  it('preserves both evidence sets when current observations conflict', () => {
    const conflicting = {
      ...observation,
      id: 'observation-2',
      value: { type: 'BOOLEAN' as const, value: false },
    };

    const result = evaluateClaim(claim, [observation, conflicting], policy);
    expect(result.status).toBe('CONTRADICTED');
    expect(result.supportingObservationIds).toEqual(['observation-1']);
    expect(result.contradictingObservationIds).toEqual(['observation-2']);
  });

  it('ignores evidence about another subject or entity', () => {
    const unrelated = {
      ...observation,
      subject: 'database.replication.healthy',
    };

    const result = evaluateClaim(claim, [unrelated], policy);
    expect(result.status).toBe('INSUFFICIENT');
  });

  it('rejects a negative freshness window', () => {
    expect(() => evaluateClaim(claim, [observation], {
      ...policy,
      maxAgeMs: -1,
    })).toThrow();
  });
});