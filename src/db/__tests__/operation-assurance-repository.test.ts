import { beforeEach, describe, expect, it, vi } from 'vitest';

interface MetaStored {
  operation_id: string;
  installation_ari: string;
  created_by: string;
  last_configured_by: string | null;
  jira_project_key: string | null;
  linked_jira_keys_json: string;
  window_json: string | null;
  resource_capacities_json: string;
  updated_at_ms: string;
}

interface SafetyStored {
  operation_id: string;
  installation_ari: string;
  safety_version: number;
  requirements_json: string;
  checks_json: string;
  claims_json: string;
  updated_by: string;
  updated_at_ms: string;
}

interface AuthStored {
  id: string;
  operation_id: string;
  installation_ari: string;
  decision_id: string;
  state_version: number;
  aggregate_version: number;
  safety_version: number;
  actor_id: string;
  authorization_json: string;
  revocations_json: string;
  created_at_ms: string;
}

interface LedgerStored {
  id: string;
  operation_id: string;
  installation_ari: string;
  event_type: string;
  actor_id: string;
  operation_state_version: number;
  payload_json: string;
  prev_hash: string;
  entry_hash: string;
  created_at_ms: string;
}

const INST_A = 'ari:cloud:jira::site/inst-a';
const INST_B = 'ari:cloud:jira::site/inst-b';

const db = vi.hoisted(() => ({
  meta: [] as MetaStored[],
  safety: [] as SafetyStored[],
  auth: [] as AuthStored[],
  ledger: [] as LedgerStored[],
}));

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

          if (norm.startsWith('SELECT * FROM pz_core_operation_meta WHERE operation_id = ? AND installation_ari = ?')) {
            const [opId, inst] = bound as [string, string];
            return { rows: db.meta.filter((r) => r.operation_id === opId && r.installation_ari === inst).slice(0, 1) };
          }
          if (norm.startsWith('SELECT * FROM pz_core_operation_meta WHERE installation_ari = ?')) {
            const [inst] = bound as [string];
            return {
              rows: db.meta
                .filter((r) => r.installation_ari === inst)
                .sort((a, b) => Number(b.updated_at_ms) - Number(a.updated_at_ms)),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_operation_meta')) {
            const [opId, inst, createdBy, lastConfiguredBy, jiraProjectKey, linkedJson, windowJson, capsJson, updatedAt] =
              bound as [string, string, string, string | null, string | null, string, string | null, string, string];
            db.meta.push({
              operation_id: opId,
              installation_ari: inst,
              created_by: createdBy,
              last_configured_by: lastConfiguredBy,
              jira_project_key: jiraProjectKey,
              linked_jira_keys_json: linkedJson,
              window_json: windowJson,
              resource_capacities_json: capsJson,
              updated_at_ms: updatedAt,
            });
            return { rows: [] };
          }
          if (norm.startsWith('UPDATE pz_core_operation_meta')) {
            const [lastConfiguredBy, jiraProjectKey, linkedJson, windowJson, capsJson, updatedAt, opId, inst] =
              bound as [string | null, string | null, string, string | null, string, string, string, string];
            const row = db.meta.find((r) => r.operation_id === opId && r.installation_ari === inst);
            if (row) {
              row.last_configured_by = lastConfiguredBy;
              row.jira_project_key = jiraProjectKey;
              row.linked_jira_keys_json = linkedJson;
              row.window_json = windowJson;
              row.resource_capacities_json = capsJson;
              row.updated_at_ms = updatedAt;
            }
            return { rows: [] };
          }
          if (norm.startsWith('SELECT * FROM pz_core_operation_safety')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: db.safety
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => b.safety_version - a.safety_version)
                .slice(0, 1),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_operation_safety')) {
            const [opId, inst, ver, reqJson, chkJson, clmJson, updatedBy, updatedAt] = bound as [
              string, string, number, string, string, string, string, string,
            ];
            db.safety.push({
              operation_id: opId,
              installation_ari: inst,
              safety_version: ver,
              requirements_json: reqJson,
              checks_json: chkJson,
              claims_json: clmJson,
              updated_by: updatedBy,
              updated_at_ms: updatedAt,
            });
            return { rows: [] };
          }
          if (norm.startsWith('SELECT * FROM pz_core_operation_authorizations')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: db.auth
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms)),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_operation_authorizations')) {
            const [id, opId, inst, decId, sv, av, sfv, actorId, authJson, revJson, createdAt] = bound as [
              string, string, string, string, number, number, number, string, string, string, string,
            ];
            db.auth.push({
              id,
              operation_id: opId,
              installation_ari: inst,
              decision_id: decId,
              state_version: sv,
              aggregate_version: av,
              safety_version: sfv,
              actor_id: actorId,
              authorization_json: authJson,
              revocations_json: revJson,
              created_at_ms: createdAt,
            });
            return { rows: [] };
          }
          if (norm.startsWith('UPDATE pz_core_operation_authorizations')) {
            const [revJson, id, opId, inst] = bound as [string, string, string, string];
            const row = db.auth.find((r) => r.id === id && r.operation_id === opId && r.installation_ari === inst);
            if (row) row.revocations_json = revJson;
            return { rows: [] };
          }
          if (norm.startsWith('SELECT entry_hash, created_at_ms FROM pz_core_assurance_ledger')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: db.ledger
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms))
                .slice(0, 1)
                .map((r) => ({ entry_hash: r.entry_hash, created_at_ms: r.created_at_ms })),
            };
          }
          if (norm.startsWith('INSERT INTO pz_core_assurance_ledger')) {
            const [id, opId, inst, evt, actorId, sv, payloadJson, prevHash, entryHash, createdAt] =
              bound as [string, string, string, string, string, number, string, string, string, string];
            db.ledger.push({
              id,
              operation_id: opId,
              installation_ari: inst,
              event_type: evt,
              actor_id: actorId,
              operation_state_version: sv,
              payload_json: payloadJson,
              prev_hash: prevHash,
              entry_hash: entryHash,
              created_at_ms: createdAt,
            });
            return { rows: [] };
          }
          if (norm.startsWith('SELECT * FROM pz_core_assurance_ledger')) {
            const [opId, inst] = bound as [string, string];
            return {
              rows: db.ledger
                .filter((r) => r.operation_id === opId && r.installation_ari === inst)
                .sort((a, b) => Number(a.created_at_ms) - Number(b.created_at_ms)),
            };
          }

          throw new Error(`Unhandled SQL in test: ${norm}`);
        },
      };
    },
  },
}));

import {
  appendAuthorizationRevocation,
  appendCoreAssuranceLedgerEvent,
  getCoreOperationMeta,
  getLatestOperationSafetyConfig,
  listCoreOperationMetas,
  listOperationAuthorizationRecords,
  saveOperationAuthorizationRecord,
  saveOperationSafetyConfig,
  upsertCoreOperationMeta,
  verifyCoreOperationChain,
} from '../operation-assurance-repository';

beforeEach(() => {
  db.meta = [];
  db.safety = [];
  db.auth = [];
  db.ledger = [];
});

describe('operation-assurance-repository', () => {
  it('persists and isolates operation metadata per installation', async () => {
    await upsertCoreOperationMeta({
      operationId: 'op-fw',
      installationAri: INST_A,
      createdBy: 'lead-1',
      jiraProjectKey: 'fw',
      linkedJiraKeys: ['fw-101', 'FW-101', 'fw-102'],
      window: {
        earliestStartAt: '2026-01-01T00:00:00.000Z',
        latestFinishAt: '2026-01-01T02:00:00.000Z',
      },
      resourceCapacities: [{ resourceId: 'firmware-team', availableUnits: 2 }],
    });

    const loadedA = await getCoreOperationMeta('op-fw', INST_A);
    const loadedB = await getCoreOperationMeta('op-fw', INST_B);

    expect(loadedA?.linkedJiraKeys).toEqual(['FW-101', 'FW-102']);
    expect(loadedA?.jiraProjectKey).toBe('fw');
    expect(loadedA?.window).toEqual({
      earliestStartAt: '2026-01-01T00:00:00.000Z',
      latestFinishAt: '2026-01-01T02:00:00.000Z',
    });
    expect(loadedB).toBeNull();

    const listB = await listCoreOperationMetas(INST_B);
    expect(listB).toEqual([]);
  });

  it('increments safety_version and rejects cross-operation safety requirements', async () => {
    const first = await saveOperationSafetyConfig({
      operationId: 'op-1',
      installationAri: INST_A,
      requirements: [
        {
          id: 'req-1',
          operationId: 'op-1',
          name: 'HW Matrix',
          description: 'Validated hardware compatibility',
          category: 'PREFLIGHT',
        },
      ],
      checks: [
        {
          id: 'chk-1',
          requirementId: 'req-1',
          status: 'SATISFIED',
          explanation: 'Check passed against matrix claim',
          evidenceObservationIds: [],
          requiredClaimAssessmentIds: ['claim-1'],
        },
      ],
      claims: [
        {
          id: 'claim-1',
          operationId: 'op-1',
          statement: 'Validated on controller rev A/B',
          reference: { entityType: 'OPERATION', entityId: 'op-1' },
          subject: 'fw-v4.2',
          expectedValue: { type: 'BOOLEAN', value: true },
          createdAt: '2026-01-01T00:00:00Z',
        },
      ],
      updatedBy: 'lead-1',
    });

    expect(first.safetyVersion).toBe(1);

    const second = await saveOperationSafetyConfig({
      operationId: 'op-1',
      installationAri: INST_A,
      requirements: first.requirements,
      checks: first.checks,
      claims: first.claims,
      updatedBy: 'lead-2',
    });
    expect(second.safetyVersion).toBe(2);

    const latest = await getLatestOperationSafetyConfig('op-1', INST_A);
    expect(latest?.safetyVersion).toBe(2);

    await expect(
      saveOperationSafetyConfig({
        operationId: 'op-1',
        installationAri: INST_A,
        requirements: [
          {
            id: 'req-x',
            operationId: 'op-other',
            name: 'Bad',
            description: 'Bad',
            category: 'CUSTOM',
          },
        ],
        checks: [],
        claims: [],
        updatedBy: 'lead-1',
      }),
    ).rejects.toThrow('belongs to another operation');
  });

  it('saves authorization records and appends valid revocations idempotently', async () => {
    await saveOperationAuthorizationRecord({
      operationId: 'op-1',
      installationAri: INST_A,
      decisionId: 'dec-1',
      stateVersion: 1,
      aggregateVersion: 2,
      safetyVersion: 1,
      actorId: 'approver-1',
      authorization: {
        id: 'auth-1',
        operationId: 'op-1',
        decisionId: 'dec-1',
        operationStateVersion: 1,
        actorId: 'approver-1',
        outcome: 'AUTHORIZED',
        authorizedAt: '2026-01-01T00:00:00Z',
        explanation: 'All checks passed',
      },
    });

    const revocation = {
      id: 'rev-1',
      authorizationId: 'auth-1',
      operationId: 'op-1',
      actorId: 'engineer-1',
      reason: 'Stage 2 controller hardware mismatch',
      revokedAt: '2026-01-01T01:00:00Z',
      operationStateVersion: 1,
    };

    await appendAuthorizationRevocation({
      operationId: 'op-1',
      installationAri: INST_A,
      revocation,
    });
    await appendAuthorizationRevocation({
      operationId: 'op-1',
      installationAri: INST_A,
      revocation,
    });

    const records = await listOperationAuthorizationRecords('op-1', INST_A);
    expect(records).toHaveLength(1);
    expect(records[0].revocations).toHaveLength(1);
    expect(records[0].revocations[0].reason).toContain('Stage 2');
  });

  it('appends tamper-evident SHA-256 ledger events and detects payload tampering', async () => {
    await appendCoreAssuranceLedgerEvent({
      operationId: 'op-ledger',
      installationAri: INST_A,
      eventType: 'OPERATION_CREATED',
      actorId: 'ops-lead-1',
      stateVersion: 0,
      payload: { name: 'Firmware v4.2' },
    });
    const second = await appendCoreAssuranceLedgerEvent({
      operationId: 'op-ledger',
      installationAri: INST_A,
      eventType: 'ASSESSMENT_DECIDED',
      actorId: 'ops-lead-1',
      stateVersion: 0,
      payload: { outcome: 'PERMIT' },
    });

    const verified = await verifyCoreOperationChain('op-ledger', INST_A);
    expect(verified.valid).toBe(true);
    expect(verified.totalEvents).toBe(2);
    expect(verified.verifiedCount).toBe(2);
    expect(verified.chainHead).toBe(second.entryHash);

    // Tamper with first ledger entry payload
    db.ledger[0].payload_json = JSON.stringify({ name: 'Tampered' });
    const tampered = await verifyCoreOperationChain('op-ledger', INST_A);
    expect(tampered.valid).toBe(false);
    expect(tampered.brokenAtEventId).toBe(db.ledger[0].id);
  });
});
