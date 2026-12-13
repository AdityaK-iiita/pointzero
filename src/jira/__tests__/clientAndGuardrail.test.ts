import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockUserRequestJira = vi.fn();
const mockAppRequestJira = vi.fn();

vi.mock('@forge/api', () => ({
  default: {
    asUser: () => ({ requestJira: mockUserRequestJira }),
    asApp: () => ({ requestJira: mockAppRequestJira }),
  },
  route: (strings: TemplateStringsArray, ...values: unknown[]) =>
    strings.reduce((acc, s, i) => acc + s + (values[i] ?? ''), ''),
}));

import { route } from '@forge/api';
import { jiraRequest } from '../client';
import { processDependencyGuardrailEvent } from '../guardrailTriggers';

describe('Jira client auth routing, retries, and guardrail loop protection', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('routes authMode=app to api.asApp() and defaults to api.asUser()', async () => {
    mockAppRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => JSON.stringify({ ok: 'app' }),
    });
    mockUserRequestJira.mockResolvedValue({
      ok: true,
      status: 200,
      headers: new Headers(),
      text: async () => JSON.stringify({ ok: 'user' }),
    });

    const appRes = await jiraRequest<{ ok: string }>(route`/rest/api/3/issue/PZ-1`, {
      authMode: 'app',
    });
    const userRes = await jiraRequest<{ ok: string }>(route`/rest/api/3/issue/PZ-1`);

    expect(appRes.ok).toBe('app');
    expect(userRes.ok).toBe('user');
    expect(mockAppRequestJira).toHaveBeenCalledTimes(1);
    expect(mockUserRequestJira).toHaveBeenCalledTimes(1);
  });

  it('retries transient 503 responses and succeeds on recovery', async () => {
    mockAppRequestJira
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: new Headers({ 'Retry-After': '0' }),
        text: async () => 'Service Unavailable',
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        text: async () => JSON.stringify({ recovered: true }),
      });

    const res = await jiraRequest<{ recovered: boolean }>(
      route`/rest/api/3/issue/PZ-1`,
      { authMode: 'app' },
      2
    );

    expect(res.recovered).toBe(true);
    expect(mockAppRequestJira).toHaveBeenCalledTimes(2);
  });

  it('ignores selfGenerated guardrail events to prevent infinite comment/update loops', async () => {
    const fetchSingleIssue = vi.fn();
    const res = await processDependencyGuardrailEvent(
      {
        eventType: 'avi:jira:updated:issue',
        selfGenerated: true,
        issue: { key: 'PZ-1' },
      },
      {
        fetchSingleIssue,
        getIssueOpsValue: vi.fn(),
        evaluateCutoverIssue: vi.fn(),
        getGuardrailState: vi.fn(),
        setGuardrailState: vi.fn(),
        postGuardrailComment: vi.fn(),
      }
    );

    expect(res.action).toBe('IGNORED');
    expect(fetchSingleIssue).not.toHaveBeenCalled();
  });
});
