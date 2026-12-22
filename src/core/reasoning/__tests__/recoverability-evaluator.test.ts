import { describe, expect, it } from 'vitest';
import { Operation } from '../../domain/operation';
import { OperationalTask } from '../../domain/task';
import { RecoveryPath, RecoveryPrerequisiteCheck } from '../../domain/recovery';
import { evaluateRecoverability, RecoverabilityContext } from '../recoverability-evaluator';

const operation: Operation = {
  id: 'op-1',
  name: 'Database migration',
  description: 'Production database migration.',
  outcome: { description: 'Migration succeeds', successCriteria: ['Database available'] },
  scope: { included: ['Database'], excluded: [] },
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

const path: RecoveryPath = {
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

const check: RecoveryPrerequisiteCheck = {
  id: 'check-1',
  recoveryPathId: 'recovery-1',
  prerequisiteId: 'backup',
  status: 'SATISFIED',
  explanation: 'Backup restore test passed.',
    requiredClaimAssessmentIds: [],
  evidenceObservationIds: ['obs-1'],
};

const context = (
  recoveryPaths: RecoveryPath[] = [path],
  prerequisiteChecks: RecoveryPrerequisiteCheck[] = [check],
  tasks: OperationalTask[] = [task],
): RecoverabilityContext => ({
  assessmentId: 'assessment-1',
  evaluatedAt: '2026-12-14T10:30:00.000Z',
  reasoningVersion: '1.0.0',
  operation,
  tasks,
  recoveryPaths,
  prerequisiteChecks,
  claimAssessments: []
});

describe('evaluateRecoverability', () => {
  it('returns SATISFIED for a ready recovery path within its time limit', () => {
    expect(evaluateRecoverability(context()).status).toBe('SATISFIED');
  });

  it('returns UNKNOWN when no recovery path exists', () => {
    const result = evaluateRecoverability(context([], [], []));
    expect(result.status).toBe('UNKNOWN');
    expect(result.findings[0].code).toBe('NO_RECOVERY_PATH');
  });

  it('returns VIOLATED when a recovery task is missing', () => {
    const result = evaluateRecoverability(context([{
      ...path,
      recoveryTaskIds: ['missing'],
    }]));
    expect(result.status).toBe('VIOLATED');
  });

  it('returns VIOLATED when a trigger source task is missing', () => {
    const result = evaluateRecoverability(context([{
      ...path,
      trigger: { ...path.trigger, sourceTaskIds: ['missing'] },
    }]));
    expect(result.status).toBe('VIOLATED');
  });

  it('returns UNKNOWN when a required prerequisite is unchecked', () => {
    const result = evaluateRecoverability(context([path], []));
    expect(result.status).toBe('UNKNOWN');
  });

  it('returns VIOLATED when a required prerequisite is violated', () => {
    const result = evaluateRecoverability(context([path], [
      { ...check, status: 'VIOLATED' },
    ]));
    expect(result.status).toBe('VIOLATED');
  });

  it('returns UNKNOWN when prerequisite checks are ambiguous', () => {
    const result = evaluateRecoverability(context([path], [
      check,
      { ...check, id: 'check-2', status: 'VIOLATED' },
    ]));
    expect(result.status).toBe('UNKNOWN');
  });

  it('does not require checks for optional prerequisites', () => {
    const optionalPath = {
      ...path,
      prerequisites: [{ ...path.prerequisites[0], required: false }],
    };
    const result = evaluateRecoverability(context([optionalPath], []));
    expect(result.status).toBe('SATISFIED');
  });

  it('returns VIOLATED when even minimum recovery duration exceeds the limit', () => {
    const result = evaluateRecoverability(context([{
      ...path,
      durationEstimate: { minimumMinutes: 50, expectedMinutes: 55, maximumMinutes: 60 },
    }]));
    expect(result.status).toBe('VIOLATED');
  });

  it('returns UNKNOWN when the duration interval overlaps the limit', () => {
    const result = evaluateRecoverability(context([{
      ...path,
      durationEstimate: { minimumMinutes: 30, expectedMinutes: 45, maximumMinutes: 60 },
    }]));
    expect(result.status).toBe('UNKNOWN');
  });

  it('returns UNKNOWN when duration information is missing', () => {
    const result = evaluateRecoverability(context([{
      ...path,
      durationEstimate: null,
    }]));
    expect(result.status).toBe('UNKNOWN');
  });

  it('does not evaluate a path belonging to another operation', () => {
    const result = evaluateRecoverability(context([{
      ...path,
      operationId: 'op-2',
    }]));
    expect(result.status).toBe('UNKNOWN');
  });

  it('preserves assessment metadata and evidence references', () => {
    const result = evaluateRecoverability(context());
    expect(result).toMatchObject({
      id: 'assessment-1',
      operationId: 'op-1',
      dimension: 'RECOVERABILITY',
      operationStateVersion: 1,
      reasoningVersion: '1.0.0',
    });
    expect(result.findings.some(f => f.evidenceObservationIds.includes('obs-1'))).toBe(true);
  });
});