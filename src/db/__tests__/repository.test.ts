import { beforeEach, describe, expect, it, vi } from 'vitest';

interface StoredEvent {
  id: string;
  plan_id: string;
  idempotency_key: string;
  event_type: string;
  issue_key: string | null;
  actor_account_id: string;
  sim_minute_offset: number;
  payload_json: string;
  prev_hash: string;
  entry_hash: string;
  created_at_ms: string;
}

const storedEvents: StoredEvent[] = [];
const storedPlans: Array<Record<string, unknown>> = [];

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
          const normalized = query.replace(/\s+/g, ' ').trim();

          if (normalized.startsWith('SELECT * FROM pz_execution_events WHERE idempotency_key = ?')) {
            const [key] = bound as [string];
            return { rows: storedEvents.filter((e) => e.idempotency_key === key).slice(0, 1) };
          }

          if (normalized.startsWith('SELECT entry_hash, created_at_ms FROM pz_execution_events WHERE plan_id = ?')) {
            await new Promise((r) => setTimeout(r, 5));
            const [planId] = bound as [string];
            const matching = storedEvents
              .filter((e) => e.plan_id === planId)
              .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms));
            return {
              rows: matching.length
                ? [{ entry_hash: matching[0].entry_hash, created_at_ms: matching[0].created_at_ms }]
                : [],
            };
          }

          if (normalized.startsWith('INSERT INTO pz_execution_events')) {
            const [
              id,
              plan_id,
              idempotency_key,
              event_type,
              issue_key,
              actor_account_id,
              sim_minute_offset,
              payload_json,
              prev_hash,
              entry_hash,
              created_at_ms,
            ] = bound as [
              string,
              string,
              string,
              string,
              string | null,
              string,
              number,
              string,
              string,
              string,
              string,
            ];

            if (storedEvents.some((e) => e.idempotency_key === idempotency_key)) {
              const err = new Error(`Duplicate entry '${idempotency_key}' for key 'idx_idem'`) as Error & {
                code?: string;
                errno?: number;
              };
              err.code = 'ER_DUP_ENTRY';
              err.errno = 1062;
              throw err;
            }

            if (storedEvents.some((e) => e.plan_id === plan_id && e.prev_hash === prev_hash)) {
              const err = new Error(
                `Duplicate entry '${plan_id}-${prev_hash}' for key 'idx_plan_prev_hash'`
              ) as Error & { code?: string; errno?: number };
              err.code = 'ER_DUP_ENTRY';
              err.errno = 1062;
              throw err;
            }

            storedEvents.push({
              id,
              plan_id,
              idempotency_key,
              event_type,
              issue_key,
              actor_account_id,
              sim_minute_offset,
              payload_json,
              prev_hash,
              entry_hash,
              created_at_ms,
            });
            return { rows: [] };
          }

          if (
            normalized.startsWith(
              'SELECT * FROM pz_execution_events WHERE plan_id = ? AND event_type IN ('
            )
          ) {
            const [planId] = bound as [string];
            const lifecycleTypes = new Set([
              'LIVE_CUTOVER_STARTED',
              'LIVE_CUTOVER_STOPPED',
              'PLAN_RESET',
              'RESET_EXECUTION',
              'EXECUTION_RESET',
            ]);
            const matching = storedEvents
              .filter((e) => e.plan_id === planId && lifecycleTypes.has(e.event_type))
              .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms));
            return { rows: matching.slice(0, 1) };
          }

          if (
            normalized.startsWith(
              'SELECT * FROM pz_execution_events WHERE plan_id = ? AND created_at_ms > ? ORDER BY created_at_ms ASC LIMIT '
            )
          ) {
            const [planId, cursor] = bound as [string, string];
            const limit = Number(normalized.split('LIMIT ')[1]);
            const matching = storedEvents
              .filter((e) => e.plan_id === planId && Number(e.created_at_ms) > Number(cursor))
              .sort((a, b) => Number(a.created_at_ms) - Number(b.created_at_ms))
              .slice(0, limit);
            return { rows: matching };
          }

          if (
            normalized.startsWith(
              'SELECT * FROM pz_execution_events WHERE plan_id = ? ORDER BY created_at_ms DESC LIMIT '
            )
          ) {
            const [planId] = bound as [string];
            const limit = Number(normalized.split('LIMIT ')[1]);
            const matching = storedEvents
              .filter((e) => e.plan_id === planId)
              .sort((a, b) => Number(b.created_at_ms) - Number(a.created_at_ms))
              .slice(0, limit);
            return { rows: matching };
          }

          if (normalized.startsWith('INSERT INTO pz_plans')) {
            const hasInst = normalized.includes('installation_ari');
            const [id, project_key, plan_slug, name, window_minutes, rto_minutes, status, updated_at_ms, installation_ari] = bound as unknown[];
            storedPlans.push({
              id,
              project_key,
              plan_slug,
              name,
              window_minutes,
              rto_minutes,
              status,
              started_at_ms: null,
              aborted_at_ms: null,
              completed_at_ms: null,
              updated_at_ms,
              installation_ari: hasInst ? installation_ari : null,
            });
            return { rows: [] };
          }

          if (normalized.startsWith('SELECT * FROM pz_plans WHERE project_key = ? AND plan_slug = ?')) {
            const [proj, slug, inst] = bound as [string, string, string?];
            return {
              rows: storedPlans.filter(
                (p) =>
                  p.project_key === proj &&
                  p.plan_slug === slug &&
                  (!inst || !p.installation_ari || p.installation_ari === inst)
              ),
            };
          }

          if (normalized.startsWith('SELECT * FROM pz_plans WHERE id = ?')) {
            const [id, inst] = bound as [string, string?];
            return {
              rows: storedPlans.filter(
                (p) =>
                  p.id === id &&
                  (!inst || !p.installation_ari || p.installation_ari === inst)
              ),
            };
          }

          if (normalized.startsWith('SELECT * FROM pz_plans WHERE project_key = ?')) {
            const [proj, inst] = bound as [string, string?];
            return {
              rows: storedPlans.filter(
                (p) =>
                  p.project_key === proj &&
                  (!inst || !p.installation_ari || p.installation_ari === inst)
              ),
            };
          }

          if (normalized.startsWith('SELECT * FROM pz_plans')) {
            const [inst] = bound as [string?];
            return {
              rows: storedPlans.filter(
                (p) => !inst || !p.installation_ari || p.installation_ari === inst
              ),
            };
          }

          throw new Error(`Unexpected SQL in test mock: ${normalized}`);
        },
      };
    },
  },
}));

import { createHash } from 'crypto';
import {
  appendExecutionEvent,
  getLiveSessionState,
  getPlanById,
  listExecutionEvents,
  listPlans,
  upsertPlanHeader,
  verifyExecutionChain,
} from '../repository';

describe('Forge SQL SHA-256 execution chain integrity & pagination', () => {
  beforeEach(() => {
    storedEvents.length = 0;
    storedPlans.length = 0;
    vi.restoreAllMocks();
  });

  it('resolves concurrent war-room writes into a single unbroken SHA-256 chain', async () => {
    const results = await Promise.all([
      appendExecutionEvent({
        planId: 'plan-1',
        idempotencyKey: 'idem-1',
        eventType: 'TASK_STARTED',
        issueKey: 'PZ-1',
        actorAccountId: 'acct-a',
        simMinuteOffset: 10,
        payload: { step: 1 },
      }),
      appendExecutionEvent({
        planId: 'plan-1',
        idempotencyKey: 'idem-2',
        eventType: 'TASK_SLIP_RECORDED',
        issueKey: 'PZ-2',
        actorAccountId: 'acct-b',
        simMinuteOffset: 15,
        payload: { slip: 10 },
      }),
      appendExecutionEvent({
        planId: 'plan-1',
        idempotencyKey: 'idem-3',
        eventType: 'OWNER_REASSIGNED',
        issueKey: 'PZ-3',
        actorAccountId: 'acct-c',
        simMinuteOffset: 20,
        payload: { owner: 'devon' },
      }),
      appendExecutionEvent({
        planId: 'plan-1',
        idempotencyKey: 'idem-4',
        eventType: 'TASK_DONE',
        issueKey: 'PZ-1',
        actorAccountId: 'acct-a',
        simMinuteOffset: 25,
        payload: { done: true },
      }),
    ]);

    expect(results).toHaveLength(4);
    const verification = await verifyExecutionChain('plan-1');
    expect(verification.valid).toBe(true);
    expect(verification.totalEvents).toBe(4);
    expect(verification.verifiedCount).toBe(4);
    expect(verification.brokenAtEventId).toBeNull();
  });

  it('returns the persisted event on duplicate idempotencyKey without forking', async () => {
    const first = await appendExecutionEvent({
      planId: 'plan-2',
      idempotencyKey: 'same-key',
      eventType: 'LIVE_CUTOVER_STARTED',
      actorAccountId: 'acct-a',
      simMinuteOffset: 0,
      payload: { startedAtMs: 1000 },
    });

    const replay = await appendExecutionEvent({
      planId: 'plan-2',
      idempotencyKey: 'same-key',
      eventType: 'LIVE_CUTOVER_STARTED',
      actorAccountId: 'acct-a',
      simMinuteOffset: 0,
      payload: { startedAtMs: 1000 },
    });

    expect(replay.id).toBe(first.id);
    expect(replay.entry_hash).toBe(first.entry_hash);
    expect(storedEvents).toHaveLength(1);
  });

  it('enforces strictly monotonic timestamps when Date.now() does not advance', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_700_000_000_000);

    const e1 = await appendExecutionEvent({
      planId: 'plan-3',
      idempotencyKey: 'ts-1',
      eventType: 'STEP_1',
      actorAccountId: 'acct-a',
      simMinuteOffset: 0,
      payload: {},
    });
    const e2 = await appendExecutionEvent({
      planId: 'plan-3',
      idempotencyKey: 'ts-2',
      eventType: 'STEP_2',
      actorAccountId: 'acct-a',
      simMinuteOffset: 1,
      payload: {},
    });

    expect(e2.created_at_ms).toBeGreaterThan(e1.created_at_ms);
    const verification = await verifyExecutionChain('plan-3');
    expect(verification.valid).toBe(true);
  });

  it('detects payload tampering and identifies the exact broken event ID', async () => {
    await appendExecutionEvent({
      planId: 'plan-4',
      idempotencyKey: 'ok-1',
      eventType: 'START',
      actorAccountId: 'acct-a',
      simMinuteOffset: 0,
      payload: { note: 'clean' },
    });
    const second = await appendExecutionEvent({
      planId: 'plan-4',
      idempotencyKey: 'ok-2',
      eventType: 'SLIP',
      actorAccountId: 'acct-a',
      simMinuteOffset: 15,
      payload: { slip: 10 },
    });

    const target = storedEvents.find((e) => e.id === second.id)!;
    target.payload_json = JSON.stringify({ slip: 999 });

    const verification = await verifyExecutionChain('plan-4');
    expect(verification.valid).toBe(false);
    expect(verification.brokenAtEventId).toBe(second.id);
    expect(verification.verifiedCount).toBe(1);
  });

  it('handles >500 events across listExecutionEvents (latest N), verifyExecutionChain, and getLiveSessionState', async () => {
    let prev = 'GENESIS';
    const baseTs = Date.now() - 600_000;
    for (let i = 1; i <= 520; i++) {
      const isLast = i === 520;
      const eventType = isLast ? 'LIVE_CUTOVER_STARTED' : 'TASK_PROGRESS';
      const idem = `bulk-${i}`;
      const payloadJson = JSON.stringify(
        isLast ? { startedAtMs: Date.now() - 120_000 } : { seq: i }
      );
      const entryHash = createHash('sha256')
        .update(`${prev}|${idem}|${eventType}|${payloadJson}`)
        .digest('hex');

      storedEvents.push({
        id: `evt-${i}`,
        plan_id: 'plan-large',
        idempotency_key: idem,
        event_type: eventType,
        issue_key: isLast ? null : 'PZ-1',
        actor_account_id: 'commander-1',
        sim_minute_offset: i,
        payload_json: payloadJson,
        prev_hash: prev,
        entry_hash: entryHash,
        created_at_ms: String(baseTs + i),
      });
      prev = entryHash;
    }

    const recent = await listExecutionEvents('plan-large', 10);
    expect(recent).toHaveLength(10);
    expect(recent[0].id).toBe('evt-511');
    expect(recent[9].id).toBe('evt-520');

    const verification = await verifyExecutionChain('plan-large');
    expect(verification.valid).toBe(true);
    expect(verification.totalEvents).toBe(520);
    expect(verification.verifiedCount).toBe(520);
    expect(verification.chainHead).toBe(prev);

    const live = await getLiveSessionState('plan-large');
    expect(live.active).toBe(true);
    expect(live.startedByAccountId).toBe('commander-1');
    expect(live.elapsedMinutes).toBeGreaterThanOrEqual(1);
  });

  it('isolates pz_plans queries by installationAri when provided', async () => {
    const planA = await upsertPlanHeader({
      projectKey: 'OPS',
      planSlug: 'site-a-cutover',
      name: 'Site A Cutover',
      windowMinutes: 120,
      rtoMinutes: 60,
      status: 'READY',
      installationAri: 'ari:cloud:jira::site/site-a',
    });
    const planB = await upsertPlanHeader({
      projectKey: 'OPS',
      planSlug: 'site-b-cutover',
      name: 'Site B Cutover',
      windowMinutes: 120,
      rtoMinutes: 60,
      status: 'READY',
      installationAri: 'ari:cloud:jira::site/site-b',
    });

    const listA = await listPlans('OPS', 'ari:cloud:jira::site/site-a');
    expect(listA.map((p) => p.id)).toEqual([planA.id]);

    const crossRead = await getPlanById(planB.id, 'ari:cloud:jira::site/site-a');
    expect(crossRead).toBeNull();
  });
});
