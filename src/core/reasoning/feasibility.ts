import { Operation } from '../domain/operation';
import { OperationalTask } from '../domain/task';
import { DimensionAssessment, AssessmentFinding } from '../domain/assessment';
import { aggregateAssessmentStatus } from './assessment-aggregation';

export interface ResourceCapacity {
  resourceId: string;
  availableUnits: number;
}

export interface FeasibilityWindow {
  earliestStartAt: string;
  latestFinishAt: string;
}

export interface FeasibilityContext {
  assessmentId: string;
  evaluatedAt: string;
  reasoningVersion: string;
  operation: Operation;
  tasks: OperationalTask[];
  resourceCapacities: ResourceCapacity[];
  window: FeasibilityWindow | null;
}


export interface SequentialDuration {
  minimumMinutes: number;
  expectedMinutes: number;
  maximumMinutes: number;
}

export function calculateSequentialDuration(tasks: OperationalTask[]): SequentialDuration | null {
  const remainingTasks = tasks.filter(task => task.lifecycle !== 'COMPLETED' && task.lifecycle !== 'SKIPPED');
  if (remainingTasks.some(task => task.duration === null)) return null;
  return remainingTasks.reduce((total, task) => ({
    minimumMinutes: total.minimumMinutes + task.duration!.minimumMinutes,
    expectedMinutes: total.expectedMinutes + task.duration!.expectedMinutes,
    maximumMinutes: total.maximumMinutes + task.duration!.maximumMinutes,
  }), { minimumMinutes: 0, expectedMinutes: 0, maximumMinutes: 0 });
}


export interface DependencyAnalysis {
  missingTaskIds: string[];
  selfDependentTaskIds: string[];
  hasCycle: boolean;
}

export function analyzeDependencies(tasks: OperationalTask[]): DependencyAnalysis {
  const taskIds = new Set(tasks.map(task => task.id));
  const missingTaskIds = new Set<string>();
  const selfDependentTaskIds = new Set<string>();
  const indegree = new Map<string, number>();
  const successors = new Map<string, string[]>();

  for (const task of tasks) {
    indegree.set(task.id, 0);
    successors.set(task.id, []);
  }

  for (const task of tasks) {
    for (const dependency of task.dependencies) {
      const predecessorId = dependency.predecessorTaskId;
      if (!taskIds.has(predecessorId)) {
        missingTaskIds.add(predecessorId);
        continue;
      }
      if (predecessorId === task.id) {
        selfDependentTaskIds.add(task.id);
        continue;
      }
      indegree.set(task.id, (indegree.get(task.id) ?? 0) + 1);
      successors.get(predecessorId)!.push(task.id);
    }
  }

  const queue = [...indegree.entries()].filter(([, degree]) => degree === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length > 0) {
    const current = queue.shift()!;
    visited++;
    for (const successor of successors.get(current) ?? []) {
      const degree = (indegree.get(successor) ?? 0) - 1;
      indegree.set(successor, degree);
      if (degree === 0) queue.push(successor);
    }
  }

  return {
    missingTaskIds: [...missingTaskIds],
    selfDependentTaskIds: [...selfDependentTaskIds],
    hasCycle: visited !== tasks.length,
  };
}


export interface ResourceCapacityIssue {
  resourceId: string;
  requiredUnits: number;
  availableUnits: number | null;
  status: 'VIOLATED' | 'UNKNOWN';
}

export function analyzeResourceCapacity(tasks: OperationalTask[], capacities: ResourceCapacity[]): ResourceCapacityIssue[] {
  const depGraph = analyzeDependencies(tasks);
  const canVerifySequentialOrder =
    !depGraph.hasCycle &&
    depGraph.missingTaskIds.length === 0 &&
    depGraph.selfDependentTaskIds.length === 0;

  // Build transitive FINISH_TO_START ancestor sets when dependency graph is acyclic
  const ancestorsByTask = new Map<string, Set<string>>();
  if (canVerifySequentialOrder) {
    const taskById = new Map(tasks.map((t) => [t.id, t]));
    const getAncestors = (id: string): Set<string> => {
      const cached = ancestorsByTask.get(id);
      if (cached) return cached;
      const set = new Set<string>();
      const task = taskById.get(id);
      if (task) {
        for (const dep of task.dependencies) {
          if (dep.relationship === 'FINISH_TO_START') {
            set.add(dep.predecessorTaskId);
            for (const trans of getAncestors(dep.predecessorTaskId)) {
              set.add(trans);
            }
          }
        }
      }
      ancestorsByTask.set(id, set);
      return set;
    };
    for (const t of tasks) {
      getAncestors(t.id);
    }
  }

  const areStrictlySequential = (taskIds: string[]): boolean => {
    if (!canVerifySequentialOrder) return false;
    for (let i = 0; i < taskIds.length; i++) {
      for (let j = i + 1; j < taskIds.length; j++) {
        const a = taskIds[i];
        const b = taskIds[j];
        const aBeforeB = ancestorsByTask.get(b)?.has(a) ?? false;
        const bBeforeA = ancestorsByTask.get(a)?.has(b) ?? false;
        if (!aBeforeB && !bBeforeA) {
          return false;
        }
      }
    }
    return true;
  };

  const requirements = new Map<string, Array<{ taskId: string; requiredUnits: number }>>();
  for (const task of tasks) {
    for (const requirement of task.requiredResources) {
      const entries = requirements.get(requirement.resourceId) ?? [];
      entries.push({ taskId: task.id, requiredUnits: requirement.requiredUnits });
      requirements.set(requirement.resourceId, entries);
    }
  }

  const available = new Map(capacities.map(capacity => [capacity.resourceId, capacity.availableUnits]));
  const issues: ResourceCapacityIssue[] = [];
  for (const [resourceId, entries] of requirements) {
    const requiredUnits = Math.max(...entries.map((e) => e.requiredUnits));
    const availableUnits = available.get(resourceId);
    if (availableUnits === undefined) {
      issues.push({ resourceId, requiredUnits, availableUnits: null, status: 'UNKNOWN' });
    } else if (requiredUnits > availableUnits) {
      issues.push({ resourceId, requiredUnits, availableUnits, status: 'VIOLATED' });
    } else if (entries.length > 1 && !areStrictlySequential(entries.map((e) => e.taskId))) {
      issues.push({ resourceId, requiredUnits, availableUnits, status: 'UNKNOWN' });
    }
  }
  return issues;
}


export interface ExecutionWindowAnalysis {
  status: 'SATISFIED' | 'VIOLATED' | 'UNKNOWN';
  availableMinutes: number | null;
  requiredDuration: SequentialDuration | null;
}

export function evaluateExecutionWindow(tasks: OperationalTask[], window: FeasibilityWindow | null): ExecutionWindowAnalysis {
  if (!window) return { status: 'UNKNOWN', availableMinutes: null, requiredDuration: calculateSequentialDuration(tasks) };
  const start = Date.parse(window.earliestStartAt);
  const finish = Date.parse(window.latestFinishAt);
  if (!Number.isFinite(start) || !Number.isFinite(finish) || finish < start) {
    return { status: 'UNKNOWN', availableMinutes: null, requiredDuration: calculateSequentialDuration(tasks) };
  }
  const availableMinutes = (finish - start) / 60000;
  const requiredDuration = calculateSequentialDuration(tasks);
  if (!requiredDuration) return { status: 'UNKNOWN', availableMinutes, requiredDuration: null };
  if (requiredDuration.minimumMinutes > availableMinutes) return { status: 'VIOLATED', availableMinutes, requiredDuration };
  if (requiredDuration.maximumMinutes <= availableMinutes) return { status: 'SATISFIED', availableMinutes, requiredDuration };
  return { status: 'UNKNOWN', availableMinutes, requiredDuration };
}
