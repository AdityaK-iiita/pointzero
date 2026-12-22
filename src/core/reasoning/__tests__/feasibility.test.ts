import { describe, expect, it } from 'vitest';
import { OperationalTask } from '../../domain/task';
import { calculateSequentialDuration, analyzeDependencies, analyzeResourceCapacity, evaluateExecutionWindow } from '../feasibility';

const task = (id: string, minimum: number, expected: number, maximum: number): OperationalTask => ({
  id, operationId: 'op-1', name: id, description: '', lifecycle: 'NOT_STARTED',
  dependencies: [], requiredResources: [],
  duration: { minimumMinutes: minimum, expectedMinutes: expected, maximumMinutes: maximum },
  reversibility: 'REVERSIBLE',
});

describe('calculateSequentialDuration', () => {
  it('sums duration intervals across sequential tasks', () => {
    expect(calculateSequentialDuration([task('task-1', 10, 15, 20), task('task-2', 5, 10, 15)])).toEqual({ minimumMinutes: 15, expectedMinutes: 25, maximumMinutes: 35 });
  });
  it('returns null when any task has an unknown duration', () => {
    expect(calculateSequentialDuration([task('task-1', 10, 15, 20), { ...task('task-2', 0, 0, 0), duration: null }])).toBeNull();
  });
  it('excludes completed tasks from remaining duration', () => {
    const completed = { ...task('task-1', 10, 15, 20), lifecycle: 'COMPLETED' as const };
    const pending = task('task-2', 5, 10, 15);
    expect(calculateSequentialDuration([completed, pending])).toEqual({ minimumMinutes: 5, expectedMinutes: 10, maximumMinutes: 15 });
  });
  it('excludes skipped tasks from remaining duration', () => {
    const skipped = { ...task('task-1', 10, 15, 20), lifecycle: 'SKIPPED' as const };
    expect(calculateSequentialDuration([skipped])).toEqual({ minimumMinutes: 0, expectedMinutes: 0, maximumMinutes: 0 });
  });
  it('does not require duration for completed tasks', () => {
    const completed = { ...task('task-1', 0, 0, 0), lifecycle: 'COMPLETED' as const, duration: null };
    expect(calculateSequentialDuration([completed])).toEqual({ minimumMinutes: 0, expectedMinutes: 0, maximumMinutes: 0 });
  });
  it('returns zero duration for an empty task list', () => {
    expect(calculateSequentialDuration([])).toEqual({ minimumMinutes: 0, expectedMinutes: 0, maximumMinutes: 0 });
  });
});


describe('analyzeDependencies', () => {
  it('accepts a valid dependency graph', () => {
    const first = task('task-1', 10, 15, 20);
    const second = { ...task('task-2', 5, 10, 15), dependencies: [{ predecessorTaskId: 'task-1', relationship: 'FINISH_TO_START' as const }] };
    expect(analyzeDependencies([first, second])).toEqual({ missingTaskIds: [], selfDependentTaskIds: [], hasCycle: false });
  });

  it('detects missing predecessor tasks', () => {
    const dependent = { ...task('task-1', 10, 15, 20), dependencies: [{ predecessorTaskId: 'missing-task', relationship: 'FINISH_TO_START' as const }] };
    expect(analyzeDependencies([dependent]).missingTaskIds).toEqual(['missing-task']);
  });

  it('detects self-dependencies', () => {
    const dependent = { ...task('task-1', 10, 15, 20), dependencies: [{ predecessorTaskId: 'task-1', relationship: 'FINISH_TO_START' as const }] };
    expect(analyzeDependencies([dependent]).selfDependentTaskIds).toEqual(['task-1']);
  });

  it('detects multi-task dependency cycles', () => {
    const first = { ...task('task-1', 10, 15, 20), dependencies: [{ predecessorTaskId: 'task-2', relationship: 'FINISH_TO_START' as const }] };
    const second = { ...task('task-2', 5, 10, 15), dependencies: [{ predecessorTaskId: 'task-1', relationship: 'FINISH_TO_START' as const }] };
    expect(analyzeDependencies([first, second]).hasCycle).toBe(true);
  });
});


describe('analyzeResourceCapacity', () => {
  it('reports a violation when one task exceeds capacity', () => {
    const operationTask = { ...task('task-1', 10, 15, 20), requiredResources: [{ resourceId: 'database', requiredUnits: 4 }] };
    expect(analyzeResourceCapacity([operationTask], [{ resourceId: 'database', availableUnits: 2 }])).toEqual([{ resourceId: 'database', requiredUnits: 4, availableUnits: 2, status: 'VIOLATED' }]);
  });

  it('reports unknown when capacity is missing', () => {
    const operationTask = { ...task('task-1', 10, 15, 20), requiredResources: [{ resourceId: 'database', requiredUnits: 1 }] };
    expect(analyzeResourceCapacity([operationTask], [])).toEqual([{ resourceId: 'database', requiredUnits: 1, availableUnits: null, status: 'UNKNOWN' }]);
  });

  it('does not add requirements from separate tasks as if they were concurrent', () => {
    const first = { ...task('task-1', 10, 15, 20), requiredResources: [{ resourceId: 'database', requiredUnits: 1 }] };
    const second = { ...task('task-2', 10, 15, 20), requiredResources: [{ resourceId: 'database', requiredUnits: 1 }] };
    expect(analyzeResourceCapacity([first, second], [{ resourceId: 'database', availableUnits: 1 }])[0].status).toBe('UNKNOWN');
  });

  it('returns no issues when capacity is sufficient for a single task', () => {
    const operationTask = { ...task('task-1', 10, 15, 20), requiredResources: [{ resourceId: 'database', requiredUnits: 1 }] };
    expect(analyzeResourceCapacity([operationTask], [{ resourceId: 'database', availableUnits: 2 }])).toEqual([]);
  });

  it('allows shared resources across strictly sequential FINISH_TO_START tasks', () => {
    const first = { ...task('task-1', 10, 15, 20), requiredResources: [{ resourceId: 'firmware-eng', requiredUnits: 1 }] };
    const second = {
      ...task('task-2', 10, 15, 20),
      dependencies: [{ predecessorTaskId: 'task-1', relationship: 'FINISH_TO_START' as const }],
      requiredResources: [{ resourceId: 'firmware-eng', requiredUnits: 1 }],
    };
    const third = {
      ...task('task-3', 10, 15, 20),
      dependencies: [{ predecessorTaskId: 'task-2', relationship: 'FINISH_TO_START' as const }],
      requiredResources: [{ resourceId: 'firmware-eng', requiredUnits: 1 }],
    };
    expect(analyzeResourceCapacity([first, second, third], [{ resourceId: 'firmware-eng', availableUnits: 1 }])).toEqual([]);
  });
});


describe('evaluateExecutionWindow', () => {
  const window = { earliestStartAt: '2026-12-14T10:00:00.000Z', latestFinishAt: '2026-12-14T11:00:00.000Z' };

  it('satisfies a window when maximum duration fits', () => {
    expect(evaluateExecutionWindow([task('task-1', 10, 20, 30)], window).status).toBe('SATISFIED');
  });

  it('violates a window when minimum duration exceeds it', () => {
    expect(evaluateExecutionWindow([task('task-1', 70, 80, 90)], window).status).toBe('VIOLATED');
  });

  it('returns unknown when the duration interval overlaps the window boundary', () => {
    expect(evaluateExecutionWindow([task('task-1', 50, 60, 70)], window).status).toBe('UNKNOWN');
  });

  it('returns unknown when the window is missing', () => {
    expect(evaluateExecutionWindow([task('task-1', 10, 20, 30)], null).status).toBe('UNKNOWN');
  });

  it('returns unknown when duration is missing', () => {
    const unknown = { ...task('task-1', 0, 0, 0), duration: null };
    expect(evaluateExecutionWindow([unknown], window).status).toBe('UNKNOWN');
  });

  it('returns unknown for an invalid window', () => {
    expect(evaluateExecutionWindow([task('task-1', 10, 20, 30)], { earliestStartAt: 'invalid', latestFinishAt: 'invalid' }).status).toBe('UNKNOWN');
  });
});
