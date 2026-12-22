import { RecoveryPrerequisiteCheck } from '../recovery';
import { describe, it, expect } from 'vitest';
import { Operation } from '../operation';
import { OperationalTask } from '../task';
import { validateOperation, hasDependencyCycle } from '../operation.validation';

const operation: Operation = {
  id: 'op-1',
  name: 'Database Migration',
  description: 'Test migration operation',
  outcome: { description: 'Migration succeeds', successCriteria: ['Database is available'] },
  scope: { included: ['Primary database'], excluded: [] },
  lifecycle: 'DRAFT',
  createdAt: '2026-12-14T00:00:00.000Z',
  updatedAt: '2026-12-14T00:00:00.000Z',
  stateVersion: 1,
};

const task: OperationalTask = {
  id: 'task-1',
  operationId: 'op-1',
  name: 'Create backup',
  description: 'Create a verified backup',
  lifecycle: 'NOT_STARTED',
  dependencies: [],
  requiredResources: [],
  duration: { minimumMinutes: 10, expectedMinutes: 15, maximumMinutes: 20 },
  reversibility: 'REVERSIBLE',
};

describe('validateOperation', () => {
  it('accepts a valid operation', () => {
    expect(validateOperation(operation, [task])).toHaveLength(0);
  });

  it('rejects a missing dependency', () => {
    const invalid = { ...task, dependencies: [{ predecessorTaskId: 'missing', relationship: 'FINISH_TO_START' as const }] };
    expect(validateOperation(operation, [invalid]).some(issue => issue.code === 'MISSING_DEPENDENCY')).toBe(true);
  });

  it('rejects a task belonging to another operation', () => {
    expect(validateOperation(operation, [{ ...task, operationId: 'other' }]).some(issue => issue.code === 'TASK_OPERATION_MISMATCH')).toBe(true);
  });

  it('rejects duplicate task IDs', () => {
    expect(validateOperation(operation, [task, task]).some(issue => issue.code === 'DUPLICATE_TASK_ID')).toBe(true);
  });

  it('rejects an invalid duration range', () => {
    const invalid = { ...task, duration: { minimumMinutes: 30, expectedMinutes: 20, maximumMinutes: 10 } };
    expect(validateOperation(operation, [invalid]).some(issue => issue.code === 'INVALID_DURATION_RANGE')).toBe(true);
  });
});


describe("hasDependencyCycle", () => {
  it("detects a circular dependency", async () => {
    const { hasDependencyCycle } = await import("../operation.validation");
    const a = { ...task, id: "A", dependencies: [{ predecessorTaskId: "C", relationship: "FINISH_TO_START" as const }] };
    const b = { ...task, id: "B", dependencies: [{ predecessorTaskId: "A", relationship: "FINISH_TO_START" as const }] };
    const c = { ...task, id: "C", dependencies: [{ predecessorTaskId: "B", relationship: "FINISH_TO_START" as const }] };
    expect(hasDependencyCycle([a, b, c])).toBe(true);
  });

  it("accepts an acyclic dependency graph", async () => {
    const { hasDependencyCycle } = await import("../operation.validation");
    const a = { ...task, id: "A", dependencies: [] };
    const b = { ...task, id: "B", dependencies: [{ predecessorTaskId: "A", relationship: "FINISH_TO_START" as const }] };
    const c = { ...task, id: "C", dependencies: [{ predecessorTaskId: "B", relationship: "FINISH_TO_START" as const }] };
    expect(hasDependencyCycle([a, b, c])).toBe(false);
  });
});


describe("operation dependency validation", () => {
  it("rejects an operation containing a dependency cycle", () => {
    const a = { ...task, id: "A", dependencies: [{ predecessorTaskId: "B", relationship: "FINISH_TO_START" as const }] };
    const b = { ...task, id: "B", dependencies: [{ predecessorTaskId: "A", relationship: "FINISH_TO_START" as const }] };
    expect(validateOperation(operation, [a, b]).some(issue => issue.code === "DEPENDENCY_CYCLE")).toBe(true);
  });
});


describe("dependency graph invariants", () => {
  it("rejects duplicate dependency edges", () => {
    const invalid = { ...task, dependencies: [
      { predecessorTaskId: "parent", relationship: "FINISH_TO_START" as const },
      { predecessorTaskId: "parent", relationship: "FINISH_TO_START" as const },
    ] };
    const parent = { ...task, id: "parent" };
    expect(validateOperation(operation, [parent, invalid]).some(issue => issue.code === "DUPLICATE_DEPENDENCY")).toBe(true);
  });
});


describe("operation recovery validation", () => {
  const validRecovery = {
    id: "recovery-1",
    operationId: "op-1",
    name: "Restore database",
    trigger: { id: "trigger-1", type: "TASK_FAILURE" as const, description: "Migration failed", sourceTaskIds: ["task-1"] },
    prerequisites: [],
    recoveryTaskIds: ["task-1"],
    outcome: { description: "Database restored", acceptableStateCriteria: ["Integrity verified"] },
    maximumDurationMinutes: 45,
    durationEstimate: { minimumMinutes: 20, expectedMinutes: 30, maximumMinutes: 40 }
  };

  it("accepts a valid recovery path", () => {
    expect(validateOperation(operation, [task], [validRecovery])).toHaveLength(0);
  });

  it("rejects a recovery path referencing a missing task", () => {
    const invalid = { ...validRecovery, recoveryTaskIds: ["missing"] };
    expect(validateOperation(operation, [task], [invalid]).some(issue => issue.code === "MISSING_RECOVERY_TASK")).toBe(true);
  });

  it("rejects a recovery path belonging to another operation", () => {
    const invalid = { ...validRecovery, operationId: "other" };
    expect(validateOperation(operation, [task], [invalid]).some(issue => issue.code === "RECOVERY_OPERATION_MISMATCH")).toBe(true);
  });

  it("rejects a task-failure trigger without source tasks", () => { const invalid = { ...validRecovery, trigger: { ...validRecovery.trigger, sourceTaskIds: [] } }; expect(validateOperation(operation, [task], [invalid]).some(issue => issue.code === "MISSING_TRIGGER_SOURCE_TASK")).toBe(true); });

  it("rejects a trigger referencing a missing source task", () => { const invalid = { ...validRecovery, trigger: { ...validRecovery.trigger, sourceTaskIds: ["missing"] } }; expect(validateOperation(operation, [task], [invalid]).some(issue => issue.message.includes("Trigger source task does not exist"))).toBe(true); });

  it("rejects duplicate trigger source task IDs", () => { const invalid = { ...validRecovery, trigger: { ...validRecovery.trigger, sourceTaskIds: ["task-1", "task-1"] } }; expect(validateOperation(operation, [task], [invalid]).some(issue => issue.code === "DUPLICATE_TRIGGER_SOURCE_TASK")).toBe(true); });

  it("rejects duplicate recovery path IDs", () => {
    expect(validateOperation(operation, [task], [validRecovery, validRecovery]).some(issue => issue.code === "DUPLICATE_RECOVERY_PATH_ID")).toBe(true);
  });
    const validCheck: RecoveryPrerequisiteCheck = {
    id: "check-1",
    recoveryPathId: "recovery-1",
    prerequisiteId: "backup-available",
    status: "SATISFIED",
    explanation: "Backup integrity verified.",
    requiredClaimAssessmentIds: [],
    evidenceObservationIds: ["observation-1"],
  };

  const recoveryWithPrerequisite = {
    ...validRecovery,
    prerequisites: [
      {
        id: "backup-available",
        description: "Verified backup exists",
        required: true,
      },
    ],
  };

  it("accepts valid prerequisite checks", () => {
    expect(
      validateOperation(
        operation,
        [task],
        [recoveryWithPrerequisite],
        [validCheck],
      ),
    ).toHaveLength(0);
  });

  it("rejects prerequisite checks referencing unknown recovery paths", () => {
    const invalid = { ...validCheck, recoveryPathId: "missing-path" };

    expect(
      validateOperation(operation, [task], [recoveryWithPrerequisite], [invalid])
        .some(issue => issue.code === "UNKNOWN_RECOVERY_CHECK_PATH"),
    ).toBe(true);
  });

  it("rejects prerequisite checks referencing unknown prerequisites", () => {
    const invalid = { ...validCheck, prerequisiteId: "missing-prerequisite" };

    expect(
      validateOperation(operation, [task], [recoveryWithPrerequisite], [invalid])
        .some(issue => issue.code === "UNKNOWN_RECOVERY_CHECK_PREREQUISITE"),
    ).toBe(true);
  });

  it("rejects duplicate prerequisite checks", () => {
    const duplicate = { ...validCheck, id: "check-2" };

    expect(
      validateOperation(
        operation,
        [task],
        [recoveryWithPrerequisite],
        [validCheck, duplicate],
      ).some(issue => issue.code === "DUPLICATE_RECOVERY_PREREQUISITE_CHECK"),
    ).toBe(true);
  });
});
