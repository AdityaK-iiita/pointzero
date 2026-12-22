import { describe, expect, it } from 'vitest';
import { Operation } from '../../domain/operation';
import { Claim } from '../../domain/claims';
import { Observation } from '../../domain/evidence';
import { OperationalTask } from '../../domain/task';
import { SafetyRequirement, SafetyCheck } from '../../domain/safety';
import { RecoveryPath, RecoveryPrerequisiteCheck } from '../../domain/recovery';
import { OperationAssessmentContext, evaluateOperation } from '../operation-evaluator';
import { validateOperationAssessment } from '../../domain/operation-assessment.validation';

const operation: Operation = {
  id: 'op-1',
  name: 'Production migration',
  description: 'Migrate the production database.',
  outcome: {
    description: 'Migration completes successfully.',
    successCriteria: ['Database is available'],
  },
  scope: { included: ['Database migration'], excluded: [] },
  lifecycle: 'PLANNED',
  createdAt: '2026-12-14T10:00:00.000Z',
  updatedAt: '2026-12-14T10:00:00.000Z',
  stateVersion: 1,
};

const task: OperationalTask = {
  id: 'task-1',
  operationId: 'op-1',
  name: 'Restore database',
  description: 'Restore the verified backup.',
  lifecycle: 'NOT_STARTED',
  dependencies: [],
  requiredResources: [],
  duration: { minimumMinutes: 20, expectedMinutes: 30, maximumMinutes: 40 },
  reversibility: 'REVERSIBLE',
};

const requirement: SafetyRequirement = {
  id: 'req-1',
  operationId: 'op-1',
  name: 'Verified backup',
  description: 'A restorable backup must exist.',
  category: 'BACKUP',
};

const safetyCheck: SafetyCheck = {
  id: 'check-1',
  requirementId: 'req-1',
  status: 'SATISFIED',
  explanation: 'Restore test passed.',
    requiredClaimAssessmentIds: [],
  evidenceObservationIds: ['obs-1'],
};

const recoveryPath: RecoveryPath = {
  id: 'recovery-1',
  operationId: 'op-1',
  name: 'Restore database',
  trigger: {
    id: 'trigger-1',
    type: 'TASK_FAILURE',
    description: 'Migration fails.',
    sourceTaskIds: ['task-1'],
  },
  prerequisites: [
    { id: 'backup', description: 'Verified backup exists.', required: true },
  ],
  recoveryTaskIds: ['task-1'],
  outcome: {
    description: 'Database restored.',
    acceptableStateCriteria: ['Integrity verified'],
  },
  durationEstimate: { minimumMinutes: 20, expectedMinutes: 30, maximumMinutes: 40 },
  maximumDurationMinutes: 45,
};

const recoveryCheck: RecoveryPrerequisiteCheck = {
  id: 'recovery-check-1',
  recoveryPathId: 'recovery-1',
  prerequisiteId: 'backup',
  status: 'SATISFIED',
  explanation: 'Backup restore test passed.',
    requiredClaimAssessmentIds: [],
  evidenceObservationIds: ['obs-1'],
};

const context = (
  overrides: Partial<OperationAssessmentContext> = {},
): OperationAssessmentContext => ({
  assessmentId: 'operation-assessment-1',
  evaluatedAt: '2026-12-14T10:30:00.000Z',
  reasoningVersion: '1.0.0',
  operation,
  tasks: [task],
  resourceCapacities: [],
  window: {
    earliestStartAt: '2026-12-14T11:00:00.000Z',
    latestFinishAt: '2026-12-14T12:00:00.000Z',
  },
  safetyRequirements: [requirement],
  safetyChecks: [safetyCheck],
  recoveryPaths: [recoveryPath],
  recoveryPrerequisiteChecks: [recoveryCheck],
  claims: [],
  observations: [],
  maxEvidenceAgeMs: 60 * 60 * 1000,
  ...overrides,
});

describe('evaluateOperation', () => {
  it('evaluates and preserves all three reasoning dimensions', () => {
    const result = evaluateOperation(context());

    expect(result.dimensions.map(dimension => dimension.dimension)).toEqual([
      'FEASIBILITY',
      'SAFETY',
      'RECOVERABILITY',
    ]);
  });

  it('returns SATISFIED when all three dimensions are satisfied', () => {
    expect(evaluateOperation(context()).status).toBe('SATISFIED');
  });

  it('returns VIOLATED when safety is violated even if other dimensions pass', () => {
    const result = evaluateOperation(context({
      safetyChecks: [{ ...safetyCheck, status: 'VIOLATED' }],
    }));

    expect(result.status).toBe('VIOLATED');
    expect(result.dimensions.find(d => d.dimension === 'SAFETY')?.status)
      .toBe('VIOLATED');
  });

  it('returns VIOLATED when feasibility is violated', () => {
    const result = evaluateOperation(context({
      tasks: [{
        ...task,
        duration: { minimumMinutes: 90, expectedMinutes: 100, maximumMinutes: 110 },
      }],
    }));

    expect(result.dimensions.find(d => d.dimension === 'FEASIBILITY')?.status)
      .toBe('VIOLATED');
    expect(result.status).toBe('VIOLATED');
  });

  it('returns UNKNOWN when a dimension cannot be established', () => {
    const result = evaluateOperation(context({
      safetyRequirements: [],
      safetyChecks: [],
    }));

    expect(result.dimensions.find(d => d.dimension === 'SAFETY')?.status)
      .toBe('UNKNOWN');
    expect(result.status).toBe('UNKNOWN');
  });

    it('gives VIOLATED precedence over UNKNOWN across dimensions', () => {
    const result = evaluateOperation(context({
      safetyChecks: [{ ...safetyCheck, status: 'VIOLATED' }],
      recoveryPaths: [],
      recoveryPrerequisiteChecks: [],
    }));

    expect(result.dimensions.some(d => d.status === 'UNKNOWN')).toBe(true);
    expect(result.status).toBe('VIOLATED');
  });

it('preserves evidence references in dimension findings', () => {
    const result = evaluateOperation(context());

    const safety = result.dimensions.find(d => d.dimension === 'SAFETY');
    expect(safety?.findings[0].evidenceObservationIds).toEqual(['obs-1']);
  });

  it('assigns distinct deterministic IDs to dimension assessments', () => {
    const result = evaluateOperation(context());

    expect(result.dimensions.map(d => d.id)).toEqual([
      'operation-assessment-1:FEASIBILITY',
      'operation-assessment-1:SAFETY',
      'operation-assessment-1:RECOVERABILITY',
    ]);
  });

  it('preserves shared operation and reasoning metadata', () => {
    const result = evaluateOperation(context());

    expect(result).toMatchObject({
      id: 'operation-assessment-1',
      operationId: 'op-1',
      operationStateVersion: 1,
      evaluatedAt: '2026-12-14T10:30:00.000Z',
      reasoningVersion: '1.0.0',
    });

    for (const dimension of result.dimensions) {
      expect(dimension.operationId).toBe(result.operationId);
      expect(dimension.operationStateVersion).toBe(result.operationStateVersion);
      expect(dimension.evaluatedAt).toBe(result.evaluatedAt);
      expect(dimension.reasoningVersion).toBe(result.reasoningVersion);
    }
  });

  it('returns the same result for the same input', () => {
    expect(evaluateOperation(context())).toEqual(evaluateOperation(context()));
  });

    it('rejects a satisfied safety check when its required claim is contradicted', () => {
    const testClaim: Claim = {
      id: 'claim-1',
      operationId: 'op-1',
      statement: 'Backup is verified',
      reference: { entityType: 'TASK', entityId: 'task-1' },
      subject: 'backup.verified',
      expectedValue: { type: 'BOOLEAN', value: true },
      createdAt: '2026-12-14T10:00:00.000Z',
    };

    const observation: Observation = {
      id: 'observation-1',
      sourceId: 'source-1',
      operationId: 'op-1',
      reference: { entityType: 'TASK', entityId: 'task-1' },
      subject: 'backup.verified',
      value: { type: 'BOOLEAN', value: false },
      observedAt: '2026-12-14T10:00:00.000Z',
      recordedAt: '2026-12-14T10:01:00.000Z',
      supersedesObservationId: null,
    };

    const result = evaluateOperation(context({
      claims: [testClaim],
      observations: [observation],
      safetyChecks: [{
        ...safetyCheck,
        requiredClaimAssessmentIds: [
          'operation-assessment-1:CLAIM:claim-1',
        ],
      }],
    }));

    const safety = result.dimensions.find(
      dimension => dimension.dimension === 'SAFETY',
    );

    expect(safety?.status).toBe('VIOLATED');
    expect(safety?.findings[0].code).toBe('SAFETY_BACKUP_VIOLATED');
    expect(safety?.findings[0].claimAssessmentIds).toContain(
      'operation-assessment-1:CLAIM:claim-1',
    );
    expect(safety?.findings[0].evidenceObservationIds).toContain(
      'observation-1',
    );
  });

    it('rejects a satisfied recovery prerequisite when its required claim is contradicted', () => {
    const testClaim: Claim = {
      id: 'claim-1',
      operationId: 'op-1',
      statement: 'Backup is verified',
      reference: { entityType: 'TASK', entityId: 'task-1' },
      subject: 'backup.verified',
      expectedValue: { type: 'BOOLEAN', value: true },
      createdAt: '2026-12-14T10:00:00.000Z',
    };

    const observation: Observation = {
      id: 'observation-1',
      sourceId: 'source-1',
      operationId: 'op-1',
      reference: { entityType: 'TASK', entityId: 'task-1' },
      subject: 'backup.verified',
      value: { type: 'BOOLEAN', value: false },
      observedAt: '2026-12-14T10:00:00.000Z',
      recordedAt: '2026-12-14T10:01:00.000Z',
      supersedesObservationId: null,
    };

    const result = evaluateOperation(context({
      claims: [testClaim],
      observations: [observation],
      recoveryPrerequisiteChecks: [{
        ...recoveryCheck,
        requiredClaimAssessmentIds: [
          'operation-assessment-1:CLAIM:claim-1',
        ],
      }],
    }));

    const recovery = result.dimensions.find(
      dimension => dimension.dimension === 'RECOVERABILITY',
    );

    expect(recovery?.status).toBe('VIOLATED');
    expect(recovery?.findings[0].code).toBe(
      'RECOVERY_PREREQUISITE_VIOLATED',
    );
    expect(recovery?.findings[0].claimAssessmentIds).toContain(
      'operation-assessment-1:CLAIM:claim-1',
    );
    expect(recovery?.findings[0].evidenceObservationIds).toContain(
      'observation-1',
    );
  });

    it('marks safety and recovery UNKNOWN when required claim evidence is missing', () => {
    const testClaim: Claim = {
      id: 'claim-1',
      operationId: 'op-1',
      statement: 'Backup is verified',
      reference: { entityType: 'TASK', entityId: 'task-1' },
      subject: 'backup.verified',
      expectedValue: { type: 'BOOLEAN', value: true },
      createdAt: '2026-12-14T10:00:00.000Z',
    };

    const requiredClaimId = 'operation-assessment-1:CLAIM:claim-1';

    const result = evaluateOperation(context({
      claims: [testClaim],
      observations: [],
      safetyChecks: [{
        ...safetyCheck,
        requiredClaimAssessmentIds: [requiredClaimId],
      }],
      recoveryPrerequisiteChecks: [{
        ...recoveryCheck,
        requiredClaimAssessmentIds: [requiredClaimId],
      }],
    }));

    const safety = result.dimensions.find(
      dimension => dimension.dimension === 'SAFETY',
    );
    const recovery = result.dimensions.find(
      dimension => dimension.dimension === 'RECOVERABILITY',
    );

    expect(safety?.status).toBe('UNKNOWN');
    expect(safety?.findings[0].code).toBe('SAFETY_BACKUP_UNKNOWN');

    expect(recovery?.status).toBe('UNKNOWN');
    expect(recovery?.findings[0].code).toBe(
      'RECOVERY_PREREQUISITE_UNKNOWN',
    );

    expect(result.status).toBe('UNKNOWN');
  });
    it('returns an assessment that passes operation assessment validation', () => {
  const assessment = evaluateOperation(context());

  expect(validateOperationAssessment(assessment)).toEqual([]);
});
    it('rejects an assessment with invalid evaluation metadata', () => {
  expect(() =>
    evaluateOperation({
      ...context(),
      evaluatedAt: 'invalid-timestamp',
    }),
  ).toThrow(/Operation assessment invariant violation/);
});
});