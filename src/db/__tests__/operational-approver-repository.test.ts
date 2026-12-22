
import { beforeEach, describe, expect, it, vi } from 'vitest';
const state = vi.hoisted(() => ({
  approvers: new Map<string, {
    installationAri: string;
    accountId: string;
    grantedBy: string;
    grantedAtMs: number;
    revoked: boolean;
  }>(),
  legacyApprovers: new Map<string, {
    grantedBy: string;
    revoked: boolean;
  }>(),
  claims: new Map<string, string>(),
    auditEvents: new Map<string, {
    eventId: string;
    installationAri: string;
    targetAccountId: string;
    actorAccountId: string;
    eventType: string;
    reason: string;
    recordedAtMs: number;
  }>(),
}));

vi.mock('@forge/sql', () => ({
  sql: {
    prepare: (query: string) => {
      let params: unknown[] = [];

      return {
        bindParams(...values: unknown[]) {
          params = values;
          return this;
        },

        async execute() {
          const normalized = query.replace(/\s+/g, ' ').trim();
          
          if (normalized.startsWith('SELECT installation_ari, target_account_id')) {
            const [eventId, eventType] = params as [string, string];
            const event = state.auditEvents.get(`${eventId}:${eventType}`);

            return {
              rows: event
                ? [{
                    installation_ari: event.installationAri,
                    target_account_id: event.targetAccountId,
                    actor_account_id: event.actorAccountId,
                    event_type: event.eventType,
                    reason: event.reason,
                  }]
                : [],
            };
          }

          if (normalized.startsWith('SELECT account_id, installation_ari')) {
            const [accountId] = params as [string];
            const installationAri = state.claims.get(accountId);

            return {
              rows: installationAri
                ? [{ account_id: accountId, installation_ari: installationAri }]
                : [],
            };
          }

          if (normalized.startsWith('SELECT account_id, granted_by')) {
            const [accountId] = params as [string];
            const legacy = state.legacyApprovers.get(accountId);

            return {
              rows: legacy && !legacy.revoked
                ? [{ account_id: accountId, granted_by: legacy.grantedBy }]
                : [],
            };
          }

          if (normalized.startsWith('INSERT INTO pz_approver_migration_claims')) {
            const [accountId, installationAri] =
              params as [string, string, number];

            if (!state.claims.has(accountId)) {
              state.claims.set(accountId, installationAri);
            }

            return { rows: { affectedRows: 1 } };
          }

          if (normalized.startsWith('UPDATE pz_operational_approvers')) {
            const [, accountId] = params as [number, string];
            const legacy = state.legacyApprovers.get(accountId);
            const changed = legacy !== undefined && !legacy.revoked;

            if (changed && legacy) {
                legacy.revoked = true;
            }

            return { rows: { affectedRows: changed ? 1 : 0 } };
            }

          if (normalized.startsWith('UPDATE pz_installation_approvers')) {
            const [, installationAri, accountId] =
                params as [number, string, string];

            const approver = state.approvers.get(
                `${installationAri}:${accountId}`,
            );

            const changed = approver !== undefined && !approver.revoked;

            if (changed && approver) {
                approver.revoked = true;
            }

            return { rows: { affectedRows: changed ? 1 : 0 } };
            }

          if (normalized.startsWith('INSERT INTO pz_approver_audit_events')) {
            const [
              eventId,
              installationAri,
              targetAccountId,
              actorAccountId,
              eventType,
              reason,
              recordedAtMs,
            ] = params as [string, string, string, string, string, string, number];

            const key = `${eventId}:${eventType}`;

          if (state.auditEvents.has(key)) {
              throw new Error('Duplicate audit event.');
            }

            state.auditEvents.set(key, {
              eventId,
              installationAri,
              targetAccountId,
              actorAccountId,
              eventType,
              reason,
              recordedAtMs,
            });

            return { rows: { affectedRows: 1 } };
          }

          if (normalized.startsWith('INSERT INTO')) {
            const [installationAri, accountId, grantedBy, grantedAtMs] =
              params as [string, string, string, number];

                        const key = `${installationAri}:${accountId}`;

            if (state.approvers.has(key)) {
              throw new Error('Duplicate operational approver grant.');
            }

            state.approvers.set(key, {
              installationAri,
              accountId,
              grantedBy,
              grantedAtMs,
              revoked: false,
            });

            return { rows: { affectedRows: 1 } };
          }

          if (normalized.startsWith('SELECT event_id')) {
            const [eventId, eventType] = params as [string, string];
            const event = state.auditEvents.get(`${eventId}:${eventType}`);

            return {
              rows: event ? [{ event_id: event.eventId }] : [],
            };
          }

          if (normalized.startsWith('SELECT account_id')) {
            const [installationAri, accountId] = params as [string, string];
                        const approver = state.approvers.get(`${installationAri}:${accountId}`);
            const exists = approver !== undefined && !approver.revoked;

            return {
              rows: exists ? [{ account_id: accountId }] : [],
            };
          }

          if (normalized.startsWith('SELECT installation_ari')) {
            const [installationAri] = params as [string];

            return {
              rows: [...state.approvers.values()]
                .filter((item) => item.installationAri === installationAri)
                .map((item) => ({
                  installation_ari: item.installationAri,
                  account_id: item.accountId,
                  granted_by: item.grantedBy,
                  granted_at_ms: item.grantedAtMs,
                })),
            };
          }

          throw new Error(`Unexpected SQL: ${normalized}`);
        },
      };
    },
  },
}));

import {
  grantOperationalApprover,
  isOperationalApprover,
  listOperationalApprovers,
  applyLegacyApproverMigration,
} from '../operational-approver-repository';

describe('operational approver repository', () => {
  beforeEach(() => {
    state.approvers.clear();
    state.legacyApprovers.clear();
    state.claims.clear();
    state.auditEvents.clear();
  });

  it('grants an operational approver to an installation', async () => {
    await grantOperationalApprover('ari:installation:1', 'user-1', 'admin-1');

    expect(await isOperationalApprover('ari:installation:1', 'user-1')).toBe(true);
  });

    it('does not reactivate a revoked operational approver through an ordinary grant', async () => {
    await grantOperationalApprover(
      'ari:installation:1',
      'user-1',
      'admin-1',
    );

    // Revoke the grant directly in the mocked database.
    const approver = state.approvers.get('ari:installation:1:user-1');
    expect(approver).toBeDefined();

    if (approver) {
      approver.revoked = true;
    }

    await expect(
      grantOperationalApprover(
        'ari:installation:1',
        'user-1',
        'admin-2',
      ),
    ).rejects.toThrow();

    expect(
      await isOperationalApprover('ari:installation:1', 'user-1'),
    ).toBe(false);
  });

  it('rejects blank installation identifiers when granting', async () => {
    await expect(
      grantOperationalApprover(' ', 'user-1', 'admin-1'),
    ).rejects.toThrow(
      'Installation, approver, and granting administrator IDs are required.',
    );
  });

  it('rejects blank account IDs when granting', async () => {
    await expect(
      grantOperationalApprover('ari:installation:1', ' ', 'admin-1'),
    ).rejects.toThrow(
      'Installation, approver, and granting administrator IDs are required.',
    );
  });

  it('rejects blank granting administrator IDs', async () => {
    await expect(
      grantOperationalApprover('ari:installation:1', 'user-1', ' '),
    ).rejects.toThrow(
      'Installation, approver, and granting administrator IDs are required.',
    );
  });

  it('returns false for unknown approvers', async () => {
    expect(await isOperationalApprover('ari:installation:1', 'unknown')).toBe(false);
  });

  it('does not authorize an approver from another installation', async () => {
    await grantOperationalApprover('ari:installation:1', 'user-1', 'admin-1');

    expect(await isOperationalApprover('ari:installation:2', 'user-1')).toBe(false);
  });

  it('lists only approvers belonging to the requested installation', async () => {
    await grantOperationalApprover('ari:installation:1', 'user-1', 'admin-1');
    await grantOperationalApprover('ari:installation:2', 'user-2', 'admin-2');

    const result = await listOperationalApprovers('ari:installation:1');

    expect(result).toHaveLength(1);
    expect(result[0].accountId).toBe('user-1');
    expect(result[0].installationAri).toBe('ari:installation:1');
  });

  it('rejects listing approvers without an installation identifier', async () => {
    await expect(listOperationalApprovers(' ')).rejects.toThrow(
      'Installation identifier is required.',
    );
  });

  it('migrates an active legacy approver to the current installation', async () => {
    state.legacyApprovers.set('user-1', {
      grantedBy: 'admin-1',
      revoked: false,
    });

    await applyLegacyApproverMigration('ari:installation:1', 'user-1');

    expect(await isOperationalApprover('ari:installation:1', 'user-1')).toBe(true);
    expect(state.legacyApprovers.get('user-1')?.revoked).toBe(true);
    expect(state.claims.get('user-1')).toBe('ari:installation:1');
  });

  it('allows a completed migration to be retried safely', async () => {
    state.legacyApprovers.set('user-1', {
      grantedBy: 'admin-1',
      revoked: false,
    });

    await applyLegacyApproverMigration('ari:installation:1', 'user-1');
    await applyLegacyApproverMigration('ari:installation:1', 'user-1');

    expect(await isOperationalApprover('ari:installation:1', 'user-1')).toBe(true);
  });

    it('revokes the legacy grant when retrying after an interrupted migration', async () => {
    state.legacyApprovers.set('user-1', {
      grantedBy: 'admin-1',
      revoked: false,
    });

    // Simulate an interrupted migration: claim and new grant already exist.
    state.claims.set('user-1', 'ari:installation:1');
    await grantOperationalApprover(
      'ari:installation:1',
      'user-1',
      'admin-1',
    );

    await applyLegacyApproverMigration('ari:installation:1', 'user-1');

    expect(await isOperationalApprover('ari:installation:1', 'user-1')).toBe(true);
    expect(state.legacyApprovers.get('user-1')?.revoked).toBe(true);
  });

  it('rejects migration by another installation', async () => {
    state.legacyApprovers.set('user-1', {
      grantedBy: 'admin-1',
      revoked: false,
    });

    await applyLegacyApproverMigration('ari:installation:1', 'user-1');

    await expect(
      applyLegacyApproverMigration('ari:installation:2', 'user-1'),
    ).rejects.toThrow(
      'This legacy approver grant was claimed by another installation.',
    );
  });

  it('rejects accounts without an active legacy grant', async () => {
    await expect(
      applyLegacyApproverMigration('ari:installation:1', 'user-1'),
    ).rejects.toThrow(
      'No active legacy approver grant exists for this account.',
    );
  });

  it('rejects invalid migration identities', async () => {
    await expect(
      applyLegacyApproverMigration('', 'user-1'),
    ).rejects.toThrow('A verified installation identifier is required.');

    await expect(
      applyLegacyApproverMigration('ari:installation:1', 'unknown-actor'),
    ).rejects.toThrow('A verified user identity is required.');
  });

});
