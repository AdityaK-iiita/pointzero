import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  mockExecuteDDL,
  mockExecuteRaw,
  mockPrepare,
  mockInitialize,
  mockList,
  mockEnqueue,
} = vi.hoisted(() => ({
  mockExecuteDDL: vi.fn(),
  mockExecuteRaw: vi.fn(),
  mockPrepare: vi.fn(),
  mockInitialize: vi.fn(),
  mockList: vi.fn(),
  mockEnqueue: vi.fn(),
}));

vi.mock('@forge/events', () => ({
  Queue: vi.fn(function MockQueue(this: Record<string, unknown>) {
    this.push = vi.fn().mockResolvedValue({ jobId: 'job-1' });
  }),
}));

vi.mock('@forge/sql', () => {
  const runner = {
    enqueue: mockEnqueue.mockImplementation(() => runner),
    initialize: mockInitialize,
    list: mockList,
  };
  return {
    migrationRunner: runner,
    sql: {
      executeDDL: mockExecuteDDL,
      executeRaw: mockExecuteRaw,
      prepare: mockPrepare,
    },
  };
});

import {
  MIGRATION_STEP_SPECS,
  ensureMigrationsOnce,
  isBenignDuplicateSchemaError,
  isRateLimitSqlError,
  resetMigrationStateForTests,
} from '../migrations';

describe('Forge SQL self-healing migrations', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetMigrationStateForTests();
    mockInitialize.mockResolvedValue(undefined);
    mockPrepare.mockReturnValue({
      bindParams: () => ({
        execute: vi.fn().mockResolvedValue({ rows: [] }),
      }),
    });
  });

  it('skips DDL calls when information_schema confirms all tables, columns, and index exist', async () => {
    const tables = MIGRATION_STEP_SPECS.filter((s) => s.createsTable).map((s) => ({
      table_name: s.createsTable,
    }));
    const columns = MIGRATION_STEP_SPECS.filter((s) => s.addsColumn).map((s) => ({
      table_name: s.addsColumn!.table,
      column_name: s.addsColumn!.column,
    }));
    const indexes = MIGRATION_STEP_SPECS.filter((s) => s.addsIndex).map((s) => ({
      table_name: s.addsIndex!.table,
      index_name: s.addsIndex!.index,
    }));

    mockExecuteRaw
      .mockResolvedValueOnce({ rows: tables })
      .mockResolvedValueOnce({ rows: columns })
      .mockResolvedValueOnce({ rows: indexes });

    const applied = await ensureMigrationsOnce();
    expect(applied).toEqual([]);
    expect(mockExecuteDDL).not.toHaveBeenCalled();
    expect(mockInitialize).not.toHaveBeenCalled();

    // Subsequent warm call stays fast-cached without extra queries
    await ensureMigrationsOnce();
    expect(mockExecuteRaw).toHaveBeenCalledTimes(3);
  });

  it('self-heals missing tables even when __migrations already recorded prior steps', async () => {
    mockExecuteRaw
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    // Simulate a partially-corrupted __migrations history from a crashed concurrent install
    mockList.mockResolvedValueOnce(
      MIGRATION_STEP_SPECS.slice(0, 14).map((s) => ({ name: s.name })),
    );
    mockExecuteDDL.mockResolvedValue({ rows: [] });

    const applied = await ensureMigrationsOnce();
    expect(applied).toHaveLength(MIGRATION_STEP_SPECS.length);
    expect(mockExecuteDDL).toHaveBeenCalledTimes(MIGRATION_STEP_SPECS.length);
  });

  it('recovers from RATE_LIMIT_EXCEEDED (429) and benign duplicate index (ER_DUP_KEYNAME)', async () => {
    mockExecuteRaw
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] });
    mockList.mockResolvedValueOnce([]);

    let call = 0;
    mockExecuteDDL.mockImplementation(async () => {
      call += 1;
      if (call === 2) {
        throw Object.assign(new Error('Limits for the current installation have been exceeded'), {
          code: 'RATE_LIMIT_EXCEEDED',
          responseDetails: { status: 429 },
        });
      }
      if (call === 5) {
        throw Object.assign(new Error('Duplicate key name idx_plan_prev_hash'), {
          context: { debug: { errno: 1061, code: 'ER_DUP_KEYNAME' } },
        });
      }
      return { rows: [] };
    });

    const applied = await ensureMigrationsOnce();
    expect(applied.length).toBeGreaterThanOrEqual(MIGRATION_STEP_SPECS.length - 1);
  });

  it('classifies rate limit and duplicate DDL errors accurately', () => {
    expect(
      isRateLimitSqlError({ code: 'RATE_LIMIT_EXCEEDED', responseDetails: { status: 429 } }),
    ).toBe(true);
    expect(
      isBenignDuplicateSchemaError({
        context: { debug: { errno: 1061, message: "Duplicate key name 'idx_plan_prev_hash'" } },
      }),
    ).toBe(true);
    expect(isBenignDuplicateSchemaError(new Error('Permission denied'))).toBe(false);
  });
});
