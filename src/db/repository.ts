import { createHash, randomUUID } from 'node:crypto';
import { sql } from '@forge/sql';

export interface PlanHeaderRow {
  id: string;
  project_key: string;
  plan_slug: string;
  name: string;
  window_minutes: number;
  rto_minutes: number;
  status: string;
  started_at_ms: number | null;
  aborted_at_ms: number | null;
  completed_at_ms: number | null;
  updated_at_ms: number;
}

export interface TaskActualRow {
  plan_id: string;
  issue_key: string;
  actual_start_min: number | null;
  actual_end_min: number | null;
  reported_slip_min: number;
  updated_at_ms: number;
}

export interface ExecutionEventRow {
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
  created_at_ms: number;
}

interface RawPlanRow {
  id: string;
  project_key: string;
  plan_slug: string;
  name: string;
  window_minutes: number;
  rto_minutes: number;
  status: string;
  started_at_ms: string | number | null;
  aborted_at_ms: string | number | null;
  completed_at_ms: string | number | null;
  updated_at_ms: string | number;
}

function normalizePlan(row: RawPlanRow): PlanHeaderRow {
  return {
    ...row,
    window_minutes: Number(row.window_minutes),
    rto_minutes: Number(row.rto_minutes),
    started_at_ms: row.started_at_ms !== null ? Number(row.started_at_ms) : null,
    aborted_at_ms: row.aborted_at_ms !== null ? Number(row.aborted_at_ms) : null,
    completed_at_ms: row.completed_at_ms !== null ? Number(row.completed_at_ms) : null,
    updated_at_ms: Number(row.updated_at_ms),
  };
}

export async function upsertPlanHeader(params: {
  projectKey: string;
  planSlug: string;
  name: string;
  windowMinutes: number;
  rtoMinutes: number;
  status: string;
  installationAri?: string;
}): Promise<PlanHeaderRow> {
  const existing = await getPlanBySlug(
    params.projectKey,
    params.planSlug,
    params.installationAri
  );
  const nowStr = String(Date.now());

  if (existing) {
    await sql
      .prepare(
        `UPDATE pz_plans
         SET name = ?, window_minutes = ?, rto_minutes = ?, status = ?, updated_at_ms = ?
         WHERE id = ?`
      )
      .bindParams(
        params.name,
        params.windowMinutes,
        params.rtoMinutes,
        params.status,
        nowStr,
        existing.id
      )
      .execute();
    return (await getPlanById(existing.id, params.installationAri))!;
  }

  const id = randomUUID();
  if (params.installationAri) {
    await sql
      .prepare(
        `INSERT INTO pz_plans
         (id, project_key, plan_slug, name, window_minutes, rto_minutes, status, started_at_ms, aborted_at_ms, completed_at_ms, updated_at_ms, installation_ari)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?, ?)`
      )
      .bindParams(
        id,
        params.projectKey,
        params.planSlug,
        params.name,
        params.windowMinutes,
        params.rtoMinutes,
        params.status,
        nowStr,
        params.installationAri
      )
      .execute();
  } else {
    await sql
      .prepare(
        `INSERT INTO pz_plans
         (id, project_key, plan_slug, name, window_minutes, rto_minutes, status, started_at_ms, aborted_at_ms, completed_at_ms, updated_at_ms)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, ?)`
      )
      .bindParams(
        id,
        params.projectKey,
        params.planSlug,
        params.name,
        params.windowMinutes,
        params.rtoMinutes,
        params.status,
        nowStr
      )
      .execute();
  }

  return (await getPlanById(id, params.installationAri))!;
}

export async function getPlanById(
  id: string,
  installationAri?: string
): Promise<PlanHeaderRow | null> {
  const res = installationAri
    ? await sql
        .prepare<RawPlanRow>(
          `SELECT * FROM pz_plans WHERE id = ? AND (installation_ari = ? OR installation_ari IS NULL OR installation_ari = '')`
        )
        .bindParams(id, installationAri)
        .execute()
    : await sql
        .prepare<RawPlanRow>(`SELECT * FROM pz_plans WHERE id = ?`)
        .bindParams(id)
        .execute();
  return res.rows[0] ? normalizePlan(res.rows[0]) : null;
}

export async function getPlanBySlug(
  projectKey: string,
  planSlug: string,
  installationAri?: string
): Promise<PlanHeaderRow | null> {
  const res = installationAri
    ? await sql
        .prepare<RawPlanRow>(
          `SELECT * FROM pz_plans WHERE project_key = ? AND plan_slug = ? AND (installation_ari = ? OR installation_ari IS NULL OR installation_ari = '')`
        )
        .bindParams(projectKey, planSlug, installationAri)
        .execute()
    : await sql
        .prepare<RawPlanRow>(
          `SELECT * FROM pz_plans WHERE project_key = ? AND plan_slug = ?`
        )
        .bindParams(projectKey, planSlug)
        .execute();
  return res.rows[0] ? normalizePlan(res.rows[0]) : null;
}

export async function listPlans(
  projectKey?: string,
  installationAri?: string
): Promise<PlanHeaderRow[]> {
  if (projectKey && installationAri) {
    const res = await sql
      .prepare<RawPlanRow>(
        `SELECT * FROM pz_plans WHERE project_key = ? AND (installation_ari = ? OR installation_ari IS NULL OR installation_ari = '') ORDER BY updated_at_ms DESC`
      )
      .bindParams(projectKey, installationAri)
      .execute();
    return res.rows.map(normalizePlan);
  }
  if (projectKey) {
    const res = await sql
      .prepare<RawPlanRow>(
        `SELECT * FROM pz_plans WHERE project_key = ? ORDER BY updated_at_ms DESC`
      )
      .bindParams(projectKey)
      .execute();
    return res.rows.map(normalizePlan);
  }
  if (installationAri) {
    const res = await sql
      .prepare<RawPlanRow>(
        `SELECT * FROM pz_plans WHERE (installation_ari = ? OR installation_ari IS NULL OR installation_ari = '') ORDER BY updated_at_ms DESC`
      )
      .bindParams(installationAri)
      .execute();
    return res.rows.map(normalizePlan);
  }

  const res = await sql
    .prepare<RawPlanRow>(`SELECT * FROM pz_plans ORDER BY updated_at_ms DESC`)
    .execute();
  return res.rows.map(normalizePlan);
}

export async function updatePlanLifecycle(
  planId: string,
  patch: {
    status?: string;
    startedAtMs?: number | null;
    abortedAtMs?: number | null;
    completedAtMs?: number | null;
  }
): Promise<void> {
  const current = await getPlanById(planId);
  if (!current) return;

  const nextStatus = patch.status ?? current.status;
  const nextStarted =
    patch.startedAtMs !== undefined ? patch.startedAtMs : current.started_at_ms;
  const nextAborted =
    patch.abortedAtMs !== undefined ? patch.abortedAtMs : current.aborted_at_ms;
  const nextCompleted =
    patch.completedAtMs !== undefined ? patch.completedAtMs : current.completed_at_ms;

  await sql
    .prepare(
      `UPDATE pz_plans
       SET status = ?, started_at_ms = ?, aborted_at_ms = ?, completed_at_ms = ?, updated_at_ms = ?
       WHERE id = ?`
    )
    .bindParams(
      nextStatus,
      nextStarted !== null ? String(nextStarted) : null,
      nextAborted !== null ? String(nextAborted) : null,
      nextCompleted !== null ? String(nextCompleted) : null,
      String(Date.now()),
      planId
    )
    .execute();
}

export type TaskActualMap = Map<string, TaskActualRow>;

export async function getTaskActualsMap(
  planId: string
): Promise<TaskActualMap> {
  const res = await sql
    .prepare<{
      plan_id: string;
      issue_key: string;
      actual_start_min: number | null;
      actual_end_min: number | null;
      reported_slip_min: number;
      updated_at_ms: string | number;
    }>(`SELECT * FROM pz_task_actuals WHERE plan_id = ?`)
    .bindParams(planId)
    .execute();

  const map = new Map<string, TaskActualRow>();
  for (const r of res.rows) {
    map.set(r.issue_key, {
      plan_id: r.plan_id,
      issue_key: r.issue_key,
      actual_start_min: r.actual_start_min !== null ? Number(r.actual_start_min) : null,
      actual_end_min: r.actual_end_min !== null ? Number(r.actual_end_min) : null,
      reported_slip_min: Number(r.reported_slip_min ?? 0),
      updated_at_ms: Number(r.updated_at_ms),
    });
  }
  return map;
}

export async function upsertTaskActual(
  planId: string,
  issueKey: string,
  patch: {
    actualStartMin?: number | null;
    actualEndMin?: number | null;
    reportedSlipMin?: number;
  }
): Promise<void> {
  const existingMap = await getTaskActualsMap(planId);
  const existing = existingMap.get(issueKey);
  const nowStr = String(Date.now());

  const startVal =
    patch.actualStartMin !== undefined
      ? patch.actualStartMin
      : (existing?.actual_start_min ?? null);
  const endVal =
    patch.actualEndMin !== undefined
      ? patch.actualEndMin
      : (existing?.actual_end_min ?? null);
  const slipVal =
    patch.reportedSlipMin !== undefined
      ? patch.reportedSlipMin
      : (existing?.reported_slip_min ?? 0);

  if (existing) {
    await sql
      .prepare(
        `UPDATE pz_task_actuals
         SET actual_start_min = ?, actual_end_min = ?, reported_slip_min = ?, updated_at_ms = ?
         WHERE plan_id = ? AND issue_key = ?`
      )
      .bindParams(startVal, endVal, slipVal, nowStr, planId, issueKey)
      .execute();
    return;
  }

  await sql
    .prepare(
      `INSERT INTO pz_task_actuals
       (plan_id, issue_key, actual_start_min, actual_end_min, reported_slip_min, updated_at_ms)
       VALUES (?, ?, ?, ?, ?, ?)`
    )
    .bindParams(planId, issueKey, startVal, endVal, slipVal, nowStr)
    .execute();
}

export async function clearTaskActuals(planId: string): Promise<void> {
  await sql
    .prepare(`DELETE FROM pz_task_actuals WHERE plan_id = ?`)
    .bindParams(planId)
    .execute();
}

const sleepChainRetry = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));

function isDuplicateKeyError(err: unknown): boolean {
  const visited = new Set<unknown>();
  let current: unknown = err;
  while (current && typeof current === 'object' && !visited.has(current)) {
    visited.add(current);
    const rec = current as {
      code?: unknown;
      errno?: unknown;
      message?: unknown;
      cause?: unknown;
    };
    const code = String(rec.code ?? '').toUpperCase();
    const msg = String(rec.message ?? '').toLowerCase();
    if (
      code === 'ER_DUP_ENTRY' ||
      rec.errno === 1062 ||
      msg.includes('duplicate entry') ||
      msg.includes('er_dup_entry') ||
      msg.includes('unique constraint') ||
      msg.includes('1062')
    ) {
      return true;
    }
    current = rec.cause;
  }
  return false;
}

async function getExecutionEventByIdempotencyKey(
  idempotencyKey: string
): Promise<ExecutionEventRow | null> {
  const existing = await sql
    .prepare<
      Omit<ExecutionEventRow, 'created_at_ms' | 'sim_minute_offset'> & {
        created_at_ms: string | number;
        sim_minute_offset: number;
      }
    >(
      `SELECT * FROM pz_execution_events WHERE idempotency_key = ? LIMIT 1`
    )
    .bindParams(idempotencyKey)
    .execute();

  const row = existing.rows[0];
  if (!row) return null;
  return {
    ...row,
    sim_minute_offset: Number(row.sim_minute_offset),
    created_at_ms: Number(row.created_at_ms),
  };
}

export async function appendExecutionEvent(params: {
  planId: string;
  idempotencyKey: string;
  eventType: string;
  issueKey?: string | null;
  actorAccountId: string;
  simMinuteOffset: number;
  payload: Record<string, unknown>;
}): Promise<ExecutionEventRow> {
  const existing = await getExecutionEventByIdempotencyKey(params.idempotencyKey);
  if (existing) {
    return existing;
  }

  const payloadJson = JSON.stringify(params.payload);
  const maxAttempts = 6;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const latest = await sql
      .prepare<{ entry_hash: string; created_at_ms: string | number }>(
        `SELECT entry_hash, created_at_ms FROM pz_execution_events WHERE plan_id = ? ORDER BY created_at_ms DESC LIMIT 1`
      )
      .bindParams(params.planId)
      .execute();

    const latestRow = latest.rows[0];
    const prevHash = latestRow?.entry_hash ?? 'GENESIS';
    const lastTs = latestRow ? Number(latestRow.created_at_ms) : 0;
    const createdAtMs = Math.max(Date.now(), lastTs + 1);

    const entryHash = createHash('sha256')
      .update(`${prevHash}|${params.idempotencyKey}|${params.eventType}|${payloadJson}`)
      .digest('hex');

    const id = randomUUID();

    try {
      await sql
        .prepare(
          `INSERT INTO pz_execution_events
           (id, plan_id, idempotency_key, event_type, issue_key, actor_account_id, sim_minute_offset, payload_json, prev_hash, entry_hash, created_at_ms)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bindParams(
          id,
          params.planId,
          params.idempotencyKey,
          params.eventType,
          params.issueKey ?? null,
          params.actorAccountId,
          params.simMinuteOffset,
          payloadJson,
          prevHash,
          entryHash,
          String(createdAtMs)
        )
        .execute();

      return {
        id,
        plan_id: params.planId,
        idempotency_key: params.idempotencyKey,
        event_type: params.eventType,
        issue_key: params.issueKey ?? null,
        actor_account_id: params.actorAccountId,
        sim_minute_offset: params.simMinuteOffset,
        payload_json: payloadJson,
        prev_hash: prevHash,
        entry_hash: entryHash,
        created_at_ms: createdAtMs,
      };
    } catch (err) {
      if (!isDuplicateKeyError(err)) {
        throw err;
      }

      const duplicateIdem = await getExecutionEventByIdempotencyKey(params.idempotencyKey);
      if (duplicateIdem) {
        return duplicateIdem;
      }

      if (attempt < maxAttempts) {
        await sleepChainRetry(20 + Math.floor(Math.random() * 60));
        continue;
      }
      throw new Error(
        `Failed to append execution event after ${maxAttempts} concurrent chain retries.`
      );
    }
  }

  throw new Error('Failed to append execution event.');
}

type RawExecutionEventRow = Omit<
  ExecutionEventRow,
  'created_at_ms' | 'sim_minute_offset'
> & {
  created_at_ms: string | number;
  sim_minute_offset: number;
};

function mapExecutionEventRow(r: RawExecutionEventRow): ExecutionEventRow {
  return {
    ...r,
    sim_minute_offset: Number(r.sim_minute_offset),
    created_at_ms: Number(r.created_at_ms),
  };
}

/**
 * Returns the most recent `limit` execution events in chronological order (oldest -> newest).
 */
export async function listExecutionEvents(
  planId: string,
  limit = 100
): Promise<ExecutionEventRow[]> {
  const safeLimit = Math.max(1, Math.min(500, Math.floor(Number(limit) || 100)));
  const res = await sql
    .prepare<RawExecutionEventRow>(
      `SELECT * FROM pz_execution_events WHERE plan_id = ? ORDER BY created_at_ms DESC LIMIT ${safeLimit}`
    )
    .bindParams(planId)
    .execute();

  return res.rows.map(mapExecutionEventRow).reverse();
}

/**
 * Paginates across all execution events for a plan using strictly monotonic created_at_ms.
 */
export async function listAllExecutionEvents(
  planId: string,
  pageSize = 500
): Promise<ExecutionEventRow[]> {
  const safePageSize = Math.max(50, Math.min(500, Math.floor(Number(pageSize) || 500)));
  const allRows: ExecutionEventRow[] = [];
  let cursorMs = -1;

  for (let page = 0; page < 100; page++) {
    const res = await sql
      .prepare<RawExecutionEventRow>(
        `SELECT * FROM pz_execution_events WHERE plan_id = ? AND created_at_ms > ? ORDER BY created_at_ms ASC LIMIT ${safePageSize}`
      )
      .bindParams(planId, String(cursorMs))
      .execute();

    if (res.rows.length === 0) break;
    const mapped = res.rows.map(mapExecutionEventRow);
    allRows.push(...mapped);
    cursorMs = mapped[mapped.length - 1].created_at_ms;
    if (res.rows.length < safePageSize) break;
  }

  return allRows;
}

export interface VerifiedEventEntry {
  id: string;
  event_type: string;
  issue_key: string | null;
  actor_account_id: string;
  sim_minute_offset: number;
  payload_json: string;
  prev_hash: string;
  entry_hash: string;
  created_at_ms: number;
  valid: boolean;
}

export interface ChainVerificationResult {
  valid: boolean;
  totalEvents: number;
  verifiedCount: number;
  brokenAtEventId: string | null;
  chainHead: string;
  events: VerifiedEventEntry[];
}

export async function verifyExecutionChain(
  planId: string
): Promise<ChainVerificationResult> {
  const rows = await listAllExecutionEvents(planId, 500);
  let expectedPrev = 'GENESIS';
  let chainValid = true;
  let verifiedCount = 0;
  let brokenAtEventId: string | null = null;

  const verifiedEvents: VerifiedEventEntry[] = rows.map((row) => {
    const recomputed = createHash('sha256')
      .update(
        `${row.prev_hash}|${row.idempotency_key}|${row.event_type}|${row.payload_json}`
      )
      .digest('hex');

    const linkOk =
      row.prev_hash === expectedPrev && recomputed === row.entry_hash;

    if (linkOk) {
      verifiedCount++;
    } else if (chainValid) {
      chainValid = false;
      brokenAtEventId = row.id;
    }

    expectedPrev = row.entry_hash;

    return {
      id: row.id,
      event_type: row.event_type,
      issue_key: row.issue_key,
      actor_account_id: row.actor_account_id,
      sim_minute_offset: row.sim_minute_offset,
      payload_json: row.payload_json,
      prev_hash: row.prev_hash,
      entry_hash: row.entry_hash,
      created_at_ms: row.created_at_ms,
      valid: linkOk,
    };
  });

  const chainHead =
    rows.length > 0 ? rows[rows.length - 1].entry_hash : 'GENESIS';

  return {
    valid: chainValid,
    totalEvents: rows.length,
    verifiedCount,
    brokenAtEventId,
    chainHead,
    events: verifiedEvents,
  };
}

export interface LiveSessionState {
  active: boolean;
  startedAtMs: number | null;
  elapsedMinutes: number;
  startedByAccountId: string | null;
}

const LIVE_STOP_EVENTS = new Set([
  'LIVE_CUTOVER_STOPPED',
  'PLAN_RESET',
  'RESET_EXECUTION',
  'EXECUTION_RESET',
]);

export async function getLiveSessionState(
  planId: string
): Promise<LiveSessionState> {
  const res = await sql
    .prepare<RawExecutionEventRow>(
      `SELECT * FROM pz_execution_events
       WHERE plan_id = ?
         AND event_type IN ('LIVE_CUTOVER_STARTED', 'LIVE_CUTOVER_STOPPED', 'PLAN_RESET', 'RESET_EXECUTION', 'EXECUTION_RESET')
       ORDER BY created_at_ms DESC
       LIMIT 1`
    )
    .bindParams(planId)
    .execute();

  const latest = res.rows[0] ? mapExecutionEventRow(res.rows[0]) : null;
  if (latest && latest.event_type === 'LIVE_CUTOVER_STARTED') {
    let startedAtMs = latest.created_at_ms;
    try {
      const parsed = JSON.parse(latest.payload_json) as { startedAtMs?: number };
      if (typeof parsed.startedAtMs === 'number') {
        startedAtMs = parsed.startedAtMs;
      }
    } catch {
      // Fallback to latest.created_at_ms
    }
    const elapsedMinutes = Math.max(
      0,
      Math.floor((Date.now() - startedAtMs) / 60000)
    );
    return {
      active: true,
      startedAtMs,
      elapsedMinutes,
      startedByAccountId: latest.actor_account_id,
    };
  }

  if (latest && LIVE_STOP_EVENTS.has(latest.event_type)) {
    return {
      active: false,
      startedAtMs: null,
      elapsedMinutes: 0,
      startedByAccountId: null,
    };
  }

  return {
    active: false,
    startedAtMs: null,
    elapsedMinutes: 0,
    startedByAccountId: null,
  };
}