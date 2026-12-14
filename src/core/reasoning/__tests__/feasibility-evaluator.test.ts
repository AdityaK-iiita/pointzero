import { describe, expect, it } from 'vitest';
import { Operation } from '../../domain/operation';
import { OperationalTask } from '../../domain/task';
import { FeasibilityContext } from '../feasibility';
import { evaluateFeasibility } from '../feasibility-evaluator';

const operation: Operation = {
  id: 'op-1',
  name: 'Database migration',
  description: 'Production database migration',
  outcome: { description: 'Migration completed', successCriteria: ['Database verified'] },
  scope: { included: ['Database'], excluded: [] },
  lifecycle: 'PLANNED',
  createdAt: '2026-12-14T09:00:00.000Z',
  updatedAt: '2026-12-14T09:00:00.000Z',
  stateVersion: 1,
};

const task = (id: string, minimum: number, expected: number, maximum: number): OperationalTask => ({
  id,
  operationId: 'op-1',
  name: id,
  description: '',
  lifecycle: 'NOT_STARTED',
  dependencies: [],
  requiredResources: [],
  duration: { minimumMinutes: minimum, expectedMinutes: expected, maximumMinutes: maximum },
  reversibility: 'REVERSIBLE',
});

const context = (tasks: OperationalTask[]): FeasibilityContext => ({
  assessmentId: 'assessment-1',
  evaluatedAt: '2026-12-14T09:00:00.000Z',
  reasoningVersion: '1.0.0',
  operation,
  tasks,
  resourceCapacities: [],
  window: {
    earliestStartAt: '2026-12-14T10:00:00.000Z',
    latestFinishAt: '2026-12-14T11:00:00.000Z',
  },
});

describe('evaluateFeasibility', () => {
  it('reports missing task dependencies as violations', () => {
    const dependent = {
      ...task('task-1', 10, 20, 30),
      dependencies: [{ predecessorTaskId: 'missing-task', relationship: 'FINISH_TO_START' as const }],
    };
    const result = evaluateFeasibility(context([dependent]));
    expect(result.status).toBe('VIOLATED');
    expect(result.findings.some(finding => finding.code === 'MISSING_DEPENDENCY' && finding.status === 'VIOLATED')).toBe(true);
  });

  it('reports insufficient resource capacity as a violation', () => {
    const operationTask = {
      ...task('task-1', 10, 20, 30),
      requiredResources: [{ resourceId: 'database', requiredUnits: 4 }],
    };
    const result = evaluateFeasibility({
      ...context([operationTask]),
      resourceCapacities: [{ resourceId: 'database', availableUnits: 2 }],
    });
    expect(result.status).toBe('VIOLATED');
    expect(result.findings.some(finding => finding.code === 'RESOURCE_CAPACITY_INSUFFICIENT' && finding.status === 'VIOLATED')).toBe(true);
  });

  it('reports unknown resource capacity as unknown', () => {
    const operationTask = {
      ...task('task-1', 10, 20, 30),
      requiredResources: [{ resourceId: 'database', requiredUnits: 1 }],
    };
    const result = evaluateFeasibility(context([operationTask]));
    expect(result.status).toBe('UNKNOWN');
    expect(result.findings.some(finding => finding.code === 'RESOURCE_CAPACITY_UNKNOWN' && finding.status === 'UNKNOWN')).toBe(true);
  });

  it('does not declare an empty task plan feasible', () => {
    const result = evaluateFeasibility(context([]));
    expect(result.status).toBe('UNKNOWN');
    expect(result.findings.some(finding => finding.code === 'EMPTY_TASK_PLAN' && finding.status === 'UNKNOWN')).toBe(true);
  });

  it('reports an execution window violation when even minimum duration exceeds it', () => {
    const result = evaluateFeasibility(context([task('task-1', 70, 80, 90)]));
    expect(result.status).toBe('VIOLATED');
    expect(result.findings.some(finding => finding.code === 'EXECUTION_WINDOW_VIOLATED' && finding.status === 'VIOLATED')).toBe(true);
  });

  it('satisfies feasibility when all evaluated conditions are met', () => {
    const operationTask = {
      ...task('task-1', 10, 20, 30),
      requiredResources: [{ resourceId: 'database', requiredUnits: 1 }],
    };
    const result = evaluateFeasibility({
      ...context([operationTask]),
      resourceCapacities: [{ resourceId: 'database', availableUnits: 2 }],
    });
    expect(result.status).toBe('SATISFIED');
    expect(result.findings.every(finding => finding.status === 'SATISFIED')).toBe(true);
  });

  it('keeps execution-window status unknown when dependencies are invalid', () => {
    const dependent = {
      ...task('task-1', 10, 20, 30),
      dependencies: [{ predecessorTaskId: 'missing-task', relationship: 'FINISH_TO_START' as const }],
    };
    const result = evaluateFeasibility(context([dependent]));
    const windowFinding = result.findings.find(finding => finding.code === 'EXECUTION_WINDOW_UNKNOWN');
    expect(windowFinding).toBeDefined();
    expect(windowFinding?.status).toBe('UNKNOWN');
  });

  it('creates an assessment with the supplied operation and version metadata', () => {
    const result = evaluateFeasibility(context([task('task-1', 10, 20, 30)]));
    expect(result.id).toBe('assessment-1');
    expect(result.operationId).toBe('op-1');
    expect(result.dimension).toBe('FEASIBILITY');
    expect(result.operationStateVersion).toBe(1);
    expect(result.reasoningVersion).toBe('1.0.0');
  });
});
