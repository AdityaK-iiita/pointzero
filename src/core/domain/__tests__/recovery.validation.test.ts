import { describe, it, expect } from 'vitest';
import { RecoveryPath } from '../recovery';
import { validateRecoveryPath } from '../recovery.validation';

const recovery: RecoveryPath = {
  id: 'recovery-1',
  operationId: 'op-1',
  name: 'Restore database backup',
  trigger: { id: 'trigger-1', type: 'TASK_FAILURE', description: 'Migration failed', sourceTaskIds: [] },
  prerequisites: [{ id: 'backup-available', description: 'Verified backup exists', required: true }],
  recoveryTaskIds: ['restore-1', 'verify-1'],
  outcome: { description: 'Database restored', acceptableStateCriteria: ['Database integrity verified'] },
  maximumDurationMinutes: 45,
  authorized: false,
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

});
