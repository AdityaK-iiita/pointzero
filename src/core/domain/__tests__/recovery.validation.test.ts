
import { describe, it, expect } from 'vitest';

import { AssessmentStatus } from '../assessment';
import { RecoveryPath, RecoveryPrerequisiteCheck } from '../recovery';

import {
  validateRecoveryPath,
  validateRecoveryPrerequisiteCheck,
  validateRecoveryPrerequisiteChecks,
} from '../recovery.validation';

const recovery: RecoveryPath = {
  id: 'recovery-1',
  operationId: 'op-1',
  name: 'Restore database backup',
  trigger: {
    id: 'trigger-1',
    type: 'TASK_FAILURE',
    description: 'Migration failed',
    sourceTaskIds: [],
  },
  prerequisites: [
    {
      id: 'backup-available',
      description: 'Verified backup exists',
      required: true,
    },
  ],
  recoveryTaskIds: ['restore-1', 'verify-1'],
  outcome: {
    description: 'Database restored',
    acceptableStateCriteria: ['Database integrity verified'],
  },
  maximumDurationMinutes: 45,
  durationEstimate: {
    minimumMinutes: 20,
    expectedMinutes: 30,
    maximumMinutes: 40,
  },
};

const check: RecoveryPrerequisiteCheck = {
  id: 'check-1',
  recoveryPathId: 'recovery-1',
  prerequisiteId: 'backup-available',
  status: 'SATISFIED',
  explanation: 'Backup integrity was verified.',
    requiredClaimAssessmentIds: [],
  evidenceObservationIds: ['observation-1'],
};

describe('validateRecoveryPath', () => {
  it('accepts a valid recovery path', () => {
    expect(validateRecoveryPath(recovery)).toHaveLength(0);
  });

  it('rejects a missing recovery name', () => {
    expect(validateRecoveryPath({ ...recovery, name: '' }).some(issue => issue.code === 'MISSING_RECOVERY_NAME')).toBe(true);
  });

  it('rejects duplicate prerequisite IDs', () => {
    const invalid = { ...recovery, prerequisites: [...recovery.prerequisites, recovery.prerequisites[0]] };
    expect(validateRecoveryPath(invalid).some(issue => issue.code === 'DUPLICATE_RECOVERY_PREREQUISITE')).toBe(true);
  });

  it('rejects duplicate recovery task IDs', () => {
    const invalid = { ...recovery, recoveryTaskIds: ['restore-1', 'restore-1'] };
    expect(validateRecoveryPath(invalid).some(issue => issue.code === 'DUPLICATE_RECOVERY_TASK')).toBe(true);
  });

  it('rejects a negative maximum duration', () => {
    expect(validateRecoveryPath({ ...recovery, maximumDurationMinutes: -5 }).some(issue => issue.code === 'INVALID_RECOVERY_DURATION')).toBe(true);
  });

  it('rejects an empty prerequisite ID', () => {
    const invalid = { ...recovery, prerequisites: [{ ...recovery.prerequisites[0], id: ' ' }] };
    expect(validateRecoveryPath(invalid).some(issue => issue.code === 'MISSING_RECOVERY_PREREQUISITE_ID')).toBe(true);
  });

  it('rejects an empty prerequisite description', () => {
    const invalid = { ...recovery, prerequisites: [{ ...recovery.prerequisites[0], description: ' ' }] };
    expect(validateRecoveryPath(invalid).some(issue => issue.code === 'MISSING_RECOVERY_PREREQUISITE_DESCRIPTION')).toBe(true);
  });

  it('rejects an empty trigger source task ID', () => {
    const invalid = { ...recovery, trigger: { ...recovery.trigger, sourceTaskIds: [' '] } };
    expect(validateRecoveryPath(invalid).some(issue => issue.code === 'MISSING_TRIGGER_SOURCE_TASK_ID')).toBe(true);
  });

  it('rejects duplicate trigger source task IDs', () => {
    const invalid = { ...recovery, trigger: { ...recovery.trigger, sourceTaskIds: ['task-1', 'task-1'] } };
    expect(validateRecoveryPath(invalid).some(issue => issue.code === 'DUPLICATE_TRIGGER_SOURCE_TASK')).toBe(true);
  });

  it('rejects an empty recovery task ID', () => {
    const invalid = { ...recovery, recoveryTaskIds: ['restore-1', ' '] };
    expect(validateRecoveryPath(invalid).some(issue => issue.code === 'MISSING_RECOVERY_TASK_ID')).toBe(true);
  });

  it('rejects an invalid duration range', () => {
    const invalid = {
      ...recovery,
      durationEstimate: {
        minimumMinutes: 40,
        expectedMinutes: 30,
        maximumMinutes: 50,
      },
    };
    expect(validateRecoveryPath(invalid).some(issue => issue.code === 'INVALID_DURATION_RANGE')).toBe(true);
  });

  it('accepts a missing duration estimate as unknown input', () => {
    expect(validateRecoveryPath({ ...recovery, durationEstimate: null })).toHaveLength(0);
  });
});

describe('validateRecoveryPrerequisiteCheck', () => {
  it('accepts a valid prerequisite check', () => {
    expect(validateRecoveryPrerequisiteCheck(check)).toHaveLength(0);
  });

  it('rejects an empty explanation', () => {
    expect(validateRecoveryPrerequisiteCheck({ ...check, explanation: ' ' }).some(issue => issue.code === 'MISSING_RECOVERY_CHECK_EXPLANATION')).toBe(true);
  });

  it('rejects an invalid status', () => {
    const invalid = { ...check, status: 'INVALID' as AssessmentStatus };
    expect(validateRecoveryPrerequisiteCheck(invalid).some(issue => issue.code === 'INVALID_RECOVERY_CHECK_STATUS')).toBe(true);
  });

  it('rejects duplicate evidence references', () => {
    const invalid = { ...check, evidenceObservationIds: ['observation-1', 'observation-1'] };
    expect(validateRecoveryPrerequisiteCheck(invalid).some(issue => issue.code === 'DUPLICATE_RECOVERY_CHECK_EVIDENCE')).toBe(true);
  });

  it('rejects empty evidence references', () => {
    const invalid = { ...check, evidenceObservationIds: [' '] };
    expect(validateRecoveryPrerequisiteCheck(invalid).some(issue => issue.code === 'MISSING_RECOVERY_CHECK_EVIDENCE_ID')).toBe(true);
  });
    it('rejects empty required claim assessment IDs', () => {
    const invalid = {
      ...check,
      requiredClaimAssessmentIds: [' '],
    };

    expect(
      validateRecoveryPrerequisiteCheck(invalid).map(issue => issue.code),
    ).toContain('EMPTY_REQUIRED_CLAIM_ASSESSMENT_ID');
  });

  it('rejects duplicate required claim assessment IDs', () => {
    const invalid = {
      ...check,
      requiredClaimAssessmentIds: ['claim-1', 'claim-1'],
    };

    expect(
      validateRecoveryPrerequisiteCheck(invalid).map(issue => issue.code),
    ).toContain('DUPLICATE_REQUIRED_CLAIM_ASSESSMENT_ID');
  });
});

describe('validateRecoveryPrerequisiteChecks', () => {
  it('accepts checks that reference existing paths and prerequisites', () => {
    expect(validateRecoveryPrerequisiteChecks([recovery], [check])).toHaveLength(0);
  });

  it('rejects checks referencing an unknown recovery path', () => {
    const invalid = { ...check, recoveryPathId: 'missing-path' };
    expect(validateRecoveryPrerequisiteChecks([recovery], [invalid]).some(issue => issue.code === 'UNKNOWN_RECOVERY_CHECK_PATH')).toBe(true);
  });

  it('rejects checks referencing an unknown prerequisite', () => {
    const invalid = { ...check, prerequisiteId: 'missing-prerequisite' };
    expect(validateRecoveryPrerequisiteChecks([recovery], [invalid]).some(issue => issue.code === 'UNKNOWN_RECOVERY_CHECK_PREREQUISITE')).toBe(true);
  });

  it('rejects duplicate check IDs', () => {
    const duplicate = { ...check };
    expect(validateRecoveryPrerequisiteChecks([recovery], [check, duplicate]).some(issue => issue.code === 'DUPLICATE_RECOVERY_CHECK_ID')).toBe(true);
  });

  it('rejects multiple checks for the same prerequisite', () => {
    const duplicate = { ...check, id: 'check-2' };
    expect(validateRecoveryPrerequisiteChecks([recovery], [check, duplicate]).some(issue => issue.code === 'DUPLICATE_RECOVERY_PREREQUISITE_CHECK')).toBe(true);
  });
});
