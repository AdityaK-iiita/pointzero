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
            // Yield microtask so Promise.all calls genuinely race on the same chain head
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

          if (normalized.startsWith('SELECT * FROM pz_execution_events WHERE plan_id = ? ORDER BY created_at_ms ASC')) {
            const [planId] = bound as [string];
            const matching = storedEvents
              .filter((e) => e.plan_id === planId)
              .sort((a, b) => Number(a.created_at_ms) - Number(b.created_at_ms));
            return { rows: matching };
          }

          throw new Error(`Unexpected SQL in test mock: ${normalized}`);
        },
      };
    },
  },
}));

import { appendExecutionEvent, verifyExecutionChain } from '../repository';

describe('Forge SQL SHA-256 execution chain integrity', () => {
  beforeEach(() => {
    storedEvents.length = 0;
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
});
