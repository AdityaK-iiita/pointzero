import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { PlanHeaderRow } from '../../db/repository';
import type { RawJiraIssue } from '../client';
import { defaultOpsProperty, POINTZERO_OPS_PROP_KEY } from '../opsProperty';

const mockSearchPlanIssuesByLabel = vi.fn();
const mockBulkFetchIssuesByKeys = vi.fn();
const mockGetIssueOpsProperty = vi.fn();
const mockGetTaskActualsMap = vi.fn();

vi.mock('../client', async () => {
  const actual = await vi.importActual<typeof import('../client')>('../client');
  return {
    ...actual,
    searchPlanIssuesByLabel: (...args: unknown[]) => mockSearchPlanIssuesByLabel(...args),
    bulkFetchIssuesByKeys: (...args: unknown[]) => mockBulkFetchIssuesByKeys(...args),
    getIssueOpsProperty: (...args: unknown[]) => mockGetIssueOpsProperty(...args),
  };
});

vi.mock('../../db/repository', () => ({
  getTaskActualsMap: (...args: unknown[]) => mockGetTaskActualsMap(...args),
}));

import { isBlocksLink, loadAndEvaluatePlan, parseBlocksPredecessors } from '../graphLoader';

function makeIssue(overrides: Partial<RawJiraIssue> & { key: string }): RawJiraIssue {
  return {
    id: overrides.id ?? overrides.key,
    key: overrides.key,
    fields: {
      summary: overrides.fields?.summary ?? `Task ${overrides.key}`,
      status: overrides.fields?.status ?? {
        name: 'To Do',
        statusCategory: { key: 'new' },
      },
      assignee: overrides.fields?.assignee ?? null,
      timetracking: overrides.fields?.timetracking,
      issuelinks: overrides.fields?.issuelinks ?? [],
      labels: overrides.fields?.labels ?? [],
    },
    properties: overrides.properties,
  };
}

describe('graphLoader dependency parsing & plan hydration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetTaskActualsMap.mockResolvedValue(new Map());
  });

  it('identifies Blocks links across name/inward/outward and ignores non-Blocks links', () => {
    expect(isBlocksLink({ type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' } })).toBe(true);
    expect(isBlocksLink({ type: { name: 'Dependency', inward: 'is blocked by', outward: 'precedes' } })).toBe(true);
    expect(isBlocksLink({ type: { name: 'Relates', inward: 'relates to', outward: 'relates to' } })).toBe(false);
  });

  it('extracts symmetric predecessors from inward and outward Blocks links', () => {
    const issues: RawJiraIssue[] = [
      makeIssue({
        key: 'PZ-1',
        fields: {
          summary: 'Step 1',
          status: { name: 'To Do', statusCategory: { key: 'new' } },
          assignee: null,
          issuelinks: [
            {
              id: 'l1',
              type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
              outwardIssue: { key: 'PZ-2' },
            },
            {
              id: 'l2',
              type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
              outwardIssue: { key: 'OUTSIDE-99' },
            },
          ],
        },
      }),
      makeIssue({
        key: 'PZ-2',
        fields: {
          summary: 'Step 2',
          status: { name: 'To Do', statusCategory: { key: 'new' } },
          assignee: null,
          issuelinks: [
            {
              id: 'l1',
              type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
              inwardIssue: { key: 'PZ-1' },
            },
          ],
        },
      }),
    ];

    const preds = parseBlocksPredecessors(issues);
    expect(preds.get('PZ-1')).toEqual([]);
    expect(preds.get('PZ-2')).toEqual(['PZ-1']);
    expect(preds.has('OUTSIDE-99')).toBe(false);
  });

  it('hydrates missing pointzero_ops properties, switches to ROLE_FALLBACK in single-user sandbox, and simulates slip', async () => {
    const ops1 = { ...defaultOpsProperty('rel-1'), plannedMinutes: 30, resourceRole: 'DBA', consumesRto: true };
    const ops2 = { ...defaultOpsProperty('rel-1'), plannedMinutes: 20, resourceRole: 'SRE', consumesRto: true };

    mockSearchPlanIssuesByLabel.mockResolvedValue([
      makeIssue({
        key: 'PZ-1',
        fields: {
          summary: 'DB Cutover',
          status: { name: 'To Do', statusCategory: { key: 'new' } },
          assignee: { accountId: 'solo-user', displayName: 'Solo User' },
          issuelinks: [
            {
              id: 'l1',
              type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
              outwardIssue: { key: 'PZ-2' },
            },
          ],
        },
        properties: { [POINTZERO_OPS_PROP_KEY]: ops1 },
      }),
      makeIssue({
        key: 'PZ-2',
        fields: {
          summary: 'Traffic Switch',
          status: { name: 'To Do', statusCategory: { key: 'new' } },
          assignee: { accountId: 'solo-user', displayName: 'Solo User' },
        },
      }),
    ]);

    mockGetIssueOpsProperty.mockResolvedValue(ops2);

    const plan = {
      id: 'plan-uuid-1',
      project_key: 'PZ',
      plan_slug: 'rel-1',
      name: 'Release 1',
      window_minutes: 90,
      rto_minutes: 60,
      status: 'DRAFT' as PlanHeaderRow['status'],
      started_at_ms: null,
      aborted_at_ms: null,
      completed_at_ms: null,
      updated_at_ms: Date.now(),
    } as PlanHeaderRow;

    const baseline = await loadAndEvaluatePlan({ plan, currentTimeMin: 0 });
    expect(baseline.resourceMode).toBe('ROLE_FALLBACK');
    expect(mockGetIssueOpsProperty).toHaveBeenCalledWith('PZ-2');
    expect(baseline.tasks.map((t) => t.ownerId)).toEqual(['role:dba', 'role:sre']);

    const slipped = await loadAndEvaluatePlan({
      plan,
      currentTimeMin: 0,
      simulatedSlip: { issueKey: 'PZ-1', delayMinutes: 25 },
    });
    expect(baseline.evaluation.rcps).not.toBeNull();
    expect(slipped.evaluation.rcps).not.toBeNull();
    expect(slipped.evaluation.rcps!.makespanEnd).toBeGreaterThan(baseline.evaluation.rcps!.makespanEnd);
  });
});
