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

const CREATE_CORE_OPERATION_AGGREGATES_TABLE = `
CREATE TABLE IF NOT EXISTS pz_core_operation_aggregates (
  operation_id VARCHAR(128) NOT NULL,
  aggregate_version BIGINT NOT NULL,
  tasks_json LONGTEXT NOT NULL,
  recovery_paths_json LONGTEXT NOT NULL,
  prerequisite_checks_json LONGTEXT NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  PRIMARY KEY (operation_id, aggregate_version)
)`;

const CREATE_OPERATIONAL_APPROVERS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_operational_approvers (
  account_id VARCHAR(128) NOT NULL,
  granted_by VARCHAR(128) NOT NULL,
  granted_at_ms BIGINT NOT NULL,
  revoked_at_ms BIGINT NULL,
  PRIMARY KEY (account_id)
)`;

const CREATE_INSTALLATION_APPROVERS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_installation_approvers (
  installation_ari VARCHAR(255) NOT NULL,
  account_id VARCHAR(128) NOT NULL,
  granted_by VARCHAR(128) NOT NULL,
  granted_at_ms BIGINT NOT NULL,
  revoked_at_ms BIGINT NULL,
  PRIMARY KEY (installation_ari, account_id),
  INDEX idx_pz_approver_account (account_id)
)`;

const CREATE_APPROVER_MIGRATION_CLAIMS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_approver_migration_claims (
  account_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  claimed_at_ms BIGINT NOT NULL,
  PRIMARY KEY (account_id)
)`;

const CREATE_APPROVER_AUDIT_EVENTS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_approver_audit_events (
  event_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  target_account_id VARCHAR(128) NOT NULL,
  actor_account_id VARCHAR(128) NOT NULL,
  event_type VARCHAR(32) NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  recorded_at_ms BIGINT NOT NULL,
  PRIMARY KEY (event_id, event_type),
  INDEX idx_pz_approver_audit_target
    (installation_ari, target_account_id, recorded_at_ms)
)`;


const CREATE_APPROVER_REVOCATION_OPERATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_approver_revocation_operations (
  operation_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  target_account_id VARCHAR(128) NOT NULL,
  actor_account_id VARCHAR(128) NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  status VARCHAR(32) NOT NULL,
  created_at_ms BIGINT NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  failure_reason VARCHAR(1000) NULL,
  PRIMARY KEY (operation_id),
  INDEX idx_pz_revocation_installation
    (installation_ari, status, created_at_ms)
)`;

const ADD_APPROVER_REVOCATION_OPERATION_ID = `
ALTER TABLE pz_installation_approvers
ADD COLUMN IF NOT EXISTS revoked_by_operation_id VARCHAR(128) NULL`;

const ADD_OPERATION_EVENT_INSTALLATION_IDENTITY = `
ALTER TABLE pz_core_operation_events
ADD COLUMN IF NOT EXISTS installation_ari VARCHAR(255) NULL`;

const ADD_OPERATION_AGGREGATE_INSTALLATION_IDENTITY = `
ALTER TABLE pz_core_operation_aggregates
ADD COLUMN IF NOT EXISTS installation_ari VARCHAR(255) NULL`;

const CREATE_AUTHORITY_OPERATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_authority_operations (
  operation_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  operation_type VARCHAR(32) NOT NULL,
  target_account_id VARCHAR(128) NOT NULL,
  actor_account_id VARCHAR(128) NOT NULL,
  reason VARCHAR(1000) NOT NULL,
  status VARCHAR(32) NOT NULL,
  created_at_ms BIGINT NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  failure_reason VARCHAR(1000) NULL,
  PRIMARY KEY (operation_id),
  INDEX idx_pz_authority_pending
    (installation_ari, status, created_at_ms)
)`;

const CREATE_CORE_OPERATION_META_TABLE = `
CREATE TABLE IF NOT EXISTS pz_core_operation_meta (
  operation_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  last_configured_by VARCHAR(128) NULL,
  jira_project_key VARCHAR(32) NULL,
  linked_jira_keys_json TEXT NOT NULL,
  window_json TEXT NULL,
  resource_capacities_json TEXT NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  PRIMARY KEY (operation_id, installation_ari),
  INDEX idx_pz_core_meta_inst (installation_ari, updated_at_ms)
)`;

const CREATE_CORE_OPERATION_SAFETY_TABLE = `
CREATE TABLE IF NOT EXISTS pz_core_operation_safety (
  operation_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  safety_version BIGINT NOT NULL,
  requirements_json LONGTEXT NOT NULL,
  checks_json LONGTEXT NOT NULL,
  claims_json LONGTEXT NOT NULL,
  updated_by VARCHAR(128) NOT NULL,
  updated_at_ms BIGINT NOT NULL,
  PRIMARY KEY (operation_id, installation_ari, safety_version)
)`;

const CREATE_CORE_OPERATION_OBSERVATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_core_operation_observations (
  id VARCHAR(128) NOT NULL,
  operation_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  source_json TEXT NOT NULL,
  observation_json LONGTEXT NOT NULL,
  recorded_by VARCHAR(128) NOT NULL,
  recorded_at_ms BIGINT NOT NULL,
  PRIMARY KEY (id),
  INDEX idx_pz_core_obs_op (operation_id, installation_ari, recorded_at_ms)
)`;

const CREATE_CORE_OPERATION_DECISIONS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_core_operation_decisions (
  id VARCHAR(128) NOT NULL,
  operation_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  state_version BIGINT NOT NULL,
  aggregate_version BIGINT NOT NULL,
  safety_version BIGINT NOT NULL,
  assessment_json LONGTEXT NOT NULL,
  decision_json LONGTEXT NOT NULL,
  created_by VARCHAR(128) NOT NULL,
  created_at_ms BIGINT NOT NULL,
  PRIMARY KEY (id),
  INDEX idx_pz_core_dec_op (operation_id, installation_ari, created_at_ms)
)`;

const CREATE_CORE_OPERATION_AUTHORIZATIONS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_core_operation_authorizations (
  id VARCHAR(128) NOT NULL,
  operation_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  decision_id VARCHAR(128) NOT NULL,
  state_version BIGINT NOT NULL,
  aggregate_version BIGINT NOT NULL,
  safety_version BIGINT NOT NULL,
  actor_id VARCHAR(128) NOT NULL,
  authorization_json LONGTEXT NOT NULL,
  revocations_json LONGTEXT NOT NULL,
  created_at_ms BIGINT NOT NULL,
  PRIMARY KEY (id),
  INDEX idx_pz_core_auth_op (operation_id, installation_ari, created_at_ms)
)`;

const ADD_PLAN_INSTALLATION_IDENTITY = `
ALTER TABLE pz_plans
ADD COLUMN IF NOT EXISTS installation_ari VARCHAR(255) NULL`;

const ADD_EXEC_EVENT_INSTALLATION_IDENTITY = `
ALTER TABLE pz_execution_events
ADD COLUMN IF NOT EXISTS installation_ari VARCHAR(255) NULL`;

const CREATE_CORE_ASSURANCE_LEDGER_TABLE = `
CREATE TABLE IF NOT EXISTS pz_core_assurance_ledger (
  id VARCHAR(128) NOT NULL,
  operation_id VARCHAR(128) NOT NULL,
  installation_ari VARCHAR(255) NOT NULL,
  event_type VARCHAR(64) NOT NULL,
  actor_id VARCHAR(128) NOT NULL,
  operation_state_version BIGINT NOT NULL,
  payload_json LONGTEXT NOT NULL,
  prev_hash VARCHAR(64) NOT NULL,
  entry_hash VARCHAR(64) NOT NULL,
  created_at_ms BIGINT NOT NULL,
  PRIMARY KEY (id),
  UNIQUE INDEX idx_pz_core_ledger_chain (operation_id, installation_ari, prev_hash),
  INDEX idx_pz_core_ledger_op_time (operation_id, installation_ari, created_at_ms)
)`;

const dbMigrations = migrationRunner
  .enqueue('v001_create_pz_plans', CREATE_PLANS_TABLE)
  .enqueue('v002_create_pz_execution_events', CREATE_EXECUTION_EVENTS_TABLE)
  .enqueue('v003_create_pz_task_actuals', CREATE_TASK_ACTUALS_TABLE)
  .enqueue('v004_execution_events_unique_prev_hash', ADD_UNIQUE_PLAN_PREV_HASH_INDEX)
  .enqueue(
    'v005_create_pz_core_operation_events',
    `CREATE TABLE IF NOT EXISTS pz_core_operation_events (
      operation_id VARCHAR(128) NOT NULL,
      state_version BIGINT NOT NULL,
      event_id VARCHAR(128) NULL,
      operation_json LONGTEXT NOT NULL,
      transition_event_json LONGTEXT NULL,
      recorded_at_ms BIGINT NOT NULL,
      PRIMARY KEY (operation_id, state_version),
      UNIQUE INDEX idx_pz_core_event_id (event_id)
        )`
  )
  .enqueue(
    'v006_create_pz_core_operation_aggregates',
    CREATE_CORE_OPERATION_AGGREGATES_TABLE
  )
  .enqueue(
    'v007_create_pz_operational_approvers',
    CREATE_OPERATIONAL_APPROVERS_TABLE
  )

  .enqueue(
    'v008_create_pz_installation_approvers',
    CREATE_INSTALLATION_APPROVERS_TABLE
  )

  .enqueue(
    'v009_create_pz_approver_migration_claims',
    CREATE_APPROVER_MIGRATION_CLAIMS_TABLE,
  )

  .enqueue(
    'v010_create_pz_approver_audit_events',
    CREATE_APPROVER_AUDIT_EVENTS_TABLE,
  )
  .enqueue(
    'v011_create_pz_approver_revocation_operations',
    CREATE_APPROVER_REVOCATION_OPERATIONS_TABLE,
  )
  .enqueue(
    'v012_add_approver_revocation_operation_id',
    ADD_APPROVER_REVOCATION_OPERATION_ID,
  )
  .enqueue(
  'v013_create_pz_authority_operations',
  CREATE_AUTHORITY_OPERATIONS_TABLE,
  )
  .enqueue(
    'v014_add_operation_event_installation',
    ADD_OPERATION_EVENT_INSTALLATION_IDENTITY,
  )
  .enqueue(
    'v015_add_operation_aggregate_installation',
    ADD_OPERATION_AGGREGATE_INSTALLATION_IDENTITY,
  )
  .enqueue(
    'v016_create_pz_core_operation_meta',
    CREATE_CORE_OPERATION_META_TABLE,
  )
  .enqueue(
    'v017_create_pz_core_operation_safety',
    CREATE_CORE_OPERATION_SAFETY_TABLE,
  )
  .enqueue(
    'v018_create_pz_core_operation_observations',
    CREATE_CORE_OPERATION_OBSERVATIONS_TABLE,
  )
  .enqueue(
    'v019_create_pz_core_operation_decisions',
    CREATE_CORE_OPERATION_DECISIONS_TABLE,
  )
  .enqueue(
    'v020_create_pz_core_operation_authorizations',
    CREATE_CORE_OPERATION_AUTHORIZATIONS_TABLE,
  )
  .enqueue(
    'v021_add_plan_installation_identity',
    ADD_PLAN_INSTALLATION_IDENTITY,
  )
  .enqueue(
    'v022_add_exec_event_installation_identity',
    ADD_EXEC_EVENT_INSTALLATION_IDENTITY,
  )
  .enqueue(
    'v023_create_pz_core_assurance_ledger',
    CREATE_CORE_ASSURANCE_LEDGER_TABLE,
  );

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
