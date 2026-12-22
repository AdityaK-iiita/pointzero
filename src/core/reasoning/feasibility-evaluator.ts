import { DimensionAssessment, AssessmentFinding } from '../domain/assessment';
import { FeasibilityContext, analyzeDependencies, analyzeResourceCapacity, evaluateExecutionWindow } from './feasibility';
import { aggregateAssessmentStatus } from './assessment-aggregation';

export function evaluateFeasibility(context: FeasibilityContext): DimensionAssessment {
  const findings: AssessmentFinding[] = [];
  const reference = {
    entityType: 'OPERATION' as const,
    entityId: context.operation.id,
  };

  const dependencies = analyzeDependencies(context.tasks);

  if (dependencies.missingTaskIds.length > 0) {
    findings.push({
      code: 'MISSING_DEPENDENCY',
      status: 'VIOLATED',
      message: 'Missing predecessor tasks: ' + dependencies.missingTaskIds.join(', '),
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  if (dependencies.selfDependentTaskIds.length > 0) {
    findings.push({
      code: 'SELF_DEPENDENCY',
      status: 'VIOLATED',
      message: 'Tasks depend on themselves: ' + dependencies.selfDependentTaskIds.join(', '),
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  if (dependencies.hasCycle) {
    findings.push({
      code: 'DEPENDENCY_CYCLE',
      status: 'VIOLATED',
      message: 'The task dependency graph contains a cycle.',
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  if (
    dependencies.missingTaskIds.length === 0 &&
    dependencies.selfDependentTaskIds.length === 0 &&
    !dependencies.hasCycle
  ) {
    findings.push({
      code: 'DEPENDENCIES_VALID',
      status: 'SATISFIED',
      message: 'No missing dependencies, self-dependencies, or dependency cycles were detected.',
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  const resourceIssues = analyzeResourceCapacity(context.tasks, context.resourceCapacities);

  for (const issue of resourceIssues) {
    findings.push({
      code: issue.status === 'VIOLATED'
        ? 'RESOURCE_CAPACITY_INSUFFICIENT'
        : 'RESOURCE_CAPACITY_UNKNOWN',
      status: issue.status,
      message: issue.availableUnits === null
        ? 'Capacity for resource ' + issue.resourceId + ' is unknown.'
        : 'Resource ' + issue.resourceId + ' has ' + issue.availableUnits + ' available units; demand is ' + issue.requiredUnits + ' units, but concurrent task requirements cannot yet be established.',
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  if (resourceIssues.length === 0) {
    findings.push({
      code: 'RESOURCE_CAPACITY_COMPATIBLE',
      status: 'SATISFIED',
      message: 'No resource-capacity conflicts or unknown capacities were detected.',
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  if (context.tasks.length === 0) {
    findings.push({
      code: 'EMPTY_TASK_PLAN',
      status: 'UNKNOWN',
      message: 'No operational tasks are defined, so feasibility cannot be established.',
      reference,
    claimAssessmentIds: [],
      evidenceObservationIds: [],
    });
  }

  const windowAnalysis = evaluateExecutionWindow(context.tasks, context.window);
  const dependencyGraphValid = dependencies.missingTaskIds.length === 0 && dependencies.selfDependentTaskIds.length === 0 && !dependencies.hasCycle;
  const windowStatus = dependencyGraphValid ? windowAnalysis.status : 'UNKNOWN';

  const windowMessage = !dependencyGraphValid
    ? 'The execution window cannot be evaluated conclusively because the dependency graph is invalid.'
    : windowStatus === 'SATISFIED'
      ? 'The maximum sequential duration estimate fits within the execution window.'
      : windowStatus === 'VIOLATED'
        ? 'Even the minimum sequential duration estimate exceeds the execution window.'
        : 'The execution window cannot be conclusively evaluated with the available duration and window information.';

  findings.push({
    code: 'EXECUTION_WINDOW_' + windowStatus,
    status: windowStatus,
    message: windowMessage,
    reference,
    claimAssessmentIds: [],
    evidenceObservationIds: [],
  });

  return {
    id: context.assessmentId,
    operationId: context.operation.id,
    dimension: 'FEASIBILITY',
    status: aggregateAssessmentStatus(findings.map(finding => finding.status)),
    findings,
    explanation: 'Evaluated task dependency integrity, resource capacity, and execution-window compatibility. Duration analysis uses sequential interval estimates; concurrent scheduling and resource allocation are not yet modelled.',
    evaluatedAt: context.evaluatedAt,
    operationStateVersion: context.operation.stateVersion,
    reasoningVersion: context.reasoningVersion,
  };
}
