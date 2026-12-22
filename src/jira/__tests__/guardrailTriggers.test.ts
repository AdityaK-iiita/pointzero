import { describe, expect, it, vi } from 'vitest';
import {
  CoreJiraSignalParams,
  GuardrailDependencies,
  GuardrailPropertyState,
  processDependencyGuardrailEvent,
} from '../guardrailTriggers';
import { RawJiraIssue } from '../client';

function makeIssue(
  key: string,
  statusCategoryKey: 'new' | 'indeterminate' | 'done',
  outwardBlockKey?: string
): RawJiraIssue {
  return {
    id: key.replace(/[^0-9]/g, '') || '1',
    key,
    fields: {
      summary: `Summary ${key}`,
      status: {
        name:
          statusCategoryKey === 'done'
            ? 'Done'
            : statusCategoryKey === 'indeterminate'
              ? 'In Progress'
              : 'To Do',
        statusCategory: { key: statusCategoryKey },
      },
      assignee: null,
      issuelinks: outwardBlockKey
        ? [
            {
              id: `link-${key}-${outwardBlockKey}`,
              type: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
              outwardIssue: { key: outwardBlockKey },
            },
          ]
        : [],
    },
  };
}

function makeDeps(options?: {
  enrolledKeys?: string[];
  issues?: Record<string, RawJiraIssue>;
  initialState?: Record<string, GuardrailPropertyState>;
}) {
  const enrolled = new Set(options?.enrolledKeys ?? ['OPS-1', 'OPS-2', 'OPS-3']);
  const issues = options?.issues ?? {};
  const props = new Map<string, GuardrailPropertyState>(
    Object.entries(options?.initialState ?? {})
  );
  const comments: Array<{ issueKey: string; title: string; bodyText: string }> = [];

  const deps: GuardrailDependencies = {
    fetchSingleIssue: async (idOrKey) => {
      const found = issues[idOrKey] ?? Object.values(issues).find((i) => i.id === idOrKey);
      if (!found) throw new Error(`Missing issue ${idOrKey}`);
      return found;
    },
    getIssueOpsValue: async (issueKey) =>
      enrolled.has(issueKey)
        ? { planSlug: 'db-cutover-v1', phase: 'CUTOVER', reversibility: 'REVERSIBLE', plannedMinutes: 30, consumesRto: true }
        : null,
    evaluateCutoverIssue: async (seedIssue) => {
      const hasCycleToSelf = seedIssue.fields.issuelinks?.some(
        (l) => l.outwardIssue?.key === seedIssue.key
      );
      if (hasCycleToSelf) {
        return {
          verdict: 'CYCLE_DETECTED',
          focusKey: seedIssue.key,
          planSlug: 'db-cutover-v1',
          cyclePath: [seedIssue.key, seedIssue.key],
          openBlockerKeys: [],
          detail: `Circular Blocks dependency on ${seedIssue.key}`,
        };
      }
      if (seedIssue.fields.status.statusCategory.key === 'indeterminate' && seedIssue.key === 'OPS-2') {
        return {
          verdict: 'PREMATURE_START',
          focusKey: seedIssue.key,
          planSlug: 'db-cutover-v1',
          openBlockerKeys: ['OPS-1'],
          detail: 'OPS-2 is In Progress while blocked by OPS-1.',
        };
      }
      return {
        verdict: 'CLEAN',
        focusKey: seedIssue.key,
        planSlug: 'db-cutover-v1',
        openBlockerKeys: [],
        detail: 'Clean',
      };
    },
    getGuardrailState: async (issueKey) => props.get(issueKey) ?? null,
    setGuardrailState: async (issueKey, state) => {
      props.set(issueKey, state);
    },
    postGuardrailComment: async (issueKey, title, bodyText) => {
      comments.push({ issueKey, title, bodyText });
    },
  };

  return { deps, comments, props };
}

describe('processDependencyGuardrailEvent (cutover-scoped)', () => {
  it('ignores issues outside a cutover plan', async () => {
    const { deps, comments } = makeDeps({
      enrolledKeys: [],
      issues: { 'DEV-1': makeIssue('DEV-1', 'indeterminate') },
    });

    const res = await processDependencyGuardrailEvent(
      {
        eventType: 'avi:jira:updated:issue',
        issue: { id: '1', key: 'DEV-1', fields: { status: { statusCategory: { key: 'indeterminate' } } } },
        changelog: { items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] },
      },
      deps
    );

    expect(res.action).toBe('IGNORED');
    expect(comments).toHaveLength(0);
  });

  it('posts and deduplicates cycle alerts on cutover-enrolled links', async () => {
    const { deps, comments } = makeDeps({
      issues: { 'OPS-1': makeIssue('OPS-1', 'new', 'OPS-1') },
    });

    const linkEvent = {
      eventType: 'avi:jira:created:issuelink',
      issueLink: {
        id: '10',
        sourceIssueId: '1',
        destinationIssueId: '1',
        issueLinkType: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
      },
    };

    const first = await processDependencyGuardrailEvent(linkEvent, deps);
    const second = await processDependencyGuardrailEvent(linkEvent, deps);

    expect(first.action).toBe('ALERT_POSTED');
    expect(first.alertType).toBe('CYCLE_DETECTED');
    expect(second.action).toBe('DEDUPLICATED');
    expect(comments).toHaveLength(1);
  });

  it('posts alert when a cutover task moves In Progress while blocked', async () => {
    const { deps, comments } = makeDeps({
      issues: {
        'OPS-1': makeIssue('OPS-1', 'new'),
        'OPS-2': makeIssue('OPS-2', 'indeterminate'),
      },
    });

    const res = await processDependencyGuardrailEvent(
      {
        eventType: 'avi:jira:updated:issue',
        issue: { id: '2', key: 'OPS-2', fields: { status: { statusCategory: { key: 'indeterminate' } } } },
        changelog: { items: [{ field: 'status', fromString: 'To Do', toString: 'In Progress' }] },
      },
      deps
    );

    expect(res.action).toBe('ALERT_POSTED');
    expect(res.alertType).toBe('PREMATURE_START');
    expect(comments).toHaveLength(1);
  });

  it('syncs Blocks link and non-indeterminate status updates to linked Core Operations without legacy cutover property', async () => {
    const signals: CoreJiraSignalParams[] = [];
    const { deps, comments } = makeDeps({
      enrolledKeys: [],
      issues: {
        'FW-102': makeIssue('FW-102', 'new'),
      },
    });
    deps.notifyLinkedCoreOperations = vi.fn(async (params: CoreJiraSignalParams) => {
      signals.push(params);
      return ['op-fw-v42'];
    });

    const linkRes = await processDependencyGuardrailEvent(
      {
        eventType: 'avi:jira:created:issuelink',
        context: { installContext: 'ari:cloud:jira::site/demo' },
        issueLink: {
          id: '55',
          sourceIssueId: '102',
          destinationIssueId: '102',
          issueLinkType: { name: 'Blocks', inward: 'is blocked by', outward: 'blocks' },
        },
      },
      deps,
    );

    const statusRes = await processDependencyGuardrailEvent(
      {
        eventType: 'avi:jira:updated:issue',
        context: { installContext: 'ari:cloud:jira::site/demo' },
        issue: {
          id: '102',
          key: 'FW-102',
          fields: { status: { name: 'Blocked', statusCategory: { key: 'new' } } },
        },
        changelog: { items: [{ field: 'status', fromString: 'In Progress', toString: 'Blocked' }] },
      },
      deps,
    );

    expect(linkRes.action).toBe('CLEAN');
    expect(statusRes.action).toBe('CLEAN');
    expect(signals).toHaveLength(2);
    expect(signals[0].eventKind).toBe('ISSUE_LINK_CREATED');
    expect(signals[1].eventKind).toBe('ISSUE_UPDATED');
    expect(comments).toHaveLength(0);
  });
});
