import api, { route } from '@forge/api';
import { POINTZERO_OPS_PROP_KEY, PointZeroOpsProperty } from './opsProperty';

export interface JiraProjectSummary {
  id: string;
  key: string;
  name: string;
}

export interface JiraUserSummary {
  accountId: string;
  displayName: string;
  active: boolean;
  accountType?: string;
}

export interface RawJiraIssueLink {
  id: string;
  type: { name: string; inward: string; outward: string };
  inwardIssue?: { key: string };
  outwardIssue?: { key: string };
}

export interface RawJiraIssue {
  id: string;
  key: string;
  fields: {
    summary: string;
    status: {
      name: string;
      statusCategory: { key: 'new' | 'indeterminate' | 'done' | string };
    };
    assignee: { accountId: string; displayName: string } | null;
    timetracking?: { originalEstimateSeconds?: number; remainingEstimateSeconds?: number };
    issuelinks?: RawJiraIssueLink[];
    labels?: string[];
    fixVersions?: Array<{
      id: string;
      name: string;
      released?: boolean;
      releaseDate?: string;
    }>;
    duedate?: string | null;
    [customFieldKey: string]: unknown;
    project?: { key: string };
  };
  properties?: Record<string, unknown>;
}

export type JiraAuthMode = 'user' | 'app';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function jiraRequest<T>(
  pathRoute: ReturnType<typeof route>,
  init?: { method?: string; body?: unknown; authMode?: JiraAuthMode },
  maxRetries = 3
): Promise<T> {
  const caller = (init?.authMode ?? 'user') === 'app' ? api.asApp() : api.asUser();

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await caller.requestJira(pathRoute, {
      method: init?.method ?? 'GET',
      headers: {
        Accept: 'application/json',
        ...(init?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(init?.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });

    const isRetryable =
      response.status === 429 ||
      response.status === 502 ||
      response.status === 503 ||
      response.status === 504;

    if (isRetryable && attempt < maxRetries) {
      const rawRetryAfter = Number(response.headers.get('Retry-After'));
      const retryAfterMs =
        Number.isFinite(rawRetryAfter) && rawRetryAfter > 0
          ? rawRetryAfter * 1000
          : 500 * (attempt + 1);
      // Cap backoff per attempt to stay safely inside Forge 25s resolver ceiling
      const backoffMs =
        Math.min(3_000, Math.max(400, retryAfterMs)) + Math.floor(Math.random() * 250);
      await sleep(backoffMs);
      continue;
    }

    if (response.status === 204 || response.status === 201) {
      const text = await response.text();
      return (text ? JSON.parse(text) : undefined) as T;
    }

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Jira API ${response.status}: ${errText.slice(0, 400)}`);
    }

    const text = await response.text();
    return (text ? JSON.parse(text) : undefined) as T;
  }

  throw new Error('Jira API rate-limit retries exhausted');
}

export async function runInBatches<T, R>(
  items: T[],
  batchSize: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    const batchResults = await Promise.all(slice.map(worker));
    results.push(...batchResults);
  }
  return results;
}

export async function listProjects(): Promise<JiraProjectSummary[]> {
  const allProjects: JiraProjectSummary[] = [];
  let startAt = 0;

  for (let page = 0; page < 4; page++) {
    const data = await jiraRequest<{
      values?: JiraProjectSummary[];
      isLast?: boolean;
      maxResults?: number;
    }>(route`/rest/api/3/project/search?startAt=${startAt}&maxResults=50`);
    const batch = data.values ?? [];
    allProjects.push(...batch);
    if (data.isLast || batch.length < 50) break;
    startAt += batch.length;
  }

  return allProjects;
}

export async function getStandardIssueTypeId(projectKey: string): Promise<string> {
  const project = await jiraRequest<{
    issueTypes: Array<{ id: string; name: string; subtask: boolean; hierarchyLevel?: number }>;
  }>(route`/rest/api/3/project/${projectKey}`);

  const candidates = (project.issueTypes ?? []).filter(
    (it) => !it.subtask && (it.hierarchyLevel === undefined || it.hierarchyLevel === 0)
  );
  const preferred =
    candidates.find((it) => it.name.toLowerCase() === 'task') ??
    candidates.find((it) => it.name.toLowerCase() === 'story') ??
    candidates[0] ??
    project.issueTypes?.[0];

  if (!preferred) {
    throw new Error(`No usable issue type found in project ${projectKey}`);
  }
  return preferred.id;
}

export async function getAssignableUsers(projectKey: string): Promise<JiraUserSummary[]> {
  const users = await jiraRequest<JiraUserSummary[]>(
    route`/rest/api/3/user/assignable/search?project=${projectKey}&maxResults=50`
  );
  const activeNonApps = (users ?? []).filter(
    (u) => u.active && Boolean(u.accountId) && u.accountType !== 'app'
  );
  const humans = activeNonApps.filter((u) => !/\bbot\b/i.test(u.displayName ?? ''));
  return humans.length > 0 ? humans : activeNonApps;
}

export async function getBlocksLinkTypeName(): Promise<string> {
  const data = await jiraRequest<{
    issueLinkTypes: Array<{ name: string; inward: string; outward: string }>;
  }>(route`/rest/api/3/issueLinkType`);

  const types = data.issueLinkTypes ?? [];
  const exact =
    types.find((t) => t.name.toLowerCase() === 'blocks') ??
    types.find((t) => t.outward.toLowerCase().includes('block')) ??
    types[0];

  if (!exact) {
    throw new Error('No Jira issue link types are enabled on this site.');
  }
  return exact.name;
}

export async function createIssuesBulk(
  issueUpdates: Array<{ fields: Record<string, unknown> }>
): Promise<Array<{ id: string; key: string }>> {
  const resp = await jiraRequest<{
    issues: Array<{ id: string; key: string }>;
    errors?: Array<unknown>;
  }>(route`/rest/api/3/issue/bulk`, {
    method: 'POST',
    body: { issueUpdates },
  });

  if (!resp.issues || resp.issues.length === 0) {
    throw new Error(`Bulk issue creation failed: ${JSON.stringify(resp.errors ?? [])}`);
  }
  return resp.issues;
}

/**
 * Creates a directional Blocks link: `blockerKey` blocks `blockedKey`.
 * In Jira REST v3, inwardIssue = blocker, outwardIssue = blocked.
 */
export async function createBlocksLink(
  blockerKey: string,
  blockedKey: string,
  linkTypeName: string
): Promise<void> {
  await jiraRequest<void>(route`/rest/api/3/issueLink`, {
    method: 'POST',
    body: {
      type: { name: linkTypeName },
      inwardIssue: { key: blockerKey },
      outwardIssue: { key: blockedKey },
    },
  });
}

export async function setIssueOpsProperty(
  issueKey: string,
  value: PointZeroOpsProperty
): Promise<void> {
  await jiraRequest<void>(
    route`/rest/api/3/issue/${issueKey}/properties/${POINTZERO_OPS_PROP_KEY}`,
    {
      method: 'PUT',
      body: value,
    }
  );
}

export async function getIssueOpsProperty(
  issueKey: string,
  authMode: JiraAuthMode = 'user'
): Promise<unknown | null> {
  try {
    const resp = await jiraRequest<{ key: string; value: unknown }>(
      route`/rest/api/3/issue/${issueKey}/properties/${POINTZERO_OPS_PROP_KEY}`,
      { authMode }
    );
    return resp?.value ?? null;
  } catch (err) {
    if (err instanceof Error && err.message.includes('Jira API 404')) {
      return null;
    }
    throw err;
  }
}

export async function getSingleIssue(
  issueKey: string,
  extraFields: string[] = [],
  authMode: JiraAuthMode = 'user'
): Promise<RawJiraIssue> {
  const fieldsList = Array.from(
    new Set([
      "summary",
      "status",
      "assignee",
      "timetracking",
      "issuelinks",
      "labels",
      "fixVersions",
      "duedate",
      ...extraFields,
    ])
  ).join(",");
  return jiraRequest<RawJiraIssue>(
    route`/rest/api/3/issue/${issueKey}?fields=${fieldsList}`,
    { authMode }
  );
}

/**
 * Fetches all issues belonging to a plan via Jira's enhanced JQL search endpoint.
 */
export async function searchPlanIssuesByLabel(
  projectKey: string,
  planSlug: string
): Promise<RawJiraIssue[]> {
  const label = `pz-plan-${planSlug}`;
  const jql = `project = "${projectKey}" AND labels = "${label}" ORDER BY created ASC`;

  const allIssues: RawJiraIssue[] = [];
  let nextPageToken: string | undefined;

  for (let page = 0; page < 5; page++) {
    const resp = await jiraRequest<{
      issues: RawJiraIssue[];
      nextPageToken?: string;
      isLast?: boolean;
    }>(route`/rest/api/3/search/jql`, {
      method: 'POST',
      body: {
        jql,
        maxResults: 100,
        fields: ['summary', 'status', 'assignee', 'timetracking', 'issuelinks', 'labels'],
        properties: [POINTZERO_OPS_PROP_KEY],
        ...(nextPageToken ? { nextPageToken } : {}),
      },
    });

    allIssues.push(...(resp.issues ?? []));
    if (!resp.nextPageToken || resp.isLast) break;
    nextPageToken = resp.nextPageToken;
  }

  return allIssues;
}

/**
 * Strongly consistent bulk fetch by exact keys (guards against JQL eventual consistency
 * right after seeding).
 */
export async function bulkFetchIssuesByKeys(
  issueKeys: string[],
  extraFields: string[] = []
): Promise<RawJiraIssue[]> {
  if (issueKeys.length === 0) return [];
  const fields = Array.from(
    new Set([
      'summary',
      'status',
      'assignee',
      'timetracking',
      'issuelinks',
      'labels',
      'fixVersions',
      'duedate',
      ...extraFields,
    ])
  );
  const resp = await jiraRequest<{ issues: RawJiraIssue[] }>(
    route`/rest/api/3/issue/bulkfetch`,
    {
      method: 'POST',
      body: {
        issueIdsOrKeys: issueKeys.slice(0, 100),
        fields,
        properties: [POINTZERO_OPS_PROP_KEY],
      },
    }
  );
  return resp.issues ?? [];
}

/**
 * Dynamically maps target execution status to the project's actual Jira workflow transition.
 */
export async function transitionIssueByCategory(
  issueKey: string,
  targetCategory: 'new' | 'indeterminate' | 'done'
): Promise<{ transitioned: boolean; statusName: string }> {
  const data = await jiraRequest<{
    transitions: Array<{
      id: string;
      name: string;
      to: { name: string; statusCategory: { key: string } };
    }>;
  }>(route`/rest/api/3/issue/${issueKey}/transitions`);

  const match = (data.transitions ?? []).find(
    (tr) => tr.to?.statusCategory?.key === targetCategory
  );

  if (!match) {
    throw new Error(
      `No workflow transition found on ${issueKey} to status category "${targetCategory}".`
    );
  }

  await jiraRequest<void>(route`/rest/api/3/issue/${issueKey}/transitions`, {
    method: 'POST',
    body: { transition: { id: match.id } },
  });

  return { transitioned: true, statusName: match.to.name };
}

export async function assignJiraIssue(
  issueKey: string,
  accountId: string | null
): Promise<void> {
  await jiraRequest<void>(route`/rest/api/3/issue/${issueKey}/assignee`, {
    method: 'PUT',
    body: { accountId },
  });
}

export async function deleteIssueLink(linkId: string): Promise<void> {
  await jiraRequest<void>(route`/rest/api/3/issueLink/${linkId}`, {
    method: 'DELETE',
  });
}

export async function addJiraIssueComment(
  issueKey: string,
  adfDocument: Record<string, unknown>
): Promise<{ id: string }> {
  return jiraRequest<{ id: string }>(
    route`/rest/api/3/issue/${issueKey}/comment`,
    {
      method: 'POST',
      body: { body: adfDocument },
    }
  );
}

export interface ImportCandidateIssue {
  key: string;
  summary: string;
  statusName: string;
  issueTypeName: string;
  assigneeName: string;
  labels: string[];
}

export async function searchIssuesByJql(
  jql: string,
  maxResults = 40
): Promise<ImportCandidateIssue[]> {
  const res = await jiraRequest<{
    issues?: Array<{
      key: string;
      fields: {
        summary?: string;
        status?: { name?: string };
        issuetype?: { name?: string };
        assignee?: { displayName?: string } | null;
        labels?: string[];
      };
    }>;
  }>(route`/rest/api/3/search/jql`, {
    method: 'POST',
    body: {
      jql,
      maxResults,
      fields: ['summary', 'status', 'issuetype', 'assignee', 'labels'],
    },
  });

  return (res.issues ?? []).map((i) => ({
    key: i.key,
    summary: i.fields.summary ?? '(No summary)',
    statusName: i.fields.status?.name ?? 'Unknown',
    issueTypeName: i.fields.issuetype?.name ?? 'Task',
    assigneeName: i.fields.assignee?.displayName ?? 'Unassigned',
    labels: i.fields.labels ?? [],
  }));
}

/**
 * Safely appends labels to an existing Jira issue without wiping customer labels.
 */
export async function addLabelsToIssue(
  issueKey: string,
  labels: string[]
): Promise<void> {
  if (labels.length === 0) return;
  await jiraRequest<void>(route`/rest/api/3/issue/${issueKey}`, {
    method: 'PUT',
    body: {
      update: {
        labels: labels.map((label) => ({ add: label })),
      },
    },
  });
}

export async function assertProjectPermission(
  projectKey: string,
  permission: 'EDIT_ISSUES' | 'ADMINISTER_PROJECTS' | 'BROWSE_PROJECTS' = 'EDIT_ISSUES'
): Promise<void> {
  const cleanKey = projectKey.trim().toUpperCase();
  if (!cleanKey) {
    throw new Error('Project key is required to verify Jira permissions.');
  }
  const resp = await jiraRequest<{
    permissions?: Record<string, { havePermission?: boolean }>;
  }>(
    route`/rest/api/3/mypermissions?projectKey=${cleanKey}&permissions=${permission}`,
    { authMode: 'user' }
  );
  if (!resp?.permissions?.[permission]?.havePermission) {
    throw new Error(
      `Permission denied: Jira permission ${permission} in project ${cleanKey} is required for this PointZero action.`
    );
  }
}

export async function hasGlobalAdminPermission(): Promise<boolean> {
  try {
    const resp = await jiraRequest<{
      permissions?: Record<string, { havePermission?: boolean }>;
    }>(
      route`/rest/api/3/mypermissions?permissions=ADMINISTER`,
      { authMode: 'user' }
    );
    return Boolean(resp?.permissions?.ADMINISTER?.havePermission);
  } catch {
    return false;
  }
}

export async function assertGlobalAdminPermission(): Promise<void> {
  const isAdmin = await hasGlobalAdminPermission();
  if (!isAdmin) {
    throw new Error(
      'Permission denied: Jira global ADMINISTER permission is required to bootstrap the first operational approver.',
    );
  }
}