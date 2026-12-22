import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Operation } from '../../domain/operation';
import type { OperationAggregate } from '../../../db/operation-aggregate-repository';
import type {
  CoreAuthorizationRecord,
  CoreDecisionRecord,
  CoreObservationRecord,
  CoreOperationMeta,
  CoreSafetyConfig,
} from '../../../db/operation-assurance-repository';

const INST = 'ari:cloud:jira::site/flagship-site';

const store = vi.hoisted(() => ({
  meta: null as CoreOperationMeta | null,
  safetyConfig: null as CoreSafetyConfig | null,
  observations: [] as CoreObservationRecord[],
  decisions: [] as CoreDecisionRecord[],
  authorizations: [] as CoreAuthorizationRecord[],
}));

vi.mock('../../../db/operation-assurance-repository', () => ({
  getCoreOperationMeta: vi.fn(async () => store.meta),
  getLatestOperationSafetyConfig: vi.fn(async () => store.safetyConfig),
  listOperationObservations: vi.fn(async () => store.observations),
  listOperationDecisionRecords: vi.fn(async () => store.decisions),
  listOperationAuthorizationRecords: vi.fn(async () => store.authorizations),
  saveOperationDecisionRecord: vi.fn(async (params) => {
    const rec: CoreDecisionRecord = {
      id: `dec-rec-${store.decisions.length + 1}`,
      operationId: params.operationId,
      stateVersion: params.stateVersion,
      aggregateVersion: params.aggregateVersion,
      safetyVersion: params.safetyVersion,
      assessment: params.assessment,
      decision: params.decision,
      createdBy: params.createdBy,
      createdAtMs: Date.now(),
    };
    store.decisions = [rec, ...store.decisions];
    return rec;
  }),
  saveOperationAuthorizationRecord: vi.fn(async (params) => {
    const rec: CoreAuthorizationRecord = {
      id: `auth-rec-${store.authorizations.length + 1}`,
      operationId: params.operationId,
      decisionId: params.decisionId,
      stateVersion: params.stateVersion,
      aggregateVersion: params.aggregateVersion,
      safetyVersion: params.safetyVersion,
      actorId: params.actorId,
      authorization: params.authorization,
      revocations: [],
      createdAtMs: Date.now(),
    };
    store.authorizations = [rec, ...store.authorizations];
    return rec;
  }),
  appendAuthorizationRevocation: vi.fn(async (params) => {
    const target = store.authorizations.find(
      (a) => a.authorization.id === params.revocation.authorizationId,
    );
    if (target) {
      target.revocations = [...target.revocations, params.revocation];
    }
    return target ?? null;
  }),
  appendCoreAssuranceLedgerEvent: vi.fn(async (params) => ({
    id: `ledger-${Date.now()}`,
    operationId: params.operationId,
    installationAri: params.installationAri,
    eventType: params.eventType,
    actorId: params.actorId,
    operationStateVersion: params.stateVersion,
    payloadJson: JSON.stringify(params.payload ?? {}),
    prevHash: 'GENESIS',
    entryHash: 'test-hash',
    createdAtMs: Date.now(),
  })),
  verifyCoreOperationChain: vi.fn(async () => ({
    valid: true,
    totalEvents: 0,
    verifiedCount: 0,
    brokenAtEventId: null,
    chainHead: 'GENESIS',
    events: [],
  })),
}));

import {
  authorizeCoreOperationWithSoD,
  computeAuthorizationStatusForBundle,
  evaluateAndPersistCoreDecision,
  resolveObservationTargetAndSupersede,
  revokeActiveAuthorizationIfPresent,
} from '../core-assurance-service';

function makeFlagshipOperation(): Operation {
  return {
    id: 'op-firmware-v42',
    name: 'Firmware v4.2 Production Rollout',
    description: 'Three-stage controller rollout',
    outcome: {
      description: 'Controllers running validated v4.2',
      successCriteria: ['Group 1 verified', 'Group 2 verified'],
    },
    scope: {
      included: ['Group 1', 'Group 2'],
      excluded: ['Legacy Line D'],
    },
    lifecycle: 'READY',
    stateVersion: 1,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
  };
}

function makeFlagshipAggregate(operation: Operation): OperationAggregate {
  return {
    operation,
    aggregateVersion: 1,
    transitionEvents: [],
    tasks: [
      {
        id: 't1',
        operationId: 'op-firmware-v42',
        name: 'Stage 1: Controller Group 1',
        description: 'Deploy and validate group 1',
        lifecycle: 'READY',
        dependencies: [],
        requiredResources: [{ resourceId: 'firmware-eng', requiredUnits: 1 }],
        duration: { minimumMinutes: 10, expectedMinutes: 15, maximumMinutes: 25 },
        reversibility: 'REVERSIBLE',
      },
      {
        id: 't2',
        operationId: 'op-firmware-v42',
        name: 'Stage 2: Controller Group 2',
        description: 'Expand to group 2',
        lifecycle: 'NOT_STARTED',
        dependencies: [{ predecessorTaskId: 't1', relationship: 'FINISH_TO_START' }],
        requiredResources: [{ resourceId: 'controls-hw', requiredUnits: 1 }],
        duration: { minimumMinutes: 15, expectedMinutes: 20, maximumMinutes: 30 },
        reversibility: 'COMPENSATABLE',
      },
    ],
    recoveryPaths: [
      {
        id: 'rec-1',
        operationId: 'op-firmware-v42',
        name: 'Rollback to Firmware v4.1',
        trigger: {
          id: 'trig-1',
          type: 'STATE_DIVERGENCE',
          description: 'Abort if hardware revision compatibility diverges',
          sourceTaskIds: ['t2'],
        },
        prerequisites: [
          {
            id: 'pre-backup',
            description: 'Signed v4.1 backup image present',
            required: true,
          },
        ],
        recoveryTaskIds: ['t1'],
        outcome: {
          description: 'Controllers restored to v4.1 baseline',
          acceptableStateCriteria: ['All controllers respond on v4.1'],
        },
        durationEstimate: { minimumMinutes: 5, expectedMinutes: 10, maximumMinutes: 15 },
        maximumDurationMinutes: 20,
      },
    ],
    prerequisiteChecks: [
      {
        id: 'prereq-1',
        recoveryPathId: 'rec-1',
        prerequisiteId: 'pre-backup',
        status: 'SATISFIED',
        explanation: 'Backed by verified v4.1 checksum claim',
        evidenceObservationIds: [],
        requiredClaimAssessmentIds: ['claim-backup'],
      },
    ],
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  const nowIso = new Date().toISOString();
  store.meta = {
    operationId: 'op-firmware-v42',
    installationAri: INST,
    createdBy: 'ops-lead-1',
    lastConfiguredBy: 'controls-eng-1',
    jiraProjectKey: 'FW',
    linkedJiraKeys: ['FW-101'],
    window: {
      earliestStartAt: nowIso,
      latestFinishAt: new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString(),
    },
    resourceCapacities: [
      { resourceId: 'firmware-eng', availableUnits: 2 },
      { resourceId: 'controls-hw', availableUnits: 2 },
    ],
    updatedAtMs: Date.now(),
  };
  store.safetyConfig = {
    operationId: 'op-firmware-v42',
    safetyVersion: 1,
    requirements: [
      {
        id: 'req-compat',
        operationId: 'op-firmware-v42',
        name: 'Controller Hardware Compatibility',
        description: 'Target hardware revision must have validated compatibility evidence',
        category: 'PREFLIGHT',
      },
    ],
    checks: [
      {
        id: 'chk-compat',
        requirementId: 'req-compat',
        status: 'SATISFIED',
        explanation: 'Hardware compatibility claim check',
        evidenceObservationIds: [],
        requiredClaimAssessmentIds: ['claim-compat'],
      },
    ],
    claims: [
      {
        id: 'claim-compat',
        operationId: 'op-firmware-v42',
        statement: 'Firmware v4.2 is validated for target controller hardware revisions',
        reference: { entityType: 'OPERATION', entityId: 'op-firmware-v42' },
        subject: 'controller-hw-compat',
        expectedValue: { type: 'BOOLEAN', value: true },
        createdAt: nowIso,
      },
      {
        id: 'claim-backup',
        operationId: 'op-firmware-v42',
        statement: 'Signed firmware v4.1 fallback image verified in staging',
        reference: { entityType: 'RECOVERY_PATH', entityId: 'rec-1' },
        subject: 'v4.1-backup',
        expectedValue: { type: 'BOOLEAN', value: true },
        createdAt: nowIso,
      },
    ],
    updatedBy: 'safety-author-1',
    updatedAtMs: Date.now(),
  };
  store.observations = [
    {
      id: 'obs-1',
      operationId: 'op-firmware-v42',
      source: { id: 'src-1', type: 'CI_CD', name: 'HIL Bench', description: 'Lab test' },
      observation: {
        id: 'obs-1',
        sourceId: 'src-1',
        operationId: 'op-firmware-v42',
        reference: { entityType: 'OPERATION', entityId: 'op-firmware-v42' },
        subject: 'controller-hw-compat',
        value: { type: 'BOOLEAN', value: true },
        observedAt: nowIso,
        recordedAt: nowIso,
        supersedesObservationId: null,
      },
      recordedBy: 'controls-eng-1',
      recordedAtMs: Date.now(),
    },
    {
      id: 'obs-2',
      operationId: 'op-firmware-v42',
      source: { id: 'src-2', type: 'CI_CD', name: 'Image Checksum', description: 'Vault' },
      observation: {
        id: 'obs-2',
        sourceId: 'src-2',
        operationId: 'op-firmware-v42',
        reference: { entityType: 'RECOVERY_PATH', entityId: 'rec-1' },
        subject: 'v4.1-backup',
        value: { type: 'BOOLEAN', value: true },
        observedAt: nowIso,
        recordedAt: nowIso,
        supersedesObservationId: null,
      },
      recordedBy: 'ops-lead-1',
      recordedAtMs: Date.now(),
    },
  ];
  store.decisions = [];
  store.authorizations = [];
});

describe('core-assurance-service Flagship & SoD workflow', () => {
  it('evaluates PERMIT when all claims are supported, enforces strict SoD, and revokes authorization on Stage 2 UNKNOWN hardware signal', async () => {
    const operation = makeFlagshipOperation();
    const aggregate = makeFlagshipAggregate(operation);

    const permitDecision = await evaluateAndPersistCoreDecision({
      operation,
      aggregate,
      installationAri: INST,
      actorId: 'ops-lead-1',
    });

    const dimStatus = (
      dims: typeof permitDecision.assessment.dimensions,
      dim: 'FEASIBILITY' | 'SAFETY' | 'RECOVERABILITY',
    ) => dims.find((d) => d.dimension === dim)?.status;

    expect(dimStatus(permitDecision.assessment.dimensions, 'FEASIBILITY')).toBe('SATISFIED');
    expect(dimStatus(permitDecision.assessment.dimensions, 'SAFETY')).toBe('SATISFIED');
    expect(dimStatus(permitDecision.assessment.dimensions, 'RECOVERABILITY')).toBe('SATISFIED');
    expect(permitDecision.decision.outcome).toBe('PERMIT');

    const approvers = [
      { accountId: 'ops-lead-1', installationAri: INST, grantedAtMs: 1, grantedBy: 'admin' },
      { accountId: 'controls-eng-1', installationAri: INST, grantedAtMs: 1, grantedBy: 'admin' },
      { accountId: 'safety-author-1', installationAri: INST, grantedAtMs: 1, grantedBy: 'admin' },
      { accountId: 'independent-approver', installationAri: INST, grantedAtMs: 1, grantedBy: 'admin' },
    ];

    // Strict SoD blocks creator, task/recovery configurer, and safety configurer
    await expect(
      authorizeCoreOperationWithSoD({
        operation,
        aggregate,
        installationAri: INST,
        actorId: 'ops-lead-1',
        explanation: 'Self-approval attempt',
        approvers,
      }),
    ).rejects.toThrow('operation creator cannot authorize');

    await expect(
      authorizeCoreOperationWithSoD({
        operation,
        aggregate,
        installationAri: INST,
        actorId: 'controls-eng-1',
        explanation: 'Configurer attempt',
        approvers,
      }),
    ).rejects.toThrow('last configured tasks or recovery');

    await expect(
      authorizeCoreOperationWithSoD({
        operation,
        aggregate,
        installationAri: INST,
        actorId: 'safety-author-1',
        explanation: 'Safety author attempt',
        approvers,
      }),
    ).rejects.toThrow('last updated safety requirements');

    const authRecord = await authorizeCoreOperationWithSoD({
      operation,
      aggregate,
      installationAri: INST,
      actorId: 'independent-approver',
      explanation: 'Verified HIL compatibility and fallback readiness.',
      approvers,
    });

    expect(
      computeAuthorizationStatusForBundle({
        operation,
        aggregateVersion: 1,
        safetyVersion: 1,
        authRecord,
      }),
    ).toBe('ACTIVE');

    // Stage 2: field engineer observes controller hardware revision C not covered by evidence
    const laterIso = new Date(Date.now() + 1000).toISOString();
    store.observations.push({
      id: 'obs-stage2',
      operationId: operation.id,
      source: { id: 'src-field', type: 'HUMAN', name: 'Field Engineer', description: 'Line 2 inspection' },
      observation: {
        id: 'obs-stage2',
        sourceId: 'src-field',
        operationId: operation.id,
        reference: { entityType: 'OPERATION', entityId: operation.id },
        subject: 'controller-hw-compat',
        value: { type: 'UNKNOWN', reason: 'Controller group 2 unit uses Rev C hardware lacking HIL validation evidence' },
        observedAt: laterIso,
        recordedAt: laterIso,
        supersedesObservationId: 'obs-1',
      },
      recordedBy: 'field-eng-2',
      recordedAtMs: Date.now() + 1000,
    });

    const stage2Decision = await evaluateAndPersistCoreDecision({
      operation,
      aggregate,
      installationAri: INST,
      actorId: 'field-eng-2',
    });

    await revokeActiveAuthorizationIfPresent({
      operation,
      installationAri: INST,
      actorId: 'field-eng-2',
      reason: 'Stage 2 UNKNOWN hardware revision observation',
    });

    // Critical accuracy invariant: lack of evidence -> UNKNOWN / DEFER, not VIOLATED
    expect(dimStatus(stage2Decision.assessment.dimensions, 'SAFETY')).toBe('UNKNOWN');
    expect(stage2Decision.decision.outcome).toBe('DEFER');
    expect(
      computeAuthorizationStatusForBundle({
        operation,
        aggregateVersion: 1,
        safetyVersion: 1,
        authRecord: store.authorizations[0],
      }),
    ).toBe('REVOKED');
  });

  it('marks authorization STALE when aggregateVersion or safetyVersion advances', () => {
    const operation = makeFlagshipOperation();
    const authRecord: CoreAuthorizationRecord = {
      id: 'auth-rec-1',
      operationId: operation.id,
      decisionId: 'dec-1',
      stateVersion: 1,
      aggregateVersion: 1,
      safetyVersion: 1,
      actorId: 'independent-approver',
      authorization: {
        id: 'auth-1',
        operationId: operation.id,
        decisionId: 'dec-1',
        operationStateVersion: 1,
        actorId: 'independent-approver',
        outcome: 'AUTHORIZED',
        authorizedAt: '2026-01-01T00:00:00Z',
        explanation: 'Approved v1',
      },
      revocations: [],
      createdAtMs: 1,
    };

    expect(
      computeAuthorizationStatusForBundle({
        operation,
        aggregateVersion: 2,
        safetyVersion: 1,
        authRecord,
      }),
    ).toBe('STALE');

    expect(
      computeAuthorizationStatusForBundle({
        operation,
        aggregateVersion: 1,
        safetyVersion: 2,
        authRecord,
      }),
    ).toBe('STALE');
  });

  it('auto-resolves claim reference and supersedes latest active observation when Stage 2 omits supersedesObservationId', async () => {
    const operation = makeFlagshipOperation();
    const aggregate = makeFlagshipAggregate(operation);

    // Move compat claim onto task t2 (matching Flagship Stage 2 structure)
    store.safetyConfig!.claims[0] = {
      ...store.safetyConfig!.claims[0],
      reference: { entityType: 'TASK', entityId: 't2' },
    };
    store.observations[0] = {
      ...store.observations[0],
      observation: {
        ...store.observations[0].observation,
        reference: { entityType: 'TASK', entityId: 't2' },
      },
    };

    const resolved = resolveObservationTargetAndSupersede({
      operationId: operation.id,
      subject: 'controller-hw-compat',
      requestedReference: { entityType: 'OPERATION', entityId: operation.id },
      requestedSupersedesId: null,
      safetyConfig: store.safetyConfig,
      existingObservations: store.observations,
    });

    expect(resolved.reference).toEqual({ entityType: 'TASK', entityId: 't2' });
    expect(resolved.supersedesObservationId).toBe('obs-1');

    const laterIso = new Date(Date.now() + 2000).toISOString();
    store.observations.push({
      id: 'obs-stage2-auto',
      operationId: operation.id,
      source: { id: 'src-field', type: 'HUMAN', name: 'Field Engineer', description: 'Line 2' },
      observation: {
        id: 'obs-stage2-auto',
        sourceId: 'src-field',
        operationId: operation.id,
        reference: resolved.reference,
        subject: 'controller-hw-compat',
        value: { type: 'UNKNOWN', reason: 'Group 2 controller has Rev-C unvalidated hardware' },
        observedAt: laterIso,
        recordedAt: laterIso,
        supersedesObservationId: resolved.supersedesObservationId,
      },
      recordedBy: 'field-eng-2',
      recordedAtMs: Date.now() + 2000,
    });

    const stage2 = await evaluateAndPersistCoreDecision({
      operation,
      aggregate,
      installationAri: INST,
      actorId: 'field-eng-2',
    });

    expect(stage2.assessment.dimensions.find((d) => d.dimension === 'SAFETY')?.status).toBe('UNKNOWN');
    expect(stage2.decision.outcome).toBe('DEFER');
  });

  it('keeps authorization ACTIVE across IN_PROGRESS transition and TASK_LIFECYCLE_UPDATED progress but marks STALE on CONFIGURATION_SAVED', () => {
    const operation: Operation = {
      ...makeFlagshipOperation(),
      lifecycle: 'IN_PROGRESS',
      stateVersion: 3,
    };
    const authRecord: CoreAuthorizationRecord = {
      id: 'auth-rec-exec',
      operationId: operation.id,
      decisionId: 'dec-1',
      stateVersion: 2,
      aggregateVersion: 1,
      safetyVersion: 1,
      actorId: 'independent-approver',
      authorization: {
        id: 'auth-exec',
        operationId: operation.id,
        decisionId: 'dec-1',
        operationStateVersion: 2,
        actorId: 'independent-approver',
        outcome: 'AUTHORIZED',
        authorizedAt: '2026-01-01T00:00:00Z',
        explanation: 'Approved v2',
      },
      revocations: [],
      createdAtMs: 1,
    };

    expect(
      computeAuthorizationStatusForBundle({
        operation,
        aggregateVersion: 2,
        safetyVersion: 1,
        authRecord,
        ledgerEvents: [
          {
            eventType: 'LIFECYCLE_TRANSITIONED',
            operationStateVersion: 3,
            payloadJson: JSON.stringify({ from: 'READY', to: 'IN_PROGRESS' }),
          },
          {
            eventType: 'TASK_LIFECYCLE_UPDATED',
            operationStateVersion: 3,
            payloadJson: JSON.stringify({ aggregateVersion: 2 }),
          },
        ],
      }),
    ).toBe('ACTIVE');

    expect(
      computeAuthorizationStatusForBundle({
        operation,
        aggregateVersion: 3,
        safetyVersion: 1,
        authRecord,
        ledgerEvents: [
          {
            eventType: 'LIFECYCLE_TRANSITIONED',
            operationStateVersion: 3,
            payloadJson: JSON.stringify({ from: 'READY', to: 'IN_PROGRESS' }),
          },
          {
            eventType: 'TASK_LIFECYCLE_UPDATED',
            operationStateVersion: 3,
            payloadJson: JSON.stringify({ aggregateVersion: 2 }),
          },
          {
            eventType: 'CONFIGURATION_SAVED',
            operationStateVersion: 3,
            payloadJson: JSON.stringify({ aggregateVersion: 3 }),
          },
        ],
      }),
    ).toBe('STALE');
  });
});
