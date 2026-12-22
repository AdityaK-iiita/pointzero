import { describe, expect, it } from 'vitest';
import { coreBundleToOperationRecord } from '../operationAdapter';
import type { CoreOperationResponse } from '../../types';

function makeBaseBundle(): CoreOperationResponse {
  const opId = 'op-fw-v42';
  return {
    operation: {
      id: opId,
      name: 'Industrial Controller Firmware v4.2 Rollout',
      description: 'Three-stage rollout',
      outcome: {
        description: 'All controllers on v4.2',
        successCriteria: ['Stage 1 validated', 'Stage 2 validated'],
      },
      scope: {
        included: ['Controller Group 1', 'Controller Group 2'],
        excluded: ['Legacy Line D'],
      },
      lifecycle: 'READY',
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
      stateVersion: 1,
    },
    aggregate: {
      operation: {
        id: opId,
        name: 'Industrial Controller Firmware v4.2 Rollout',
        description: 'Three-stage rollout',
        outcome: { description: 'All controllers on v4.2', successCriteria: ['Stage 1 validated'] },
        scope: { included: ['Group 1'], excluded: [] },
        lifecycle: 'READY',
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
        stateVersion: 1,
      },
      aggregateVersion: 1,
      tasks: [
        {
          id: 'stage-1',
          operationId: opId,
          name: 'Deploy Group 1',
          description: 'Group 1 flash',
          lifecycle: 'COMPLETED',
          dependencies: [],
          requiredResources: [{ resourceId: 'firmware-eng', requiredUnits: 1 }],
          duration: { minimumMinutes: 15, expectedMinutes: 20, maximumMinutes: 30 },
          reversibility: 'REVERSIBLE',
        },
        {
          id: 'stage-2',
          operationId: opId,
          name: 'Expand Group 2',
          description: 'Group 2 flash',
          lifecycle: 'IN_PROGRESS',
          dependencies: [{ predecessorTaskId: 'stage-1', relationship: 'FINISH_TO_START' }],
          requiredResources: [{ resourceId: 'controls-hw', requiredUnits: 1 }],
          duration: { minimumMinutes: 20, expectedMinutes: 30, maximumMinutes: 45 },
          reversibility: 'COMPENSATABLE',
        },
        {
          id: 'stage-3',
          operationId: opId,
          name: 'Complete Group 3',
          description: 'Group 3 flash',
          lifecycle: 'NOT_STARTED',
          dependencies: [{ predecessorTaskId: 'stage-2', relationship: 'FINISH_TO_START' }],
          requiredResources: [{ resourceId: 'firmware-eng', requiredUnits: 1 }],
          duration: { minimumMinutes: 20, expectedMinutes: 30, maximumMinutes: 45 },
          reversibility: 'COMPENSATABLE',
        },
      ],
      recoveryPaths: [],
      prerequisiteChecks: [],
      transitionEvents: [],
    },
    transitionEvents: [],
    meta: {
      operationId: opId,
      installationAri: 'ari:cloud:jira::site/demo',
      createdBy: 'ops-lead-1',
      lastConfiguredBy: 'ops-lead-1',
      jiraProjectKey: 'FW',
      linkedJiraKeys: ['FW-101'],
      window: {
        earliestStartAt: '2026-01-01T00:00:00Z',
        latestFinishAt: '2026-01-01T03:00:00Z',
      },
      resourceCapacities: [{ resourceId: 'firmware-eng', availableUnits: 1 }],
      updatedAtMs: 1000,
    },
    safetyConfig: {
      operationId: opId,
      safetyVersion: 1,
      requirements: [
        {
          id: 'req-hw',
          operationId: opId,
          name: 'HW Matrix',
          description: 'Target hardware validated',
          category: 'PREFLIGHT',
        },
      ],
      checks: [
        {
          id: 'chk-hw',
          requirementId: 'req-hw',
          status: 'SATISFIED',
          explanation: 'Checks claim',
          evidenceObservationIds: [],
          requiredClaimAssessmentIds: ['claim-hw'],
        },
      ],
      claims: [
        {
          id: 'claim-hw',
          operationId: opId,
          statement: 'All target controllers validated on v4.2',
          reference: { entityType: 'OPERATION', entityId: opId },
          subject: 'controller-hw-compat',
          expectedValue: { type: 'BOOLEAN', value: true },
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
      updatedBy: 'ops-lead-1',
      updatedAtMs: 1000,
    },
    observations: [
      {
        id: 'obs-1',
        operationId: opId,
        source: { id: 'src-1', type: 'CI_CD', name: 'HIL Bench', description: 'Lab' },
        observation: {
          id: 'obs-1',
          sourceId: 'src-1',
          operationId: opId,
          reference: { entityType: 'OPERATION', entityId: opId },
          subject: 'controller-hw-compat',
          value: { type: 'BOOLEAN', value: true },
          observedAt: '2026-01-01T00:00:00Z',
          recordedAt: '2026-01-01T00:00:00Z',
          supersedesObservationId: null,
        },
        recordedBy: 'ops-lead-1',
        recordedAtMs: 1000,
      },
    ],
    latestAssessment: {
      id: 'assess-1',
      operationId: opId,
      status: 'SATISFIED',
      dimensions: [
        {
          id: 'dim-f',
          operationId: opId,
          dimension: 'FEASIBILITY',
          status: 'SATISFIED',
          findings: [],
          explanation: 'Fits 180m window',
          evaluatedAt: '2026-01-01T00:05:00Z',
          operationStateVersion: 1,
          reasoningVersion: '1.0.0',
        },
        {
          id: 'dim-s',
          operationId: opId,
          dimension: 'SAFETY',
          status: 'SATISFIED',
          findings: [],
          explanation: 'HW compatibility verified',
          evaluatedAt: '2026-01-01T00:05:00Z',
          operationStateVersion: 1,
          reasoningVersion: '1.0.0',
        },
        {
          id: 'dim-r',
          operationId: opId,
          dimension: 'RECOVERABILITY',
          status: 'SATISFIED',
          findings: [],
          explanation: 'Rollback viable',
          evaluatedAt: '2026-01-01T00:05:00Z',
          operationStateVersion: 1,
          reasoningVersion: '1.0.0',
        },
      ],
      evaluatedAt: '2026-01-01T00:05:00Z',
      operationStateVersion: 1,
      reasoningVersion: '1.0.0',
    },
    latestDecision: {
      id: 'dec-1',
      operationId: opId,
      assessmentId: 'assess-1',
      outcome: 'PERMIT',
      explanation: 'All dimensions satisfied.',
      decidedAt: '2026-01-01T00:05:00Z',
      operationStateVersion: 1,
      reasoningVersion: '1.0.0',
    },
    latestAuthorization: {
      id: 'auth-1',
      operationId: opId,
      decisionId: 'dec-1',
      actorId: 'approver-2',
      outcome: 'AUTHORIZED',
      explanation: 'Independent sign-off',
      authorizedAt: '2026-01-01T00:06:00Z',
      operationStateVersion: 1,
    },
    authorizationStatus: 'ACTIVE',
    revocations: [],
    assessmentIsCurrent: true,
  };
}

describe('coreBundleToOperationRecord', () => {
  it('maps topological stages, active authorization, and window caps cleanly', () => {
    const rec = coreBundleToOperationRecord(makeBaseBundle());

    expect(rec.stages.map((s) => s.name)).toEqual(['Stage 1', 'Stage 2', 'Stage 3']);
    expect(rec.windowCapMinutes).toBe(180);
    expect(rec.jiraProjectKey).toBe('FW');
    expect(rec.linkedJiraKeys).toEqual(['FW-101']);
    expect(rec.authorization.status).toBe('AUTHORIZED_ACTIVE');
    expect(rec.health.overall).toBe('NOMINAL');
    expect(rec.interventions).toHaveLength(0);
  });

  it('surfaces Stage 2 UNKNOWN observations, DEFER decision, and REVOKED authorization without fabricating incompatibility', () => {
    const bundle = makeBaseBundle();
    bundle.observations = [
      ...(bundle.observations ?? []),
      {
        id: 'obs-stage2',
        operationId: bundle.operation.id,
        source: {
          id: 'src-field',
          type: 'HUMAN',
          name: 'Field Engineer',
          description: 'Group 2 line inspection',
        },
        observation: {
          id: 'obs-stage2',
          sourceId: 'src-field',
          operationId: bundle.operation.id,
          reference: { entityType: 'TASK', entityId: 'stage-2' },
          subject: 'controller-hw-compat',
          value: {
            type: 'UNKNOWN',
            reason: 'Hardware rev C in Controller Group 2 lacks validated compatibility evidence',
          },
          observedAt: '2026-01-01T00:30:00Z',
          recordedAt: '2026-01-01T00:30:00Z',
          supersedesObservationId: 'obs-1',
        },
        recordedBy: 'field-eng-1',
        recordedAtMs: 2000,
      },
    ];
    bundle.latestAssessment!.status = 'UNKNOWN';
    bundle.latestAssessment!.dimensions[1].status = 'UNKNOWN';
    bundle.latestAssessment!.dimensions[1].findings = [
      {
        code: 'SAFETY_CLAIM_UNKNOWN',
        status: 'UNKNOWN',
        message: 'HW Matrix: Rev-C compatibility missing.',
        reference: { entityType: 'TASK', entityId: 'stage-2' },
        claimAssessmentIds: ['claim-hw'],
        evidenceObservationIds: ['obs-stage2'],
      },
    ];
    bundle.latestDecision = {
      id: 'dec-2',
      operationId: bundle.operation.id,
      assessmentId: 'assess-1',
      outcome: 'DEFER',
      explanation: 'Safety cannot be established because evidence is UNKNOWN.',
      decidedAt: '2026-01-01T00:30:05Z',
      operationStateVersion: 1,
      reasoningVersion: '1.0.0',
    };
    bundle.authorizationStatus = 'REVOKED';
    bundle.revocations = [
      {
        id: 'rev-1',
        authorizationId: 'auth-1',
        operationId: bundle.operation.id,
        actorId: 'field-eng-1',
        reason: 'Stage 2 hardware revision lacks validation evidence',
        revokedAt: '2026-01-01T00:30:05Z',
        operationStateVersion: 1,
      },
    ];

    const rec = coreBundleToOperationRecord(bundle);
    const safetyPanel = rec.assessmentMeta.dimensions.find((d) => d.dimension === 'SAFETY');
    const unvalidatedInt = rec.interventions.find((i) => i.category === 'UNVALIDATED_EVIDENCE');

    expect(rec.authorization.status).toBe('REVOKED');
    expect(rec.authorization.invalidationReason).toBe(
      'Stage 2 hardware revision lacks validation evidence'
    );
    expect(safetyPanel?.status).toBe('UNKNOWN');
    expect(safetyPanel?.uncertainties[0].whatIsUnknown).toContain('Hardware rev C');
    expect(rec.conditions[0].status).toBe('UNKNOWN');
    expect(unvalidatedInt).toBeDefined();
    expect(unvalidatedInt?.affectedEntities.tasks).toContain('stage-2');
    expect(unvalidatedInt?.affectedEntities.tasks).toContain('stage-3');
    expect(unvalidatedInt?.affectedEntities.tasks).not.toContain('stage-1');
    expect(unvalidatedInt?.affectedEntities.stages).toContain('Stage 2');
    expect(unvalidatedInt?.affectedEntities.stages).toContain('Stage 3');
    expect(unvalidatedInt?.affectedEntities.stages).not.toContain('Stage 1');
    expect(rec.interventions.some((i) => i.category === 'APPROVAL_INVALIDATED')).toBe(true);
    expect(rec.evidence.some((e) => e.provenance === 'HUMAN_REPORTED')).toBe(true);
  });

  it('maps STALE authorization status to INVALIDATED_BY_CHANGE', () => {
    const bundle = makeBaseBundle();
    bundle.authorizationStatus = 'STALE';
    const rec = coreBundleToOperationRecord(bundle);

    expect(rec.authorization.status).toBe('INVALIDATED_BY_CHANGE');
    expect(rec.health.authorization).toBe('CRITICAL');
  });
});
