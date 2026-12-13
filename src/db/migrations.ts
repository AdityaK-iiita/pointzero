import { Queue } from '@forge/events';
import { migrationRunner } from '@forge/sql';

const CREATE_PLANS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_plans (
  id VARCHAR(36) PRIMARY KEY,
  project_key VARCHAR(32) NOT NULL,
  plan_slug VARCHAR(64) NOT NULL,
  name VARCHAR(255) NOT NULL,
  window_minutes INT NOT NULL,
  rto_minutes INT NOT NULL,
  status VARCHAR(32) NOT NULL,
  started_at_ms BIGINT NULL,
  aborted_at_ms BIGINT NULL,
  completed_at_ms BIGINT NULL,
  updated_at_ms BIGINT NOT NULL,
  UNIQUE INDEX idx_project_slug (project_key, plan_slug)
)`;

const CREATE_EXECUTION_EVENTS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_execution_events (
  id VARCHAR(36) PRIMARY KEY,
  plan_id VARCHAR(36) NOT NULL,
  idempotency_key VARCHAR(128) NOT NULL,
  event_type VARCHAR(48) NOT NULL,
  issue_key VARCHAR(32) NULL,
  actor_account_id VARCHAR(128) NOT NULL,
  sim_minute_offset INT NOT NULL,
  payload_json TEXT NOT NULL,
  prev_hash VARCHAR(64) NOT NULL,
  entry_hash VARCHAR(64) NOT NULL,
  created_at_ms BIGINT NOT NULL,
  INDEX idx_plan_time (plan_id, created_at_ms),
  UNIQUE INDEX idx_idem (idempotency_key)
)`;

const CREATE_TASK_ACTUALS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_task_actuals (
  plan_id VARCHAR(36) NOT NULL,
  issue_key VARCHAR(32) NOT NULL,
  actual_start_min INT NULL,
  actual_end_min INT NULL,
  reported_slip_min INT NOT NULL DEFAULT 0,
  updated_at_ms BIGINT NOT NULL,
  PRIMARY KEY (plan_id, issue_key)
)`;

const ADD_UNIQUE_PLAN_PREV_HASH_INDEX = `
ALTER TABLE pz_execution_events
ADD UNIQUE INDEX idx_plan_prev_hash (plan_id, prev_hash)`;

const dbMigrations = migrationRunner
  .enqueue('v001_create_pz_plans', CREATE_PLANS_TABLE)
  .enqueue('v002_create_pz_execution_events', CREATE_EXECUTION_EVENTS_TABLE)
  .enqueue('v003_create_pz_task_actuals', CREATE_TASK_ACTUALS_TABLE)
  .enqueue('v004_execution_events_unique_prev_hash', ADD_UNIQUE_PLAN_PREV_HASH_INDEX);

const migrationQueue = new Queue({ key: 'pz-migrations' });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const enqueueMigrations = async (): Promise<void> => {
  const { jobId } = await migrationQueue.push({
    body: { triggeredAt: Date.now() },
  });
  console.log('[PointZero] Enqueued Forge SQL migration job:', jobId);
};

export const applyMigrationsWithRetry = async (maxAttempts = 3): Promise<string[]> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const applied = await dbMigrations.run();
      console.log('[PointZero] Forge SQL migrations applied:', applied);
      return applied;
    } catch (err) {
      lastError = err;
      console.warn(`[PointZero] Migration attempt ${attempt} failed:`, err);
      if (attempt < maxAttempts) {
        await sleep(60_000);
      }
    }
  }
  throw lastError;
};

let coldStartMigrationPromise: Promise<string[]> | null = null;

/**
 * Runs pending Forge SQL migrations once per cold-start runtime container.
 * Resets on failure so subsequent invocations can retry cleanly.
 */
export const ensureMigrationsOnce = async (): Promise<string[]> => {
  if (!coldStartMigrationPromise) {
    coldStartMigrationPromise = applyMigrationsWithRetry(1).catch((err) => {
      coldStartMigrationPromise = null;
      throw err;
    });
  }
  return coldStartMigrationPromise;
};

export const runMigrations = async (): Promise<void> => {
  await applyMigrationsWithRetry();
};
