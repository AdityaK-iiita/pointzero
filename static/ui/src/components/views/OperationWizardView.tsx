import React, { useEffect, useState } from 'react';
import { pointzeroApi } from '../../services/pointzeroApi';
import {
  BackendOperationalTask,
  BackendRecoveryPath,
  ImportCandidateIssue,
  JiraProjectSummary,
  OperationDraft,
  OperationRecord,
  ReversibilityClass,
} from '../../types';
import { backendOperationToRecord, coreBundleToOperationRecord } from '../../utils/operationAdapter';
import {
  JiraIssueChip,
  JiraProjectBadge,
  JiraStatusLozenge,
  UserAvatarChip,
} from '../shell/JiraPrimitives';

interface Props {
  forgeAvailable: boolean;
  projects: JiraProjectSummary[];
  selectedProject: string;
  isVerifiedApprover?: boolean | null;
  approverCount?: number | null;
  onGoToAdministration?: () => void;
  onCancel: () => void;
  onCreatedCoreOperation: (op: OperationRecord, partialWarning?: string) => void;
  onCreatedCutoverPlan: (planId: string) => Promise<void>;
  onToast: (msg: string) => void;
}

const DRAFT_STORAGE_KEY = 'pz_operation_creation_draft_v2';

const STEPS = [
  { num: 1 as const, title: 'Define the Change', subtitle: 'Name, objective, outcome & scope' },
  { num: 2 as const, title: 'Connect Engineering Work', subtitle: 'Jira project & issue search' },
  { num: 3 as const, title: 'Configure Execution', subtitle: 'Tasks, durations & window caps' },
  { num: 4 as const, title: 'Operational Conditions', subtitle: 'Recovery paths & boundaries' },
  { num: 5 as const, title: 'Review & Create', subtitle: 'Backend validation & persistence' },
];

function createEmptyDraft(defaultProject: string): OperationDraft {
  return {
    id: `draft-${Date.now()}`,
    savedAt: new Date().toISOString(),
    currentStep: 1,
    name: '',
    category: 'FIRMWARE_DEPLOYMENT',
    objective: '',
    expectedOutcome: '',
    successCriteria: [''],
    scopeIncluded: [''],
    scopeExcluded: [],
    owner: '',
    approver: '',
    jiraProjectKey: defaultProject || '',
    linkedJiraKeys: [],
    systemsAndComponents: [],
    windowCapMinutes: 180,
    rtoBudgetMinutes: 120,
    tasks: [],
    conditions: [],
    recoverySummary: '',
    pnrDefinition: '',
  };
}

export const OperationWizardView: React.FC<Props> = ({
  forgeAvailable,
  projects,
  selectedProject,
  isVerifiedApprover,
  approverCount,
  onGoToAdministration,
  onCancel,
  onCreatedCoreOperation,
  onCreatedCutoverPlan,
  onToast,
}) => {
  const [targetKind, setTargetKind] = useState<'CORE_OPERATION' | 'CUTOVER_PLAN'>(
    'CORE_OPERATION'
  );
  const [planSlugInput, setPlanSlugInput] = useState('');

  const [draft, setDraft] = useState<OperationDraft>(() => {
    try {
      const saved = window.localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) return JSON.parse(saved) as OperationDraft;
    } catch {
      // ignore storage errors
    }
    return createEmptyDraft(selectedProject);
  });

  const [hasSavedDraft, setHasSavedDraft] = useState<boolean>(() => {
    try {
      return Boolean(window.localStorage.getItem(DRAFT_STORAGE_KEY));
    } catch {
      return false;
    }
  });

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  // Step 2 Jira issue search state
  const [jiraSearchQuery, setJiraSearchQuery] = useState('');
  const [jiraEpicKey, setJiraEpicKey] = useState('');
  const [jiraCandidates, setJiraCandidates] = useState<ImportCandidateIssue[]>([]);
  const [searchingJira, setSearchingJira] = useState(false);
  const [jiraSearchError, setJiraSearchError] = useState<string | null>(null);

  // Step 3 Task builder state
  const [taskSummary, setTaskSummary] = useState('');
  const [taskStage, setTaskStage] = useState('Stage 1');
  const [taskAssignee, setTaskAssignee] = useState('ops-engineer');
  const [taskMinutes, setTaskMinutes] = useState(20);
  const [taskRev, setTaskRev] = useState<ReversibilityClass>('REVERSIBLE');

  useEffect(() => {
    if (!draft.jiraProjectKey && selectedProject) {
      setDraft((d) => ({ ...d, jiraProjectKey: selectedProject }));
    }
  }, [selectedProject, draft.jiraProjectKey]);

  const saveDraftLocally = () => {
    const updated: OperationDraft = {
      ...draft,
      savedAt: new Date().toISOString(),
    };
    setDraft(updated);
    try {
      window.localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(updated));
      setHasSavedDraft(true);
      onToast('Operation draft saved locally in this browser.');
    } catch {
      onToast('Unable to save draft to browser storage.');
    }
  };

  const resetDraft = () => {
    try {
      window.localStorage.removeItem(DRAFT_STORAGE_KEY);
    } catch {
      // ignore
    }
    setHasSavedDraft(false);
    setDraft(createEmptyDraft(selectedProject));
  };

  const cleanSuccessCriteria = draft.successCriteria.map((s) => s.trim()).filter(Boolean);
  const cleanScopeIncluded = draft.scopeIncluded.map((s) => s.trim()).filter(Boolean);
  const cleanScopeExcluded = draft.scopeExcluded.map((s) => s.trim()).filter(Boolean);

  const step1Errors: string[] = [];
  if (!draft.name.trim()) step1Errors.push('Name is required.');
  if (targetKind === 'CORE_OPERATION') {
    if (!draft.objective.trim()) step1Errors.push('Description / objective is required.');
    if (!draft.expectedOutcome.trim()) step1Errors.push('Outcome description is required.');
    if (cleanSuccessCriteria.length === 0) {
      step1Errors.push('At least one success criterion is required.');
    }
    if (cleanScopeIncluded.length === 0) {
      step1Errors.push('At least one included scope item is required.');
    }
  } else {
    const slug = (planSlugInput || draft.name).trim().toLowerCase().replace(/[^a-z0-9-_]+/g, '-');
    if (!draft.jiraProjectKey) step1Errors.push('Jira Project is required for a Cutover Plan.');
    if (!/^[a-z0-9][a-z0-9-_]{0,63}$/.test(slug)) {
      step1Errors.push('Valid lowercase plan slug is required.');
    }
  }

  const handleSearchJira = async () => {
    if (!forgeAvailable || !draft.jiraProjectKey) return;
    setSearchingJira(true);
    setJiraSearchError(null);
    try {
      const res = await pointzeroApi.searchJiraIssuesForImport({
        projectKey: draft.jiraProjectKey,
        planSlug:
          (planSlugInput || draft.name)
            .trim()
            .toLowerCase()
            .replace(/[^a-z0-9-_]+/g, '-') || 'new-op',
        epicKey: jiraEpicKey.trim() || undefined,
        customJql: jiraSearchQuery.trim() || undefined,
      });
      setJiraCandidates(res.issues);
    } catch (e) {
      setJiraSearchError(e instanceof Error ? e.message : 'Jira search failed.');
    } finally {
      setSearchingJira(false);
    }
  };

  const handleCreate = async () => {
    if (!forgeAvailable) {
      setSubmitError('Forge host is required to create Operations or Cutover Plans.');
      return;
    }
    if (step1Errors.length > 0) {
      setSubmitError('Resolve Step 1 validation errors before submitting.');
      return;
    }

    setSubmitting(true);
    setSubmitError(null);

    try {
      if (targetKind === 'CUTOVER_PLAN') {
        const slug = (planSlugInput || draft.name)
          .trim()
          .toLowerCase()
          .replace(/[^a-z0-9-_]+/g, '-')
          .replace(/^-+|-+$/g, '')
          .slice(0, 64);

        const saved = await pointzeroApi.createOrUpdatePlan({
          projectKey: draft.jiraProjectKey,
          planSlug: slug,
          name: draft.name.trim(),
          windowMinutes: draft.windowCapMinutes,
          rtoMinutes: Math.min(draft.rtoBudgetMinutes, draft.windowCapMinutes),
        });

        if (draft.linkedJiraKeys.length > 0) {
          await pointzeroApi.importJiraIssuesToPlan({
            planId: saved.id,
            issueKeys: draft.linkedJiraKeys,
            defaultPhase: 'CUTOVER',
            defaultPlannedMinutes: 20,
            defaultReversibility: 'REVERSIBLE',
            defaultConsumesRto: true,
          });
        }

        try {
          window.localStorage.removeItem(DRAFT_STORAGE_KEY);
        } catch {
          // ignore
        }
        onToast(`Created Cutover Plan "${saved.name}" (${saved.plan_slug}).`);
        await onCreatedCutoverPlan(saved.id);
        return;
      }

      const uniqueResources = Array.from(
        new Set(
          draft.tasks
            .map((t) => t.assignee.trim())
            .filter(Boolean)
        )
      ).map((resourceId) => ({ resourceId, availableUnits: 1 }));

      const startIso = new Date().toISOString();
      const endIso = new Date(
        Date.now() + Math.max(15, draft.windowCapMinutes || 180) * 60 * 1000
      ).toISOString();
      const windowRange = { earliestStartAt: startIso, latestFinishAt: endIso };

      // Create Core Versioned Operation via createOperation
      const created = await pointzeroApi.createOperation({
        name: draft.name.trim(),
        description: draft.objective.trim(),
        outcome: {
          description: draft.expectedOutcome.trim(),
          successCriteria: cleanSuccessCriteria,
        },
        scope: {
          included: cleanScopeIncluded,
          excluded: cleanScopeExcluded,
        },
        jiraProjectKey: draft.jiraProjectKey.trim() || null,
        linkedJiraKeys: draft.linkedJiraKeys,
        window: windowRange,
        resourceCapacities: uniqueResources,
      });

      let aggregate = null;
      let partialWarning: string | undefined;
      if (draft.tasks.length > 0 || draft.recoverySummary.trim()) {
        const tasks: BackendOperationalTask[] = draft.tasks.map((t, idx) => ({
          id: t.id || `task-${idx + 1}`,
          operationId: created.id,
          name: t.summary,
          description: t.stage,
          lifecycle: 'NOT_STARTED',
          dependencies:
            t.predecessors.length > 0
              ? t.predecessors.map((predId) => ({
                  predecessorTaskId: predId,
                  relationship: 'FINISH_TO_START',
                }))
              : idx > 0
                ? [
                    {
                      predecessorTaskId: draft.tasks[idx - 1].id || `task-${idx}`,
                      relationship: 'FINISH_TO_START',
                    },
                  ]
                : [],
          requiredResources: t.assignee.trim()
            ? [{ resourceId: t.assignee.trim(), requiredUnits: 1 }]
            : [],
          duration: {
            minimumMinutes: Math.max(1, Math.round(t.plannedMinutes * 0.8)),
            expectedMinutes: t.plannedMinutes,
            maximumMinutes: Math.max(t.plannedMinutes, Math.round(t.plannedMinutes * 1.3)),
          },
          reversibility: t.reversibility,
        }));

        const recoveryPaths: BackendRecoveryPath[] = draft.recoverySummary.trim()
          ? [
              {
                id: 'rec-initial-1',
                operationId: created.id,
                name: 'Primary Recovery Path',
                trigger: {
                  id: 'trig-initial-1',
                  type: 'MANUAL_ABORT',
                  description: draft.pnrDefinition.trim() || 'Operator-triggered recovery',
                  sourceTaskIds: [],
                },
                prerequisites: [],
                recoveryTaskIds: [],
                outcome: {
                  description: draft.recoverySummary.trim(),
                  acceptableStateCriteria: ['Service restored to baseline operational state'],
                },
                durationEstimate: {
                  minimumMinutes: 5,
                  expectedMinutes: Math.min(30, Math.max(10, draft.rtoBudgetMinutes || 20)),
                  maximumMinutes: Math.max(15, draft.rtoBudgetMinutes || 60),
                },
                maximumDurationMinutes: Math.max(15, draft.rtoBudgetMinutes || 60),
              },
            ]
          : [];

        try {
          aggregate = await pointzeroApi.configureOperation({
            operationId: created.id,
            tasks,
            recoveryPaths,
            prerequisiteChecks: [],
            jiraProjectKey: draft.jiraProjectKey.trim() || null,
            linkedJiraKeys: draft.linkedJiraKeys,
            window: windowRange,
            resourceCapacities: uniqueResources,
          });
        } catch (cfgErr) {
          partialWarning = `Operation created in DRAFT (${created.id.slice(0, 8)}), but initial tasks/recovery could not be saved: ${
            cfgErr instanceof Error ? cfgErr.message : 'Configuration rejected'
          }`;
        }
      }

      try {
        window.localStorage.removeItem(DRAFT_STORAGE_KEY);
      } catch {
        // ignore
      }

      const record = coreBundleToOperationRecord({
        operation: created,
        aggregate,
        transitionEvents: [],
      });
      onToast(
        partialWarning ??
          `Created Core Operation ${record.code} in DRAFT state (v${created.stateVersion}).`
      );
      onCreatedCoreOperation(record, partialWarning);
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Backend creation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="pz-wizard-page">
      <div style={{ marginBottom: 6 }}>
        <button type="button" className="pz-link-btn" onClick={onCancel}>
          ← OPERATIONS
        </button>
      </div>

      <div className="pz-wizard-header">
        <div>
          <h1 className="pz-display-h1">New operation</h1>
          <p className="pz-display-sub">
            Five steps. Progress is validated at each step against Forge SQL contracts (
            <code>createOperation</code> / <code>createOrUpdatePlan</code>), and nothing is assumed.
          </p>
        </div>

        <div className="pz-btn-group">
          {hasSavedDraft && (
            <button type="button" className="pz-btn pz-btn-sm" onClick={resetDraft}>
              Discard draft
            </button>
          )}
          <button type="button" className="pz-btn pz-btn-sm" onClick={saveDraftLocally}>
            SAVE DRAFT
          </button>
        </div>
      </div>

      <div className="pz-wiz-stepper-bar" role="tablist">
        {STEPS.map((s) => {
          const active = draft.currentStep === s.num;
          const done = draft.currentStep > s.num;
          return (
            <button
              key={s.num}
              type="button"
              role="tab"
              aria-selected={active}
              className={`pz-wiz-step-tab ${active ? 'is-active' : ''} ${done ? 'is-done' : ''}`}
              onClick={() => setDraft((d) => ({ ...d, currentStep: s.num }))}
            >
              <span className="pz-wiz-step-code">
                {String(s.num).padStart(2, '0')} {s.title}
              </span>
            </button>
          );
        })}
      </div>

      {targetKind === 'CORE_OPERATION' && isVerifiedApprover === false && (
        <div
          className="pz-warning-strip"
          style={{
            marginBottom: 12,
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 10,
          }}
        >
          <span>
            <strong>Operational Approver Role Needed for Full Configuration:</strong>{' '}
            {approverCount === 0
              ? 'No Operational Approver has been configured on this site yet.'
              : 'Your account is not currently an Operational Approver.'}{' '}
            You can draft an Operation now, or grant approver rights first so tasks, safety rules, and recovery paths persist cleanly.
          </span>
          {onGoToAdministration && (
            <button
              type="button"
              className="pz-btn pz-btn-sm"
              onClick={onGoToAdministration}
            >
              Open Operational Approvers →
            </button>
          )}
        </div>
      )}

      {submitError && (
        <div className="pz-error-banner" role="alert">
          <span>{submitError}</span>
        </div>
      )}

      <div className="pz-wiz-card">
        {draft.currentStep === 1 && (
          <div className="pz-stack-md">
            <div className="pz-panel-head">
              <div>
                <h3>Step 1 — Define the Change</h3>
                <p className="pz-muted">
                  Choose an Assurance Operation (recommended for safety checks &amp; sign-off) or a time-boxed Cutover Schedule.
                </p>
              </div>
              {targetKind === 'CORE_OPERATION' && (
                <button
                  type="button"
                  className="pz-btn pz-btn-sm"
                  onClick={() =>
                    setDraft((d) => ({
                      ...d,
                      name: d.name || 'Firmware v4.2 Staged Line Update',
                      objective:
                        d.objective ||
                        'Coordinate staged firmware deployment across controller units with rollback verification.',
                      expectedOutcome:
                        d.expectedOutcome ||
                        'All target controller groups operating on validated firmware v4.2 with telemetry nominal.',
                      successCriteria:
                        d.successCriteria.filter((s) => s.trim()).length > 0
                          ? d.successCriteria
                          : ['All stages verified nominal', 'Rollback fallback image validated'],
                      scopeIncluded:
                        d.scopeIncluded.filter((s) => s.trim()).length > 0
                          ? d.scopeIncluded
                          : ['Production Controller Line A & B'],
                      tasks:
                        d.tasks.length > 0
                          ? d.tasks
                          : [
                              {
                                id: 'stage-1',
                                summary: 'Deploy & validate Group 1 controllers',
                                stage: 'Stage 1',
                                assignee: 'firmware-engineering',
                                plannedMinutes: 30,
                                predecessors: [],
                                reversibility: 'REVERSIBLE',
                              },
                              {
                                id: 'stage-2',
                                summary: 'Expand deployment to Group 2 & verify',
                                stage: 'Stage 2',
                                assignee: 'controls-hardware-eng',
                                plannedMinutes: 35,
                                predecessors: ['stage-1'],
                                reversibility: 'COMPENSATABLE',
                              },
                            ],
                      recoverySummary:
                        d.recoverySummary ||
                        'Revert controller group to signed v4.1 fallback image.',
                      pnrDefinition:
                        d.pnrDefinition ||
                        'Before permanent flash commit on Group 2',
                    }))
                  }
                >
                  Pre-fill Example
                </button>
              )}
            </div>

            <div className="pz-form-grid-2">
              <label className="pz-field">
                <span>Operation Mode</span>
                <select
                  value={targetKind}
                  onChange={(e) =>
                    setTargetKind(e.target.value as 'CORE_OPERATION' | 'CUTOVER_PLAN')
                  }
                >
                  <option value="CORE_OPERATION">
                    Assurance Operation (Safety Checks, Approval &amp; Recovery)
                  </option>
                  <option value="CUTOVER_PLAN">
                    Jira Cutover Schedule (Time-Boxed Window &amp; Critical Path)
                  </option>
                </select>
              </label>

              <label className="pz-field">
                <span>
                  Name <em className="pz-req">*Required</em>
                </span>
                <input
                  type="text"
                  value={draft.name}
                  placeholder="e.g., Production Controller Firmware v4.2 Rollout"
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                />
              </label>
            </div>

            {targetKind === 'CUTOVER_PLAN' && (
              <label className="pz-field">
                <span>Plan Slug (lowercase, hyphens/underscores)</span>
                <input
                  type="text"
                  value={planSlugInput}
                  placeholder="e.g., fw-v42-rollout"
                  onChange={(e) => setPlanSlugInput(e.target.value)}
                />
              </label>
            )}

            <label className="pz-field">
              <span>
                Description / Objective {targetKind === 'CORE_OPERATION' && <em className="pz-req">*Required</em>}
              </span>
              <textarea
                rows={3}
                value={draft.objective}
                placeholder="Describe the change, operational boundaries, and context…"
                onChange={(e) => setDraft((d) => ({ ...d, objective: e.target.value }))}
              />
            </label>

            {targetKind === 'CORE_OPERATION' && (
              <>
                <label className="pz-field">
                  <span>
                    Expected Outcome Description <em className="pz-req">*Required</em>
                  </span>
                  <textarea
                    rows={2}
                    value={draft.expectedOutcome}
                    placeholder="Verified end-state criteria…"
                    onChange={(e) =>
                      setDraft((d) => ({ ...d, expectedOutcome: e.target.value }))
                    }
                  />
                </label>

                <div className="pz-form-grid-2">
                  <div className="pz-field">
                    <span>
                      Success Criteria <em className="pz-req">*At least 1 required</em>
                    </span>
                    {draft.successCriteria.map((item, idx) => (
                      <div key={idx} className="pz-list-input-row">
                        <input
                          type="text"
                          value={item}
                          placeholder={`Criterion ${idx + 1}`}
                          onChange={(e) => {
                            const next = [...draft.successCriteria];
                            next[idx] = e.target.value;
                            setDraft((d) => ({ ...d, successCriteria: next }));
                          }}
                        />
                        {draft.successCriteria.length > 1 && (
                          <button
                            type="button"
                            className="pz-btn pz-btn-sm"
                            onClick={() =>
                              setDraft((d) => ({
                                ...d,
                                successCriteria: d.successCriteria.filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            ×
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      className="pz-link-btn"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          successCriteria: [...d.successCriteria, ''],
                        }))
                      }
                    >
                      + Add Success Criterion
                    </button>
                  </div>

                  <div className="pz-field">
                    <span>
                      Scope Included <em className="pz-req">*At least 1 required</em>
                    </span>
                    {draft.scopeIncluded.map((item, idx) => (
                      <div key={idx} className="pz-list-input-row">
                        <input
                          type="text"
                          value={item}
                          placeholder={`Included system/group ${idx + 1}`}
                          onChange={(e) => {
                            const next = [...draft.scopeIncluded];
                            next[idx] = e.target.value;
                            setDraft((d) => ({ ...d, scopeIncluded: next }));
                          }}
                        />
                        {draft.scopeIncluded.length > 1 && (
                          <button
                            type="button"
                            className="pz-btn pz-btn-sm"
                            onClick={() =>
                              setDraft((d) => ({
                                ...d,
                                scopeIncluded: d.scopeIncluded.filter((_, i) => i !== idx),
                              }))
                            }
                          >
                            ×
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      className="pz-link-btn"
                      onClick={() =>
                        setDraft((d) => ({
                          ...d,
                          scopeIncluded: [...d.scopeIncluded, ''],
                        }))
                      }
                    >
                      + Add Included Scope
                    </button>
                  </div>
                </div>
              </>
            )}

            {step1Errors.length > 0 && (
              <div className="pz-warning-strip">
                <strong>Validation:</strong> {step1Errors.join(' ')}
              </div>
            )}
          </div>
        )}

        {draft.currentStep === 2 && (
          <div className="pz-stack-md">
            <div className="pz-panel-head">
              <div>
                <h3>Step 2 — Connect Engineering Work</h3>
                <p className="pz-muted">
                  Search live Jira issues via <code>searchJiraIssuesForImport</code>. (Importing issues applies to Cutover Plans via <code>importJiraIssuesToPlan</code>.)
                </p>
              </div>
            </div>

            <label className="pz-field">
              <span>Jira Project</span>
              <select
                value={draft.jiraProjectKey}
                onChange={(e) =>
                  setDraft((d) => ({ ...d, jiraProjectKey: e.target.value }))
                }
              >
                <option value="">Select a Jira project…</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.key}>
                    {p.key} — {p.name}
                  </option>
                ))}
              </select>
            </label>

            <div className="pz-panel-sub">
              <div className="pz-panel-head" style={{ marginBottom: 8 }}>
                <div className="pz-muted-label">Search Live Jira Issues</div>
                {draft.jiraProjectKey && <JiraProjectBadge projectKey={draft.jiraProjectKey} />}
              </div>

              {jiraSearchError && (
                <div className="pz-error-banner" role="alert">
                  <span>{jiraSearchError}</span>
                </div>
              )}

              <div className="pz-composer-row">
                <input
                  type="text"
                  placeholder="Optional Epic Key"
                  value={jiraEpicKey}
                  onChange={(e) => setJiraEpicKey(e.target.value)}
                  style={{ width: 180 }}
                />
                <input
                  type="text"
                  placeholder="Optional JQL query…"
                  value={jiraSearchQuery}
                  onChange={(e) => setJiraSearchQuery(e.target.value)}
                  style={{ flex: 1 }}
                />
                <button
                  type="button"
                  className="pz-btn pz-btn-sm pz-btn-primary"
                  disabled={!forgeAvailable || !draft.jiraProjectKey || searchingJira}
                  onClick={() => void handleSearchJira()}
                >
                  {searchingJira ? 'Searching Jira…' : 'Search Jira Issues'}
                </button>
              </div>

              {jiraCandidates.length > 0 && (
                <div className="pz-table-container" style={{ marginTop: 10 }}>
                  <table className="pz-eng-table">
                    <thead>
                      <tr>
                        <th style={{ width: 34 }}>Link</th>
                        <th>Jira Issue</th>
                        <th>Summary</th>
                        <th>Assignee</th>
                        <th>Jira Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {jiraCandidates.map((issue) => {
                        const checked = draft.linkedJiraKeys.includes(issue.key);
                        return (
                          <tr
                            key={issue.key}
                            className="pz-table-row-clickable"
                            onClick={() =>
                              setDraft((d) => ({
                                ...d,
                                linkedJiraKeys: checked
                                  ? d.linkedJiraKeys.filter((k) => k !== issue.key)
                                  : [...d.linkedJiraKeys, issue.key],
                              }))
                            }
                          >
                            <td>
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => {}}
                                aria-label={`Link ${issue.key}`}
                              />
                            </td>
                            <td>
                              <JiraIssueChip issueKey={issue.key} compact />
                            </td>
                            <td>{issue.summary}</td>
                            <td>
                              <UserAvatarChip name={issue.assigneeName || 'Unassigned'} />
                            </td>
                            <td>
                              <JiraStatusLozenge status={issue.statusName} />
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {draft.currentStep === 3 && (
          <div className="pz-stack-md">
            <div className="pz-panel-head">
              <div>
                <h3>Step 3 — Configure Execution</h3>
                <p className="pz-muted">
                  Configure Window/RTO caps (for Cutover Plans) or initial OperationalTasks (for Core Operations, persisted via <code>configureOperation</code> if you hold Approver authority).
                </p>
              </div>
            </div>

            {targetKind === 'CUTOVER_PLAN' ? (
              <div className="pz-form-grid-2">
                <label className="pz-field">
                  <span>Maintenance Window Cap (minutes)</span>
                  <input
                    type="number"
                    min={1}
                    max={43200}
                    value={draft.windowCapMinutes}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        windowCapMinutes: Math.max(1, Number(e.target.value) || 180),
                      }))
                    }
                  />
                </label>
                <label className="pz-field">
                  <span>RTO Budget (minutes)</span>
                  <input
                    type="number"
                    min={1}
                    max={43200}
                    value={draft.rtoBudgetMinutes}
                    onChange={(e) =>
                      setDraft((d) => ({
                        ...d,
                        rtoBudgetMinutes: Math.max(1, Number(e.target.value) || 120),
                      }))
                    }
                  />
                </label>
              </div>
            ) : (
              <>
                <div className="pz-panel-sub">
                  <div className="pz-muted-label">Add Operational Task</div>
                  <div className="pz-form-grid-2" style={{ marginTop: 8 }}>
                    <input
                      type="text"
                      placeholder="Task name…"
                      value={taskSummary}
                      onChange={(e) => setTaskSummary(e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="Description / stage…"
                      value={taskStage}
                      onChange={(e) => setTaskStage(e.target.value)}
                    />
                    <input
                      type="text"
                      placeholder="Resource ID"
                      value={taskAssignee}
                      onChange={(e) => setTaskAssignee(e.target.value)}
                    />
                    <div className="pz-btn-group">
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        value={taskMinutes}
                        onChange={(e) => setTaskMinutes(Math.max(1, Number(e.target.value) || 15))}
                        style={{ width: 80 }}
                      />
                      <select
                        value={taskRev}
                        onChange={(e) => setTaskRev(e.target.value as ReversibilityClass)}
                      >
                        <option value="REVERSIBLE">REVERSIBLE</option>
                        <option value="COMPENSATABLE">COMPENSATABLE</option>
                        <option value="IRREVERSIBLE">IRREVERSIBLE</option>
                      </select>
                      <button
                        type="button"
                        className="pz-btn pz-btn-sm pz-btn-primary"
                        disabled={!taskSummary.trim()}
                        onClick={() => {
                          setDraft((d) => ({
                            ...d,
                            tasks: [
                              ...d.tasks,
                              {
                                id: `task-${d.tasks.length + 1}`,
                                summary: taskSummary.trim(),
                                stage: taskStage.trim() || 'Stage 1',
                                assignee: taskAssignee.trim(),
                                plannedMinutes: taskMinutes,
                                reversibility: taskRev,
                                predecessors: [],
                              },
                            ],
                          }));
                          setTaskSummary('');
                        }}
                      >
                        + Add Task
                      </button>
                    </div>
                  </div>
                </div>

                {draft.tasks.length > 0 && (
                  <table className="pz-eng-table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Name</th>
                        <th>Resource</th>
                        <th>Expected Duration</th>
                        <th>Reversibility</th>
                      </tr>
                    </thead>
                    <tbody>
                      {draft.tasks.map((t) => (
                        <tr key={t.id}>
                          <td>
                            <code>{t.id}</code>
                          </td>
                          <td>{t.summary}</td>
                          <td>{t.assignee || 'None'}</td>
                          <td>{t.plannedMinutes}m</td>
                          <td>{t.reversibility}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}
          </div>
        )}

        {draft.currentStep === 4 && (
          <div className="pz-stack-md">
            <div className="pz-panel-head">
              <div>
                <h3>Step 4 — Define Operational Conditions &amp; Recovery</h3>
                <p className="pz-muted">
                  Core Operations can register an initial RecoveryPath via <code>configureOperation</code> (requires designated Operational Approver).
                </p>
              </div>
            </div>

            <label className="pz-field">
              <span>Recovery Outcome Description (Optional)</span>
              <textarea
                rows={2}
                value={draft.recoverySummary}
                placeholder="Describe expected recovery outcome if an abort is required…"
                onChange={(e) => setDraft((d) => ({ ...d, recoverySummary: e.target.value }))}
              />
            </label>

            <label className="pz-field">
              <span>Recovery Trigger / PNR Condition (Optional)</span>
              <input
                type="text"
                value={draft.pnrDefinition}
                placeholder="e.g., Trigger manual abort prior to irreversible step…"
                onChange={(e) => setDraft((d) => ({ ...d, pnrDefinition: e.target.value }))}
              />
            </label>
          </div>
        )}

        {draft.currentStep === 5 && (
          <div className="pz-stack-md">
            <div className="pz-panel-head">
              <div>
                <h3>Step 5 — Review and Persist to Forge Backend</h3>
                <p className="pz-muted">
                  {targetKind === 'CORE_OPERATION'
                    ? 'Calls createOperation (initial lifecycle: DRAFT, stateVersion: 0).'
                    : 'Calls createOrUpdatePlan and optionally importJiraIssuesToPlan.'}
                </p>
              </div>
            </div>

            <div className="pz-form-grid-2">
              <div className="pz-panel-sub">
                <div className="pz-muted-label">Summary</div>
                <p>
                  <strong>Target:</strong> {targetKind}
                </p>
                <p>
                  <strong>Name:</strong> {draft.name || '—'}
                </p>
                <p>
                  <strong>Objective:</strong> {draft.objective || '—'}
                </p>
              </div>
              <div className="pz-panel-sub">
                <div className="pz-muted-label">Configuration Scope</div>
                <p>
                  <strong>Jira Project:</strong> {draft.jiraProjectKey || '—'} · Linked issues:{' '}
                  {draft.linkedJiraKeys.length}
                </p>
                <p>
                  <strong>Configured Tasks:</strong> {draft.tasks.length}
                </p>
              </div>
            </div>
          </div>
        )}

        <div className="pz-step-nav-footer">
          <button
            type="button"
            className="pz-btn"
            disabled={draft.currentStep === 1 || submitting}
            onClick={() =>
              setDraft((d) => ({
                ...d,
                currentStep: Math.max(1, d.currentStep - 1) as OperationDraft['currentStep'],
              }))
            }
          >
            ← Back
          </button>

          <div className="pz-btn-group">
            <button
              type="button"
              className="pz-btn"
              disabled={submitting}
              onClick={saveDraftLocally}
            >
              Save Draft
            </button>
            {draft.currentStep < 5 ? (
              <button
                type="button"
                className="pz-btn pz-btn-primary"
                onClick={() =>
                  setDraft((d) => ({
                    ...d,
                    currentStep: Math.min(5, d.currentStep + 1) as OperationDraft['currentStep'],
                  }))
                }
              >
                Continue to Step {draft.currentStep + 1} →
              </button>
            ) : (
              <button
                type="button"
                className="pz-btn pz-btn-primary"
                disabled={!forgeAvailable || submitting || step1Errors.length > 0}
                onClick={() => void handleCreate()}
              >
                {submitting
                  ? 'Persisting to Forge SQL…'
                  : targetKind === 'CORE_OPERATION'
                    ? 'Create Operation (DRAFT)'
                    : 'Create Cutover Plan'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
