import { describe, it, expect } from 'vitest';
import { EvidenceSource, Observation } from '../evidence';
import { validateEvidenceSource, validateObservation, validateEvidenceRegistry } from '../evidence.validation';

const source: EvidenceSource = {
  id: 'source-1',
  type: 'MONITORING',
  name: 'Production monitoring',
  description: 'Production infrastructure metrics',
};

const observation: Observation = {
  id: 'observation-1',
  sourceId: 'source-1',
  operationId: 'op-1',
  reference: { entityType: 'TASK', entityId: 'task-1' },
  subject: 'Database replication lag',
  value: { type: 'NUMBER', value: 0, unit: 'seconds' },
  observedAt: '2026-12-14T10:00:00.000Z',
  recordedAt: '2026-12-14T10:01:00.000Z',
  supersedesObservationId: null,
};

describe('validateEvidenceSource', () => {
  it('accepts a valid evidence source', () => {
    expect(validateEvidenceSource(source)).toHaveLength(0);
  });

  it('rejects a missing source ID', () => {
    expect(validateEvidenceSource({ ...source, id: '' }).some(issue => issue.code === 'MISSING_EVIDENCE_SOURCE_ID')).toBe(true);
  });

  it('rejects a missing source name', () => {
    expect(validateEvidenceSource({ ...source, name: ' ' }).some(issue => issue.code === 'MISSING_EVIDENCE_SOURCE_NAME')).toBe(true);
  });
});

describe('validateObservation', () => {
  it('accepts a valid numeric observation', () => {
    expect(validateObservation(observation)).toHaveLength(0);
  });

  it('rejects missing observation identity', () => {
    const invalid = { ...observation, id: '', sourceId: '' };
    const codes = validateObservation(invalid).map(issue => issue.code);
    expect(codes).toContain('MISSING_OBSERVATION_ID');
    expect(codes).toContain('MISSING_OBSERVATION_SOURCE');
  });

  it('rejects invalid timestamps', () => {
    const invalid = { ...observation, observedAt: 'invalid-date' };
    expect(validateObservation(invalid).some(issue => issue.code === 'INVALID_OBSERVATION_TIME')).toBe(true);
  });

  it('rejects recording before observation', () => {
    const invalid = { ...observation, recordedAt: '2026-12-14T09:59:00.000Z' };
    expect(validateObservation(invalid).some(issue => issue.code === 'RECORDING_BEFORE_OBSERVATION')).toBe(true);
  });

  it('rejects non-finite numeric values', () => {
    const invalid = { ...observation, value: { type: 'NUMBER' as const, value: Infinity, unit: null } };
    expect(validateObservation(invalid).some(issue => issue.code === 'INVALID_OBSERVATION_NUMBER')).toBe(true);
  });

  it('rejects an unknown value without a reason', () => {
    const invalid = { ...observation, value: { type: 'UNKNOWN' as const, reason: ' ' } };
    expect(validateObservation(invalid).some(issue => issue.code === 'MISSING_UNKNOWN_REASON')).toBe(true);
  });

  it('rejects an empty string value', () => {
    const invalid = { ...observation, value: { type: 'STRING' as const, value: ' ' } };
    expect(validateObservation(invalid).some(issue => issue.code === 'EMPTY_OBSERVATION_VALUE')).toBe(true);
  });
});


describe('validateEvidenceRegistry', () => {
  it('accepts a valid source and observation', () => {
    expect(validateEvidenceRegistry([source], [observation])).toHaveLength(0);
  });

  it('rejects an observation with an unknown source', () => {
    const invalid = { ...observation, sourceId: 'missing-source' };
    expect(validateEvidenceRegistry([source], [invalid]).some(issue => issue.code === 'UNKNOWN_EVIDENCE_SOURCE')).toBe(true);
  });

  it('rejects duplicate observation IDs', () => {
    const duplicate = { ...observation };
    expect(validateEvidenceRegistry([source], [observation, duplicate]).some(issue => issue.code === 'DUPLICATE_OBSERVATION_ID')).toBe(true);
  });

  it('rejects an unknown superseded observation', () => {
    const invalid = { ...observation, supersedesObservationId: 'missing-observation' };
    expect(validateEvidenceRegistry([source], [invalid]).some(issue => issue.code === 'UNKNOWN_SUPERSEDED_OBSERVATION')).toBe(true);
  });

  it('rejects self-supersession', () => {
    const invalid = { ...observation, supersedesObservationId: observation.id };
    expect(validateEvidenceRegistry([source], [invalid]).some(issue => issue.code === 'OBSERVATION_SUPERSEDES_ITSELF')).toBe(true);
  });

  it('rejects supersession across operations', () => {
    const previous = { ...observation, id: 'observation-old' };
    const current = { ...observation, operationId: 'op-2', supersedesObservationId: previous.id };
    expect(validateEvidenceRegistry([source], [previous, current]).some(issue => issue.code === 'CROSS_OPERATION_SUPERSESSION')).toBe(true);
  });

  it('accepts a valid supersession chain', () => {
    const previous = { ...observation, id: 'observation-old' };
    const current = { ...observation, supersedesObservationId: previous.id };
    expect(validateEvidenceRegistry([source], [previous, current])).toHaveLength(0);
  });

  it('rejects branching supersession', () => {
  const previous = { ...observation, id: 'observation-old' };
  const first = { ...observation, id: 'observation-new-1', supersedesObservationId: previous.id };
  const second = { ...observation, id: 'observation-new-2', supersedesObservationId: previous.id };

  expect(validateEvidenceRegistry([source], [previous, first, second])
    .some(issue => issue.code === 'BRANCHED_OBSERVATION_SUPERSESSION')).toBe(true);
});

it('rejects supersession cycles', () => {
  const first = { ...observation, id: 'observation-1', supersedesObservationId: 'observation-2' };
  const second = { ...observation, id: 'observation-2', supersedesObservationId: 'observation-1' };

  expect(validateEvidenceRegistry([source], [first, second])
    .some(issue => issue.code === 'OBSERVATION_SUPERSESSION_CYCLE')).toBe(true);
});

it('rejects supersession across different subjects', () => {
  const previous = { ...observation, id: 'observation-old' };
  const current = { ...observation, subject: 'database.backup.verified', supersedesObservationId: previous.id };

  expect(validateEvidenceRegistry([source], [previous, current])
    .some(issue => issue.code === 'SUPERSESSION_TARGET_MISMATCH')).toBe(true);
});

it('rejects supersession across different entity references', () => {
  const previous = { ...observation, id: 'observation-old' };
  const current = {
    ...observation,
    reference: { entityType: 'OPERATION' as const, entityId: 'op-1' },
    supersedesObservationId: previous.id,
  };

  expect(validateEvidenceRegistry([source], [previous, current])
    .some(issue => issue.code === 'SUPERSESSION_TARGET_MISMATCH')).toBe(true);
});
});
