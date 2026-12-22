import { Queue } from '@forge/events';
import { migrationRunner, sql } from '@forge/sql';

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

const CREATE_CORE_OPERATION_EVENTS_TABLE = `
CREATE TABLE IF NOT EXISTS pz_core_operation_events (
      operation_id VARCHAR(128) NOT NULL,
      state_version BIGINT NOT NULL,
      event_id VARCHAR(128) NULL,
      operation_json LONGTEXT NOT NULL,
      transition_event_json LONGTEXT NULL,
      recorded_at_ms BIGINT NOT NULL,
      PRIMARY KEY (operation_id, state_version),
      UNIQUE INDEX idx_pz_core_event_id (event_id)
        )`;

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

interface MigrationStepSpec {
  name: string;
  statement: string;
  createsTable?: string;
  addsColumn?: { table: string; column: string };
  addsIndex?: { table: string; index: string };
}

export const MIGRATION_STEP_SPECS: readonly MigrationStepSpec[] = [
  { name: 'v001_create_pz_plans', statement: CREATE_PLANS_TABLE, createsTable: 'pz_plans' },
  {
    name: 'v002_create_pz_execution_events',
    statement: CREATE_EXECUTION_EVENTS_TABLE,
    createsTable: 'pz_execution_events',
  },
  {
    name: 'v003_create_pz_task_actuals',
    statement: CREATE_TASK_ACTUALS_TABLE,
    createsTable: 'pz_task_actuals',
  },
  {
    name: 'v004_execution_events_unique_prev_hash',
    statement: ADD_UNIQUE_PLAN_PREV_HASH_INDEX,
    addsIndex: { table: 'pz_execution_events', index: 'idx_plan_prev_hash' },
  },
  {
    name: 'v005_create_pz_core_operation_events',
    statement: CREATE_CORE_OPERATION_EVENTS_TABLE,
    createsTable: 'pz_core_operation_events',
  },
  {
    name: 'v006_create_pz_core_operation_aggregates',
    statement: CREATE_CORE_OPERATION_AGGREGATES_TABLE,
    createsTable: 'pz_core_operation_aggregates',
  },
  {
    name: 'v007_create_pz_operational_approvers',
    statement: CREATE_OPERATIONAL_APPROVERS_TABLE,
    createsTable: 'pz_operational_approvers',
  },
  {
    name: 'v008_create_pz_installation_approvers',
    statement: CREATE_INSTALLATION_APPROVERS_TABLE,
    createsTable: 'pz_installation_approvers',
  },
  {
    name: 'v009_create_pz_approver_migration_claims',
    statement: CREATE_APPROVER_MIGRATION_CLAIMS_TABLE,
    createsTable: 'pz_approver_migration_claims',
  },
  {
    name: 'v010_create_pz_approver_audit_events',
    statement: CREATE_APPROVER_AUDIT_EVENTS_TABLE,
    createsTable: 'pz_approver_audit_events',
  },
  {
    name: 'v011_create_pz_approver_revocation_operations',
    statement: CREATE_APPROVER_REVOCATION_OPERATIONS_TABLE,
    createsTable: 'pz_approver_revocation_operations',
  },
  {
    name: 'v012_add_approver_revocation_operation_id',
    statement: ADD_APPROVER_REVOCATION_OPERATION_ID,
    addsColumn: { table: 'pz_installation_approvers', column: 'revoked_by_operation_id' },
  },
  {
    name: 'v013_create_pz_authority_operations',
    statement: CREATE_AUTHORITY_OPERATIONS_TABLE,
    createsTable: 'pz_authority_operations',
  },
  {
    name: 'v014_add_operation_event_installation',
    statement: ADD_OPERATION_EVENT_INSTALLATION_IDENTITY,
    addsColumn: { table: 'pz_core_operation_events', column: 'installation_ari' },
  },
  {
    name: 'v015_add_operation_aggregate_installation',
    statement: ADD_OPERATION_AGGREGATE_INSTALLATION_IDENTITY,
    addsColumn: { table: 'pz_core_operation_aggregates', column: 'installation_ari' },
  },
  {
    name: 'v016_create_pz_core_operation_meta',
    statement: CREATE_CORE_OPERATION_META_TABLE,
    createsTable: 'pz_core_operation_meta',
  },
  {
    name: 'v017_create_pz_core_operation_safety',
    statement: CREATE_CORE_OPERATION_SAFETY_TABLE,
    createsTable: 'pz_core_operation_safety',
  },
  {
    name: 'v018_create_pz_core_operation_observations',
    statement: CREATE_CORE_OPERATION_OBSERVATIONS_TABLE,
    createsTable: 'pz_core_operation_observations',
  },
  {
    name: 'v019_create_pz_core_operation_decisions',
    statement: CREATE_CORE_OPERATION_DECISIONS_TABLE,
    createsTable: 'pz_core_operation_decisions',
  },
  {
    name: 'v020_create_pz_core_operation_authorizations',
    statement: CREATE_CORE_OPERATION_AUTHORIZATIONS_TABLE,
    createsTable: 'pz_core_operation_authorizations',
  },
  {
    name: 'v021_add_plan_installation_identity',
    statement: ADD_PLAN_INSTALLATION_IDENTITY,
    addsColumn: { table: 'pz_plans', column: 'installation_ari' },
  },
  {
    name: 'v022_add_exec_event_installation_identity',
    statement: ADD_EXEC_EVENT_INSTALLATION_IDENTITY,
    addsColumn: { table: 'pz_execution_events', column: 'installation_ari' },
  },
  {
    name: 'v023_create_pz_core_assurance_ledger',
    statement: CREATE_CORE_ASSURANCE_LEDGER_TABLE,
    createsTable: 'pz_core_assurance_ledger',
  },
];

for (const step of MIGRATION_STEP_SPECS) {
  migrationRunner.enqueue(step.name, step.statement);
}

const migrationQueue = new Queue({ key: 'pz-migrations' });

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const extractErrorDetails = (err: unknown): {
  code?: string;
  errno?: number;
  status?: number;
  message: string;
} => {
  const rec = (err ?? {}) as Record<string, unknown>;
  const cause = (rec.cause ?? {}) as Record<string, unknown>;
  const context = (rec.context ?? cause.context ?? {}) as Record<string, unknown>;
  const debug = (context.debug ?? {}) as Record<string, unknown>;
  const responseDetails = (rec.responseDetails ??
    cause.responseDetails ??
    {}) as Record<string, unknown>;

  const code =
    (typeof rec.code === 'string' ? rec.code : undefined) ??
    (typeof cause.code === 'string' ? cause.code : undefined) ??
    (typeof debug.code === 'string' ? debug.code : undefined);

  const errno =
    typeof debug.errno === 'number'
      ? debug.errno
      : typeof rec.errno === 'number'
        ? rec.errno
        : undefined;

  const status =
    typeof responseDetails.status === 'number' ? responseDetails.status : undefined;

  const message = [
    err instanceof Error ? err.message : String(err ?? ''),
    typeof cause.message === 'string' ? cause.message : '',
    typeof debug.message === 'string' ? debug.message : '',
    typeof debug.sqlMessage === 'string' ? debug.sqlMessage : '',
  ]
    .filter(Boolean)
    .join(' | ');

  return { code, errno, status, message };
};

export const isRateLimitSqlError = (err: unknown): boolean => {
  const { code, status, message } = extractErrorDetails(err);
  return (
    code === 'RATE_LIMIT_EXCEEDED' ||
    status === 429 ||
    message.includes('Limits for the current installation have been exceeded')
  );
};

export const isBenignDuplicateSchemaError = (err: unknown): boolean => {
  const { code, errno, message } = extractErrorDetails(err);
  return (
    errno === 1060 ||
    errno === 1061 ||
    errno === 1050 ||
    code === 'ER_DUP_FIELDNAME' ||
    code === 'ER_DUP_KEYNAME' ||
    code === 'ER_TABLE_EXISTS_ERROR' ||
    /Duplicate key name|Duplicate column name|Table .* already exists/i.test(message)
  );
};

interface SchemaInventory {
  tables: Set<string>;
  columns: Set<string>;
  indexes: Set<string>;
}

const querySchemaInventory = async (): Promise<SchemaInventory | null> => {
  try {
    const [tablesRes, colsRes, idxRes] = await Promise.all([
      sql.executeRaw(
        `SELECT TABLE_NAME AS table_name
         FROM information_schema.TABLES
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'pz_%'`,
      ),
      sql.executeRaw(
        `SELECT TABLE_NAME AS table_name, COLUMN_NAME AS column_name
         FROM information_schema.COLUMNS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME LIKE 'pz_%'`,
      ),
      sql.executeRaw(
        `SELECT TABLE_NAME AS table_name, INDEX_NAME AS index_name
         FROM information_schema.STATISTICS
         WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pz_execution_events'`,
      ),
    ]);

    const tables = new Set<string>();
    for (const row of tablesRes.rows as Array<Record<string, unknown>>) {
      const name = String(row.table_name ?? row.TABLE_NAME ?? '').toLowerCase();
      if (name) tables.add(name);
    }

    const columns = new Set<string>();
    for (const row of colsRes.rows as Array<Record<string, unknown>>) {
      const t = String(row.table_name ?? row.TABLE_NAME ?? '').toLowerCase();
      const c = String(row.column_name ?? row.COLUMN_NAME ?? '').toLowerCase();
      if (t && c) columns.add(`${t}.${c}`);
    }

    const indexes = new Set<string>();
    for (const row of idxRes.rows as Array<Record<string, unknown>>) {
      const t = String(row.table_name ?? row.TABLE_NAME ?? '').toLowerCase();
      const i = String(row.index_name ?? row.INDEX_NAME ?? '').toLowerCase();
      if (t && i) indexes.add(`${t}.${i}`);
    }

    return { tables, columns, indexes };
  } catch (err) {
    console.warn('[PointZero] Failed to inspect schema inventory:', err);
    return null;
  }
};

const stepIsSatisfiedByInventory = (
  step: MigrationStepSpec,
  inv: SchemaInventory,
): boolean => {
  if (step.createsTable) {
    return inv.tables.has(step.createsTable.toLowerCase());
  }
  if (step.addsColumn) {
    return inv.columns.has(
      `${step.addsColumn.table.toLowerCase()}.${step.addsColumn.column.toLowerCase()}`,
    );
  }
  if (step.addsIndex) {
    return inv.indexes.has(
      `${step.addsIndex.table.toLowerCase()}.${step.addsIndex.index.toLowerCase()}`,
    );
  }
  return false;
};

const allRequiredSchemaObjectsExist = (inv: SchemaInventory): boolean =>
  MIGRATION_STEP_SPECS.every((step) => stepIsSatisfiedByInventory(step, inv));

const executeSqlWithBackoff = async (
  fn: () => Promise<unknown>,
  maxAttempts = 5,
): Promise<void> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await fn();
      return;
    } catch (err) {
      lastError = err;
      if (isRateLimitSqlError(err) && attempt < maxAttempts) {
        const delayMs = 600 * attempt + Math.floor(Math.random() * 400);
        await sleep(delayMs);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
};

const ensureMigrationsTableAndCheckpoints = async (): Promise<Set<string>> => {
  await executeSqlWithBackoff(() => migrationRunner.initialize());
  const existing = await migrationRunner.list();
  return new Set(existing.map((m) => m.name));
};

const recordMigrationCheckpoint = async (
  name: string,
  recorded: Set<string>,
): Promise<void> => {
  if (recorded.has(name)) return;
  try {
    await executeSqlWithBackoff(() =>
      sql.prepare('INSERT INTO __migrations (name) VALUES (?);').bindParams(name).execute(),
    );
    recorded.add(name);
  } catch (err) {
    console.warn(`[PointZero] Non-fatal checkpoint insert failure for ${name}:`, err);
  }
};

export const applyMigrationsWithRetry = async (maxAttempts = 3): Promise<string[]> => {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const initialInventory = await querySchemaInventory();
      if (initialInventory && allRequiredSchemaObjectsExist(initialInventory)) {
        return [];
      }

      const recorded = await ensureMigrationsTableAndCheckpoints();
      const inv = initialInventory ?? {
        tables: new Set<string>(),
        columns: new Set<string>(),
        indexes: new Set<string>(),
      };
      const appliedNow: string[] = [];

      for (const step of MIGRATION_STEP_SPECS) {
        const objectPresent =
          initialInventory !== null && stepIsSatisfiedByInventory(step, inv);

        if (recorded.has(step.name) && objectPresent) {
          continue;
        }

        if (objectPresent) {
          await recordMigrationCheckpoint(step.name, recorded);
          continue;
        }

        try {
          await executeSqlWithBackoff(() => sql.executeDDL(step.statement));
          appliedNow.push(step.name);
        } catch (err) {
          if (isBenignDuplicateSchemaError(err)) {
            // Another concurrent Lambda worker created this index/column/table first.
          } else {
            throw err;
          }
        }

        await recordMigrationCheckpoint(step.name, recorded);
        // Gentle spacing avoids triggering Forge SQL per-installation burst limits on clean installs.
        await sleep(75);
      }

      return appliedNow;
    } catch (err) {
      lastError = err;
      console.warn(`[PointZero] Migration attempt ${attempt} failed:`, err);
      if (attempt < maxAttempts) {
        const retryWaitMs = isRateLimitSqlError(err) ? 3_000 : 1_500;
        await sleep(retryWaitMs);
      }
    }
  }
  throw lastError;
};

export const enqueueMigrations = async (): Promise<void> => {
  const { jobId } = await migrationQueue.push({
    body: { triggeredAt: Date.now() },
  });
  console.log('[PointZero] Enqueued Forge SQL migration job:', jobId);
};

let coldStartMigrationPromise: Promise<string[]> | null = null;
let verifiedSchemaReady = false;

export const resetMigrationStateForTests = (): void => {
  coldStartMigrationPromise = null;
  verifiedSchemaReady = false;
};

/**
 * Ensures Forge SQL tables and columns exist on cold start, self-healing if a prior
 * concurrent install left tables uncreated or `__migrations` out of sync.
 */
export const ensureMigrationsOnce = async (): Promise<string[]> => {
  if (verifiedSchemaReady) {
    return [];
  }
  if (!coldStartMigrationPromise) {
    coldStartMigrationPromise = applyMigrationsWithRetry(2)
      .then((applied) => {
        verifiedSchemaReady = true;
        return applied;
      })
      .catch((err) => {
        coldStartMigrationPromise = null;
        throw err;
      });
  }
  return coldStartMigrationPromise;
};

export const runMigrations = async (): Promise<void> => {
  await applyMigrationsWithRetry(4);
  verifiedSchemaReady = true;
};
