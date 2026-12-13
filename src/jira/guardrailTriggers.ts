import { route } from '@forge/api';
import { getSingleIssue, jiraRequest, RawJiraIssue } from './client';
import { isBlocksLink } from './graphLoader';
import { parsePointZeroOps, POINTZERO_OPS_PROP_KEY } from './opsProperty';

export const POINTZERO_GUARDRAIL_PROP_KEY = 'pointzero_guardrail';
const MAX_DFS_FETCHES = 20;

export interface JiraIssueLinkCreatedEvent {
  eventType?: string;
  selfGenerated?: boolean;
  issueLink?: {
    id?: string | number;
    sourceIssueId?: string | number;
    destinationIssueId?: string | number;
    issueLinkType?: {
      name?: string;
      inward?: string;
      outward?: string;
    };
  };
}

export interface JiraIssueUpdatedEvent {
  eventType?: string;
  selfGenerated?: boolean;
  issue?: {
    id?: string;
    key?: string;
    fields?: {
      status?: {
        name?: string;
        statusCategory?: { key?: string };
      };
    };
  };
  changelog?: {
    items?: Array<{
      field?: string;
      fieldId?: string;
      fromString?: string | null;
      toString?: string | null;
    }>;
  };
}

export type GuardrailProductEvent =
  | JiraIssueLinkCreatedEvent
  | JiraIssueUpdatedEvent;

export interface GuardrailPropertyState {
  fingerprint: string;
  alertType: 'CYCLE_DETECTED' | 'PREMATURE_START';
  postedAtIso: string;
}

export interface CutoverGuardrailCheck {
  verdict: 'CLEAN' | 'CYCLE_DETECTED' | 'PREMATURE_START';
  focusKey: string;
  planSlug: string;
  cyclePath?: string[];
  openBlockerKeys: string[];
  detail: string;
}

export interface GuardrailTriggerResult {
  action: 'IGNORED' | 'CLEAN' | 'DEDUPLICATED' | 'ALERT_POSTED';
  reason?: string;
  issueKey?: string;
  alertType?: 'CYCLE_DETECTED' | 'PREMATURE_START';
  fingerprint?: string;
  title?: string;
  bodyText?: string;
}

export interface GuardrailDependencies {
  fetchSingleIssue: (issueIdOrKey: string) => Promise<RawJiraIssue>;
  getIssueOpsValue: (issueKey: string) => Promise<unknown>;
  evaluateCutoverIssue: (seedIssue: RawJiraIssue) => Promise<CutoverGuardrailCheck | null>;
  getGuardrailState: (issueKey: string) => Promise<GuardrailPropertyState | null>;
  setGuardrailState: (
    issueKey: string,
    state: GuardrailPropertyState
  ) => Promise<void>;
  postGuardrailComment: (
    issueKey: string,
    title: string,
    bodyText: string
  ) => Promise<void>;
}

const defaultDependencies: GuardrailDependencies = {
  fetchSingleIssue: (issueIdOrKey) => getSingleIssue(issueIdOrKey, [], 'app'),
  getIssueOpsValue: async (issueKey) => {
    try {
      const resp = await jiraRequest<{ key: string; value?: unknown }>(
        route`/rest/api/3/issue/${issueKey}/properties/${POINTZERO_OPS_PROP_KEY}`,
        { authMode: 'app' }
      );
      return resp?.value ?? null;
    } catch (err) {
      if (err instanceof Error && err.message.includes('Jira API 404')) {
        return null;
      }
      throw err;
    }
  },
  evaluateCutoverIssue: async (seedIssue) => {
    const rawProp = await defaultDependencies.getIssueOpsValue(seedIssue.key);
    const ops = parsePointZeroOps(rawProp);
    if (!ops) return null;

    const issueCache = new Map<string, RawJiraIssue>([[seedIssue.key, seedIssue]]);
    let fetchCount = 0;

    const getCachedIssue = async (key: string): Promise<RawJiraIssue | null> => {
      const cached = issueCache.get(key);
      if (cached) return cached;
      if (fetchCount >= MAX_DFS_FETCHES) return null;
      fetchCount += 1;
      try {
        const fetched = await defaultDependencies.fetchSingleIssue(key);
        issueCache.set(key, fetched);
        issueCache.set(fetched.key, fetched);
        return fetched;
      } catch (err) {
        if (err instanceof Error && err.message.includes('Jira API 404')) {
          return null;
        }
        throw err;
      }
    };

    const links = seedIssue.fields.issuelinks ?? [];
    const inwardBlockerKeys = Array.from(
      new Set(
        links
          .filter((l) => isBlocksLink(l) && Boolean(l.inwardIssue?.key))
          .map((l) => l.inwardIssue!.key)
      )
    );

    const blockerIssues = await Promise.all(
      inwardBlockerKeys.map((key) => getCachedIssue(key))
    );
    const openBlockers = blockerIssues
      .filter((b): b is RawJiraIssue => b !== null && b.fields.status.statusCategory.key !== 'done')
      .map((b) => b.key);

    const visited = new Set<string>([seedIssue.key]);
    const path: string[] = [seedIssue.key];
    let cyclePath: string[] | undefined;

    const dfs = async (currentKey: string, depth: number): Promise<void> => {
      if (depth > 8 || cyclePath) return;
      const issue = await getCachedIssue(currentKey);
      if (!issue) return;

      for (const l of issue.fields.issuelinks ?? []) {
        if (!isBlocksLink(l)) continue;
        const nextKey = l.outwardIssue?.key;
        if (!nextKey) continue;
        if (nextKey === seedIssue.key) {
          cyclePath = [...path, nextKey];
          return;
        }
        if (!visited.has(nextKey)) {
          visited.add(nextKey);
          path.push(nextKey);
          await dfs(nextKey, depth + 1);
          path.pop();
        }
      }
    };

    await dfs(seedIssue.key, 0);

    if (cyclePath?.length) {
      return {
        verdict: 'CYCLE_DETECTED',
        focusKey: seedIssue.key,
        planSlug: ops.planSlug,
        cyclePath,
        openBlockerKeys: openBlockers,
        detail: `Cutover plan ${ops.planSlug} has a circular Blocks dependency: ${cyclePath.join(' -> ')}.`,
      };
    }

    const isInProgress = seedIssue.fields.status.statusCategory.key === 'indeterminate';
    if (isInProgress && openBlockers.length > 0) {
      return {
        verdict: 'PREMATURE_START',
        focusKey: seedIssue.key,
        planSlug: ops.planSlug,
        openBlockerKeys: openBlockers,
        detail: `${seedIssue.key} (plan ${ops.planSlug}) started while blocked by open issues: ${openBlockers.join(', ')}.`,
      };
    }

    return {
      verdict: 'CLEAN',
      focusKey: seedIssue.key,
      planSlug: ops.planSlug,
      openBlockerKeys: openBlockers,
      detail: 'No cutover dependency conflict detected.',
    };
  },
  getGuardrailState: async (issueKey) => {
    try {
      const resp = await jiraRequest<{
        key: string;
        value?: GuardrailPropertyState;
      }>(
        route`/rest/api/3/issue/${issueKey}/properties/${POINTZERO_GUARDRAIL_PROP_KEY}`,
        { authMode: 'app' }
      );
      return resp?.value ?? null;
    } catch (err) {
      if (err instanceof Error && err.message.includes('Jira API 404')) {
        return null;
      }
      throw err;
    }
  },
  setGuardrailState: async (issueKey, state) => {
    await jiraRequest<void>(
      route`/rest/api/3/issue/${issueKey}/properties/${POINTZERO_GUARDRAIL_PROP_KEY}`,
      {
        method: 'PUT',
        body: state,
        authMode: 'app',
      }
    );
  },
  postGuardrailComment: async (issueKey, title, bodyText) => {
    await jiraRequest<void>(route`/rest/api/3/issue/${issueKey}/comment`, {
      method: 'POST',
      authMode: 'app',
      body: {
        body: {
          version: 1,
          type: 'doc',
          content: [
            {
              type: 'paragraph',
              content: [
                {
                  type: 'text',
                  text: `PointZero Cutover Guardrail — ${title}`,
                  marks: [{ type: 'strong' }],
                },
              ],
            },
            {
              type: 'paragraph',
              content: [{ type: 'text', text: bodyText }],
            },
          ],
        },
      },
    });
  },
};

function isIssueLinkEvent(
  ev: GuardrailProductEvent
): ev is JiraIssueLinkCreatedEvent {
  return Boolean((ev as JiraIssueLinkCreatedEvent).issueLink);
}

function hasStatusChange(ev: JiraIssueUpdatedEvent): boolean {
  const items = ev.changelog?.items;
  if (!Array.isArray(items) || items.length === 0) {
    return ev.issue?.fields?.status?.statusCategory?.key === 'indeterminate';
  }
  return items.some(
    (item) =>
      item.field?.toLowerCase() === 'status' ||
      item.fieldId?.toLowerCase() === 'status'
  );
}

export async function processDependencyGuardrailEvent(
  event: GuardrailProductEvent,
  deps: GuardrailDependencies = defaultDependencies
): Promise<GuardrailTriggerResult> {
  if (event.selfGenerated) {
    return { action: 'IGNORED', reason: 'Ignored self-generated Jira event' };
  }

  if (isIssueLinkEvent(event)) {
    const link = event.issueLink!;
    const linkType = link.issueLinkType;
    if (!linkType) {
      return { action: 'IGNORED', reason: 'Missing issueLinkType metadata' };
    }

    if (!isBlocksLink({ type: {
      name: linkType.name ?? '',
      inward: linkType.inward ?? '',
      outward: linkType.outward ?? '',
    } })) {
      return {
        action: 'IGNORED',
        reason: `Ignored non-Blocks link type "${linkType.name ?? ''}"`,
      };
    }

    const seedIssueId = String(
      link.destinationIssueId ?? link.sourceIssueId ?? ''
    ).trim();
    if (!seedIssueId) {
      return { action: 'IGNORED', reason: 'Missing issue ID in link event' };
    }

    const seedIssue = await deps.fetchSingleIssue(seedIssueId);
    const ops = parsePointZeroOps(await deps.getIssueOpsValue(seedIssue.key));
    if (!ops) {
      return {
        action: 'IGNORED',
        issueKey: seedIssue.key,
        reason: 'Issue is not part of a PointZero cutover plan',
      };
    }

    const summary = await deps.evaluateCutoverIssue(seedIssue);
    if (!summary) {
      return { action: 'IGNORED', issueKey: seedIssue.key, reason: 'Not enrolled in cutover plan' };
    }

    if (summary.verdict === 'CYCLE_DETECTED' && summary.cyclePath?.length) {
      const uniqueCycleKeys = Array.from(new Set(summary.cyclePath)).sort();
      const fingerprint = `CYCLE:${summary.planSlug}:${uniqueCycleKeys.join(',')}`;
      const title = `Circular Blocks link in cutover ${summary.planSlug}`;
      const bodyText = `Cycle path: ${summary.cyclePath.join(' -> ')}. Break the cycle before running the cutover schedule.`;

      const existing = await deps.getGuardrailState(summary.focusKey);
      if (existing?.fingerprint === fingerprint) {
        return {
          action: 'DEDUPLICATED',
          issueKey: summary.focusKey,
          alertType: 'CYCLE_DETECTED',
          fingerprint,
        };
      }

      await deps.setGuardrailState(summary.focusKey, {
        fingerprint,
        alertType: 'CYCLE_DETECTED',
        postedAtIso: new Date().toISOString(),
      });
      await deps.postGuardrailComment(summary.focusKey, title, bodyText);

      return {
        action: 'ALERT_POSTED',
        issueKey: summary.focusKey,
        alertType: 'CYCLE_DETECTED',
        fingerprint,
        title,
        bodyText,
      };
    }

    if (summary.verdict === 'PREMATURE_START') {
      const openBlockerKeys = [...summary.openBlockerKeys].sort();
      const fingerprint = `PREMATURE:${summary.planSlug}:${summary.focusKey}:${openBlockerKeys.join(',')}`;
      const title = `${summary.focusKey} started while blocked in cutover ${summary.planSlug}`;
      const bodyText = summary.detail;

      const existing = await deps.getGuardrailState(summary.focusKey);
      if (existing?.fingerprint === fingerprint) {
        return {
          action: 'DEDUPLICATED',
          issueKey: summary.focusKey,
          alertType: 'PREMATURE_START',
          fingerprint,
        };
      }

      await deps.setGuardrailState(summary.focusKey, {
        fingerprint,
        alertType: 'PREMATURE_START',
        postedAtIso: new Date().toISOString(),
      });
      await deps.postGuardrailComment(summary.focusKey, title, bodyText);

      return {
        action: 'ALERT_POSTED',
        issueKey: summary.focusKey,
        alertType: 'PREMATURE_START',
        fingerprint,
        title,
        bodyText,
      };
    }

    return {
      action: 'CLEAN',
      issueKey: summary.focusKey,
      reason: 'No cutover violation detected',
    };
  }

  const updateEv = event as JiraIssueUpdatedEvent;
  if (!hasStatusChange(updateEv)) {
    return { action: 'IGNORED', reason: 'Issue update did not change status' };
  }

  const eventCategory = updateEv.issue?.fields?.status?.statusCategory?.key;
  if (eventCategory && eventCategory !== 'indeterminate') {
    return {
      action: 'IGNORED',
      reason: `Status category "${eventCategory}" is not In Progress`,
    };
  }

  const issueKeyOrId = String(
    updateEv.issue?.key ?? updateEv.issue?.id ?? ''
  ).trim();
  if (!issueKeyOrId) {
    return { action: 'IGNORED', reason: 'Missing issue key/id on update event' };
  }

  const seedIssue = await deps.fetchSingleIssue(issueKeyOrId);
  if (seedIssue.fields.status.statusCategory.key !== 'indeterminate') {
    return {
      action: 'IGNORED',
      issueKey: seedIssue.key,
      reason: 'Fetched issue status is not In Progress',
    };
  }

  const ops = parsePointZeroOps(await deps.getIssueOpsValue(seedIssue.key));
  if (!ops) {
    return {
      action: 'IGNORED',
      issueKey: seedIssue.key,
      reason: 'Issue is not part of a PointZero cutover plan',
    };
  }

  const summary = await deps.evaluateCutoverIssue(seedIssue);
  if (!summary || summary.verdict !== 'PREMATURE_START') {
    return {
      action: 'CLEAN',
      issueKey: seedIssue.key,
      reason: 'No cutover start violation detected',
    };
  }

  const openBlockerKeys = [...summary.openBlockerKeys].sort();
  const fingerprint = `PREMATURE:${summary.planSlug}:${summary.focusKey}:${openBlockerKeys.join(',')}`;
  const title = `${summary.focusKey} moved to In Progress while blocked in cutover ${summary.planSlug}`;
  const bodyText = summary.detail;

  const existing = await deps.getGuardrailState(summary.focusKey);
  if (existing?.fingerprint === fingerprint) {
    return {
      action: 'DEDUPLICATED',
      issueKey: summary.focusKey,
      alertType: 'PREMATURE_START',
      fingerprint,
    };
  }

  await deps.setGuardrailState(summary.focusKey, {
    fingerprint,
    alertType: 'PREMATURE_START',
    postedAtIso: new Date().toISOString(),
  });
  await deps.postGuardrailComment(summary.focusKey, title, bodyText);

  return {
    action: 'ALERT_POSTED',
    issueKey: summary.focusKey,
    alertType: 'PREMATURE_START',
    fingerprint,
    title,
    bodyText,
  };
}

export async function handleDependencyGuardrailEvent(
  event: GuardrailProductEvent
): Promise<GuardrailTriggerResult> {
  return processDependencyGuardrailEvent(event);
}
