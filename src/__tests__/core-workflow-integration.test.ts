import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CoreOperationResponse } from '../../static/ui/src/types';

interface SqlRow {
  _seq: number;
  [key: string]: unknown;
}

const INST = 'ari:cloud:jira::site/flagship-e2e';
const OPS_LEAD = 'ops-lead-account';
const APPROVER = 'approver-account';

const state = vi.hoisted(() => ({
  seq: 0,
  events: [] as SqlRow[],
  aggregates: [] as SqlRow[],
  meta: [] as SqlRow[],
  safety: [] as SqlRow[],
  observations: [] as SqlRow[],
  decisions: [] as SqlRow[],
  authorizations: [] as SqlRow[],
  ledger: [] as SqlRow[],
  approvers: [] as SqlRow[],
}));

vi.mock('../db/migrations', () => ({
  applyMigrationsWithRetry: vi.fn().mockResolvedValue([]),
  ensureMigrationsOnce: vi.fn().mockResolvedValue([]),
}));

vi.mock('@forge/events', () => ({
  Queue: class {
    push = vi.fn().mockResolvedValue({ jobId: 'job-1' });
  },
}));

vi.mock('@forge/api', () => {
  const mkResp = (body: unknown) => ({
    ok: true,
    status: 200,
    headers: { get: () => null },
    text: async () => JSON.stringify(body),
    json: async () => body,
  });
  const asUserFn = () => ({
    requestJira: vi.fn(async (url: string) => {
      if (String(url).includes('/mypermissions')) {
        return mkResp({ permissions: { ADMINISTER: { havePermission: true } } });
      }
      return mkResp({});
    }),
  });
  const asAppFn = () => ({
    requestJira: vi.fn(async () => mkResp({})),
  });
  return {
    default: { asUser: asUserFn, asApp: asAppFn },
    route: (strings: TemplateStringsArray, ...vals: unknown[]) =>
      strings.reduce((acc, s, i) => acc + s + (i < vals.length ? String(vals[i]) : ''), ''),
    asUser: asUserFn,
    asApp: asAppFn,
  };
});

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: (query: string) => {
      let bound: unknown[] = [];
      return {
        bindParams(...params: unknown[]) {
          bound = params;
          return this;
        },
        async execute() {
          const norm = query.replace(/\s+/g, ' ').trim();

          // --- pz_installation_approvers ---
          if (norm.startsWith('SELECT account_id FROM pz_installation_approvers')) {
            const [inst, acct] = bound as [string, string];
            return {
              rows: state.approvers.filter(
                (r) =>
                  r.installation_ari === inst &&
                  r.account_id === acct &&
                  r.revoked_at_ms === null,
              ),
            };
          }
          if (norm.startsWith('SELECT installation_ari, account_id, granted_by, granted_at_ms FROM pz_installation_approvers')) {
            const [inst] = bound as [string];
            return {
              rows: state.approvers
                .filter((r) => r.installation_ari === inst && r.revoked_at_ms === null)
                .sort((a, b) => Number(a.granted_at_ms) - Number(b.granted_at_ms)),
            };
          }

          // --- pz_core_operation_events ---
          if (
            !norm.startsWith('INSERT INTO ') &&
            norm.includes('FROM pz_core_operation_events')
          ) {
            const [opId, inst] = bound as [string, string];
            let rows = state.events.filter(
              (r) => r.operation_id === opId && r.installation_ari === inst,
            );
            if (norm.includes('state_version = 0')) {
              rows = rows.filter((r) => Number(r.state_version) === 0);
            } else if (norm.includes('transition_event_json IS NOT NULL')) {
              rows = rows.filter((r) => r.transition_event_json !== null);
            }
            rows = [...rows].sort((a, b) =>
              norm.includes('ORDER BY state_version DESC')
                ? Number(b.state_version) - Number(a.state_version)
                : Number(a.state_version) - Number(b.state_version),
            );
            if (norm.includes('LIMIT 1')) {
              rows = rows.slice(0, 1);
            }
            return { rows };
          }

          if (norm.startsWith('INSERT INTO pz_core_operation_events')) {
            if (norm.includes('SELECT ?')) {
              const [
                opId,
                stateVer,
                eventId,
                opJson,
                transJson,
                recordedAt,
                inst,
                scopedOpId,
                scopedInst,
                expectedVer,
              ] = bound as [
                string,
                number,
                string,
                string,
                string,
                string,
                string,
                string,
                string,
                number,
              ];
              const matching = state.events.filter(
                (r) => r.operation_id === scopedOpId && r.installation_ari === scopedInst,
              );
              const maxVer = matching.reduce(
                (max, r) => Math.max(max, Number(r.state_version)),
                -1,
              );
              if (maxVer !== Number(expectedVer)) {
                return { rows: { affectedRows: 0 } };
              }
              state.events.push({
                _seq: ++state.seq,
                operation_id: opId,
                state_version: Number(stateVer),
                event_id: eventId,
                operation_json: opJson,
                transition_event_json: transJson,
                recorded_at_ms: recordedAt,
                installation_ari: inst,
              });
              return { rows: { affectedRows: 1 } };
            }

            const [opId, stateVer, opJson, recordedAt, inst] = bound as [
              string,
              number,
              string,
              string,
              string,
            ];
            state.events.push({
              _seq: ++state.seq,
              operation_id: opId,
              state_version: Number(stateVer),
              event_id: null,
              operation_json: opJson,
              transition_event_json: null,
              recorded_at_ms: recordedAt,
              installation_ari: inst,
            });
            return { rows: { affectedRows: 1 } };
          }

          // --- pz_core_operation_aggregates ---
          if (
            !norm.startsWith('INSERT INTO ') &&
            norm.includes('FROM pz_core_operation_aggregates')
          ) {
            const [opId, inst] = bound as [string, string];
            let rows = state.aggregates.filter(
              (r) => r.operation_id === opId && r.installation_ari === inst,
            );
            rows = [...rows].sort((a, b) =>
              norm.includes('DESC')
                ? Number(b.aggregate_version) - Number(a.aggregate_version)
                : Number(a.aggregate_version) - Number(b.aggregate_version),
            );
            if (norm.includes('LIMIT 1')) {
              rows = rows.slice(0, 1);
            }
            return { rows };
          }

          if (norm.startsWith('INSERT INTO pz_core_operation_aggregates')) {
            if (bound.length === 11) {
              // Initial aggregate insert (WHERE EXISTS ... AND NOT EXISTS ...)
              const [opId, inst, ver, tasks, rec, checks, updated] = bound as [
                string,
                string,
                number,
                string,
                string,
                string,
                string,
              ];
              const opExists = state.events.some(
                (r) => r.operation_id === opId && r.installation_ari === inst,
              );
              const aggExists = state.aggregates.some(
                (r) => r.operation_id === opId && r.installation_ari === inst,
              );
              if (!opExists || aggExists) return { rows: { affectedRows: 0 } };
              state.aggregates.push({
                _seq: ++state.seq,
                operation_id: opId,
                installation_ari: inst,
                aggregate_version: Number(ver),
                tasks_json: tasks,
                recovery_paths_json: rec,
                prerequisite_checks_json: checks,
                updated_at_ms: updated,
              });
              return { rows: { affectedRows: 1 } };
            }
            // Subsequent optimistic update (WHERE MAX(aggregate_version) = ?)
            const [opId, inst, ver, tasks, rec, checks, updated, sOp, sInst, expectedVer] =
              bound as [
                string,
                string,
                number,
                string,
                string,
                string,
                string,
                string,
                string,
                number,
              ];
            const existing = state.aggregates.filter(
              (r) => r.operation_id === sOp && r.installation_ari === sInst,
            );
            const maxVer = existing.reduce(
              (m, r) => Math.max(m, Number(r.aggregate_version)),
              -1,
            );
            if (maxVer !== Number(expectedVer)) {
              return { rows: { affectedRows: 0 } };
            }
            state.aggregates.push({
              _seq: ++state.seq,
              operation_id: opId,
              installation_ari: inst,
              aggregate_version: Number(ver),
              tasks_json: tasks,
              recovery_paths_json: rec,
              prerequisite_checks_json: checks,
              updated_at_ms: updated,
            });
            return { rows: { affectedRows: 1 } };
          }

          // --- pz_core_operation_meta ---
          if (norm.startsWith('SELECT * FROM pz_core_operation_meta WHERE operation_id = ?')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: state.meta
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .slice(0, 1),
            };
          }
          if (norm.startsWith('SELECT * FROM pz_core_operation_meta WHERE installation_ari = ?')) {
            const [inst] = bound as [string];
            return {
              rows: [...state.meta]
                .filter((r) => r.installation_ari === inst)
                .sort((a, b) => Number(b.updated_at_ms) - Number(a.updated_at_ms) || b._seq - a._seq),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_operation_meta')) {
            const [opId, inst, createdBy, lastCfg, jiraKey, linkedJson, winJson, capJson, upd] =
              bound as unknown[];
            state.meta.push({
              _seq: ++state.seq,
              operation_id: opId,
              installation_ari: inst,
              created_by: createdBy,
              last_configured_by: lastCfg,
              jira_project_key: jiraKey,
              linked_jira_keys_json: linkedJson,
              window_json: winJson,
              resource_capacities_json: capJson,
              updated_at_ms: upd,
            });
            return { rows: { affectedRows: 1 } };
          }
          if (norm.startsWith('UPDATE pz_core_operation_meta')) {
            const [lastCfg, jiraKey, linkedJson, winJson, capJson, upd, opId, inst] =
              bound as unknown[];
            const row = state.meta.find(
              (r) => r.operation_id === opId && r.installation_ari === inst,
            );
            if (row) {
              row.last_configured_by = lastCfg;
              row.jira_project_key = jiraKey;
              row.linked_jira_keys_json = linkedJson;
              row.window_json = winJson;
              row.resource_capacities_json = capJson;
              row.updated_at_ms = upd;
            }
            return { rows: { affectedRows: row ? 1 : 0 } };
          }

          // --- pz_core_operation_safety ---
          if (norm.startsWith('SELECT * FROM pz_core_operation_safety')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: [...state.safety]
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(b.safety_version) - Number(a.safety_version))
                .slice(0, 1),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_operation_safety')) {
            const [opId, inst, ver, reqJson, chkJson, clmJson, updBy, updAt] = bound as unknown[];
            state.safety.push({
              _seq: ++state.seq,
              operation_id: opId,
              installation_ari: inst,
              safety_version: Number(ver),
              requirements_json: reqJson,
              checks_json: chkJson,
              claims_json: clmJson,
              updated_by: updBy,
              updated_at_ms: updAt,
            });
            return { rows: { affectedRows: 1 } };
          }

          // --- pz_core_operation_observations ---
          if (norm.startsWith('SELECT * FROM pz_core_operation_observations')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: [...state.observations]
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(a.recorded_at_ms) - Number(b.recorded_at_ms) || a._seq - b._seq),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_operation_observations')) {
            const [id, opId, inst, srcJson, obsJson, recBy, recAt] = bound as unknown[];
            state.observations.push({
              _seq: ++state.seq,
              id,
              operation_id: opId,
              installation_ari: inst,
              source_json: srcJson,
              observation_json: obsJson,
              recorded_by: recBy,
              recorded_at_ms: recAt,
            });
            return { rows: { affectedRows: 1 } };
          }

          // --- pz_core_operation_decisions ---
          if (norm.startsWith('SELECT * FROM pz_core_operation_decisions')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: [...state.decisions]
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms) || b._seq - a._seq),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_operation_decisions')) {
            const [id, opId, inst, stVer, agVer, sfVer, assessJson, decJson, createdBy, createdAt] =
              bound as unknown[];
            state.decisions.push({
              _seq: ++state.seq,
              id,
              operation_id: opId,
              installation_ari: inst,
              state_version: Number(stVer),
              aggregate_version: Number(agVer),
              safety_version: Number(sfVer),
              assessment_json: assessJson,
              decision_json: decJson,
              created_by: createdBy,
              created_at_ms: createdAt,
            });
            return { rows: { affectedRows: 1 } };
          }

          // --- pz_core_operation_authorizations ---
          if (norm.startsWith('SELECT * FROM pz_core_operation_authorizations')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: [...state.authorizations]
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms) || b._seq - a._seq),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_operation_authorizations')) {
            const [id, opId, inst, decId, stVer, agVer, sfVer, actorId, authJson, revJson, createdAt] =
              bound as unknown[];
            state.authorizations.push({
              _seq: ++state.seq,
              id,
              operation_id: opId,
              installation_ari: inst,
              decision_id: decId,
              state_version: Number(stVer),
              aggregate_version: Number(agVer),
              safety_version: Number(sfVer),
              actor_id: actorId,
              authorization_json: authJson,
              revocations_json: revJson,
              created_at_ms: createdAt,
            });
            return { rows: { affectedRows: 1 } };
          }
          if (norm.startsWith('UPDATE pz_core_operation_authorizations SET revocations_json = ?')) {
            const [revJson, id, opId, inst] = bound as [string, string, string, string];
            const row = state.authorizations.find(
              (r) => r.id === id && r.operation_id === opId && r.installation_ari === inst,
            );
            if (row) {
              row.revocations_json = revJson;
            }
            return { rows: { affectedRows: row ? 1 : 0 } };
          }

          // --- pz_core_assurance_ledger ---
          if (norm.startsWith('SELECT entry_hash, created_at_ms FROM pz_core_assurance_ledger')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: [...state.ledger]
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms) || b._seq - a._seq)
                .slice(0, 1),
            };
          }
          if (norm.startsWith('SELECT * FROM pz_core_assurance_ledger')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: [...state.ledger]
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(a.created_at_ms) - Number(b.created_at_ms) || a._seq - b._seq),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_assurance_ledger')) {
            const [id, opId, inst, evtType, actorId, stVer, payloadJson, prevHash, entryHash, createdAt] =
              bound as unknown[];
            state.ledger.push({
              _seq: ++state.seq,
              id,
              operation_id: opId,
              installation_ari: inst,
              event_type: evtType,
              actor_id: actorId,
              operation_state_version: Number(stVer),
              payload_json: payloadJson,
              prev_hash: prevHash,
              entry_hash: entryHash,
              created_at_ms: createdAt,
            });
            return { rows: { affectedRows: 1 } };
          }

          throw new Error(`Unhandled SQL in integration mock: ${norm}`);
        },
      };
    },
  },
}));

import { handler } from '../index';

function invokeResolver<T = unknown>(
  functionKey: string,
  payload: Record<string, unknown> = {},
  accountId = OPS_LEAD,
): Promise<T> {
  return handler(
    {
      call: { functionKey, payload },
      context: {} as never,
    },
    {
      installContext: INST,
      principal: { accountId },
    },
  ) as Promise<T>;
}

describe('Core Flagship Firmware v4.2 end-to-end resolver workflow', () => {
  beforeEach(() => {
    state.seq = 0;
    state.events = [];
    state.aggregates = [];
    state.meta = [];
    state.safety = [];
    state.observations = [];
    state.decisions = [];
    state.authorizations = [];
    state.ledger = [];
    state.approvers = [
      {
        _seq: ++state.seq,
        installation_ari: INST,
        account_id: APPROVER,
        granted_by: 'admin-1',
        granted_at_ms: '1000',
        revoked_at_ms: null,
      },
    ];
  });

  it('runs seed -> PERMIT -> Authorize -> Start -> Stage 2 UNKNOWN -> DEFER + REVOKED -> Recovery -> SHA-256 export', async () => {
    // 1. Seed Flagship Scenario cleanly into READY v2 with deterministic PERMIT (including sequential resource sharing)
    const seeded = await invokeResolver<{
      operation: CoreOperationResponse['operation'];
      aggregate: NonNullable<CoreOperationResponse['aggregate']>;
      decisionRecord: NonNullable<CoreOperationResponse['decisionRecord']>;
    }>('seedFlagshipFirmwareScenario', {}, OPS_LEAD);
    const opId = seeded.operation.id;

    expect(seeded.operation.lifecycle).toBe('READY');
    expect(seeded.operation.stateVersion).toBe(2);
    expect(seeded.decisionRecord.decision.outcome).toBe('PERMIT');
    expect(
      seeded.decisionRecord.assessment.dimensions.find((d) => d.dimension === 'FEASIBILITY')?.status,
    ).toBe('SATISFIED');

    // 2. Non-approver cannot authorize; independent Operational Approver authorizes cleanly
    await expect(
      invokeResolver(
        'authorizeCoreOperation',
        { operationId: opId, explanation: 'Attempt by non-approver ops lead' },
        OPS_LEAD,
      ),
    ).rejects.toThrow();

    const authorized = await invokeResolver<{
      id: string;
      actorId: string;
      authorization: { id: string };
    }>(
      'authorizeCoreOperation',
      { operationId: opId, explanation: 'HIL matrix and Stage 1/2/3 fallback verified.' },
      APPROVER,
    );
    expect(authorized.actorId).toBe(APPROVER);
    expect(authorized.authorization.id).toBeTruthy();

    const bundleAfterAuth = await invokeResolver<CoreOperationResponse>(
      'getOperation',
      { operationId: opId },
      OPS_LEAD,
    );
    expect(bundleAfterAuth.authorizationStatus).toBe('ACTIVE');

    // 3. Non-approver cannot transition lifecycle; Operational Approver starts authorized execution (READY v2 -> IN_PROGRESS v3)
    await expect(
      invokeResolver(
        'transitionOperation',
        {
          operationId: opId,
          targetLifecycle: 'IN_PROGRESS',
          expectedStateVersion: 2,
          reason: 'Unauthorized start attempt',
        },
        OPS_LEAD,
      ),
    ).rejects.toThrow();

    const started = await invokeResolver<CoreOperationResponse['operation']>(
      'transitionOperation',
      {
        operationId: opId,
        targetLifecycle: 'IN_PROGRESS',
        expectedStateVersion: 2,
        reason: 'Starting Firmware v4.2 Stage 1.',
      },
      APPROVER,
    );
    expect(started.lifecycle).toBe('IN_PROGRESS');
    expect(started.stateVersion).toBe(3);

    // 4. Non-approver without projectKey cannot update task status; Approver completes Stage 1, starts Stage 2
    await expect(
      invokeResolver(
        'updateCoreTaskStatus',
        {
          operationId: opId,
          taskId: 'stage-1-group-1',
          targetLifecycle: 'COMPLETED',
          expectedAggregateVersion: 1,
        },
        OPS_LEAD,
      ),
    ).rejects.toThrow();

    const stage1Done = await invokeResolver<NonNullable<CoreOperationResponse['aggregate']>>(
      'updateCoreTaskStatus',
      {
        operationId: opId,
        taskId: 'stage-1-group-1',
        targetLifecycle: 'COMPLETED',
        expectedAggregateVersion: seeded.aggregate.aggregateVersion,
      },
      APPROVER,
    );
    const stage2Started = await invokeResolver<NonNullable<CoreOperationResponse['aggregate']>>(
      'updateCoreTaskStatus',
      {
        operationId: opId,
        taskId: 'stage-2-group-2',
        targetLifecycle: 'IN_PROGRESS',
        expectedAggregateVersion: stage1Done.aggregateVersion,
      },
      APPROVER,
    );
    expect(stage2Started.tasks[1].lifecycle).toBe('IN_PROGRESS');

    const obsResult = await invokeResolver<{
      observationRecord: { id: string };
      decisionRecord: NonNullable<CoreOperationResponse['decisionRecord']>;
    }>(
      'recordOperationObservation',
      {
        operationId: opId,
        sourceType: 'HUMAN',
        sourceName: 'Controls Field Engineer',
        reference: { entityType: 'TASK', entityId: 'stage-2-group-2' },
        subject: 'controller_hw_revision_validated',
        value: {
          type: 'UNKNOWN',
          reason: 'Group 2 controller uses hardware Rev-C missing from v4.2 validation matrix',
        },
      },
      OPS_LEAD,
    );
    expect(
      obsResult.decisionRecord.assessment.dimensions.find((d) => d.dimension === 'SAFETY')?.status,
    ).toBe('UNKNOWN');
    expect(obsResult.decisionRecord.decision.outcome).toBe('DEFER');

    const reassessedBundle = await invokeResolver<CoreOperationResponse>(
      'getOperation',
      { operationId: opId },
      OPS_LEAD,
    );
    expect(reassessedBundle.authorizationStatus).toBe('REVOKED');

    // 5. Blocked actions while DEFER; Recovery requires live prerequisite checks & transitions cleanly to RECOVERING
    await expect(
      invokeResolver(
        'updateCoreTaskStatus',
        {
          operationId: opId,
          taskId: 'stage-3-group-3',
          targetLifecycle: 'IN_PROGRESS',
          expectedAggregateVersion: stage2Started.aggregateVersion,
        },
        APPROVER,
      ),
    ).rejects.toThrow(/DEFER|REVOKED|paused/i);

    await expect(
      invokeResolver(
        'authorizeCoreOperation',
        { operationId: opId, explanation: 'Should block while DEFER' },
        APPROVER,
      ),
    ).rejects.toThrow();

    // If fallback_image_staged becomes false, recovery activation must be blocked dynamically
    await invokeResolver(
      'recordOperationObservation',
      {
        operationId: opId,
        sourceType: 'MONITORING',
        sourceName: 'Gateway Cache Probe',
        reference: { entityType: 'RECOVERY_PATH', entityId: 'rec-fw-v41-rollback' },
        subject: 'fallback_image_staged',
        value: { type: 'BOOLEAN', value: false },
      },
      OPS_LEAD,
    );
    await expect(
      invokeResolver(
        'executeCoreRecoveryPath',
        {
          operationId: opId,
          recoveryPathId: 'rec-fw-v41-rollback',
          expectedStateVersion: 3,
          reason: 'Should fail while fallback image missing',
        },
        APPROVER,
      ),
    ).rejects.toThrow(/VIOLATED|not SATISFIED/i);

    // Restore fallback image prerequisite and activate recovery cleanly
    await invokeResolver(
      'recordOperationObservation',
      {
        operationId: opId,
        sourceType: 'CI_CD',
        sourceName: 'Gateway Cache Probe',
        reference: { entityType: 'RECOVERY_PATH', entityId: 'rec-fw-v41-rollback' },
        subject: 'fallback_image_staged',
        value: { type: 'BOOLEAN', value: true },
      },
      OPS_LEAD,
    );

    const recovered = await invokeResolver<CoreOperationResponse['operation']>(
      'executeCoreRecoveryPath',
      {
        operationId: opId,
        recoveryPathId: 'rec-fw-v41-rollback',
        expectedStateVersion: 3,
        reason: 'Reverting Controller Group 2 safely to v4.1 while Rev-C is qualified.',
      },
      APPROVER,
    );
    expect(recovered.lifecycle).toBe('RECOVERING');
    expect(recovered.stateVersion).toBe(4);

    // 6. Export cryptographic audit markdown & confirm intact SHA-256 chain
    const exported = await invokeResolver<{
      markdown: string;
      eventCount: number;
      verification: { valid: boolean; totalEvents: number; brokenAtEventId: string | null };
    }>('exportCoreOperationMarkdown', { operationId: opId }, OPS_LEAD);

    expect(exported.verification.valid).toBe(true);
    expect(exported.verification.brokenAtEventId).toBeNull();
    expect(exported.eventCount).toBeGreaterThanOrEqual(8);
    expect(exported.markdown).toContain('Industrial Controller Firmware v4.2 Rollout');
    expect(exported.markdown).toContain('RECOVERY_PATH_ACTIVATED');
    expect(exported.markdown).toContain('REVOKED');
  });
});
