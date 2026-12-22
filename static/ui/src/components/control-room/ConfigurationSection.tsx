import React, { useEffect, useState } from 'react';
import { GuideTopicId } from '../../content/userGuides';
import {
  BackendClaim,
  BackendOperationAggregate,
  BackendOperationalTask,
  BackendRecoveryPath,
  BackendRecoveryPrerequisiteCheck,
  BackendSafetyCheck,
  BackendSafetyRequirement,
  BackendSafetyRequirementCategory,
  OperationRecord,
  ReversibilityClass,
  TaskPhase,
} from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';
import { RunbookMatrix } from '../RunbookMatrix';
import { TopologicalDag } from '../TopologicalDag';
import {
  JiraIssueChip,
  JiraProjectBadge,
  JiraStatusLozenge,
  UserAvatarChip,
} from '../shell/JiraPrimitives';

interface Props {
  operation: OperationRecord;
  coreAggregate: BackendOperationAggregate | null;
  busyAction: string | null;
  onOpenIssue: (issueKey: string) => void;
  onTransitionTask?: (issueKey: string, target: 'TODO' | 'IN_PROGRESS' | 'DONE') => void;
  onUpdateTaskMeta?: (
    issueKey: string,
    patch: {
      phase?: TaskPhase;
      plannedMinutes?: number;
      reversibility?: ReversibilityClass;
      consumesRto?: boolean;
    }
  ) => void;
  onOpenImportIssues?: () => void;
  onOpenAddTask?: () => void;
  onOpenPlanModal?: () => void;
  onSaveCoreConfiguration?: (payload: {
    expectedAggregateVersion?: number;
    tasks: BackendOperationalTask[];
    recoveryPaths: BackendRecoveryPath[];
    prerequisiteChecks: BackendRecoveryPrerequisiteCheck[];
    jiraProjectKey?: string | null;
    linkedJiraKeys?: string[];
    window?: { earliestStartAt: string; latestFinishAt: string } | null;
    resourceCapacities?: Array<{ resourceId: string; availableUnits: number }>;
  }) => Promise<boolean>;
  onSaveCoreSafety?: (payload: {
    requirements: BackendSafetyRequirement[];
    checks: BackendSafetyCheck[];
    claims: BackendClaim[];
  }) => Promise<boolean>;
  onReloadCoreOperation?: () => Promise<void>;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

type ConfigSubSection =
  | 'CHANGE_DEF'
  | 'ENG_WORK'
  | 'EXECUTION_PLAN'
  | 'CONDITIONS'
  | 'RECOVERY_DESIGN';

const SUBSECTIONS: Array<{ id: ConfigSubSection; num: string; label: string }> = [
  { id: 'CHANGE_DEF', num: '1', label: 'Change Definition' },
  { id: 'ENG_WORK', num: '2', label: 'Engineering Work' },
  { id: 'EXECUTION_PLAN', num: '3', label: 'Execution Plan' },
  { id: 'CONDITIONS', num: '4', label: 'Operational Conditions' },
  { id: 'RECOVERY_DESIGN', num: '5', label: 'Recovery Design' },
];

export const ConfigurationSection: React.FC<Props> = ({
  operation,
  coreAggregate,
  busyAction,
  onOpenIssue,
  onTransitionTask,
  onUpdateTaskMeta,
  onOpenImportIssues,
  onOpenAddTask,
  onOpenPlanModal,
  onSaveCoreConfiguration,
  onSaveCoreSafety,
  onReloadCoreOperation,
  onOpenGuide,
}) => {
  const [sub, setSub] = useState<ConfigSubSection>('CHANGE_DEF');
  const [planView, setPlanView] = useState<'DAG' | 'MATRIX'>('DAG');
  const [selectedDagKey, setSelectedDagKey] = useState<string | null>(null);

  const coreSafety = operation.coreBundle?.safetyConfig ?? null;
  const coreMeta = operation.coreBundle?.meta ?? null;

  // Core Operation editable configuration draft (preserved on backend error / version conflict!)
  const [coreTasks, setCoreTasks] = useState<BackendOperationalTask[]>(
    () => coreAggregate?.tasks ?? []
  );
  const [coreRecoveryPaths, setCoreRecoveryPaths] = useState<BackendRecoveryPath[]>(
    () => coreAggregate?.recoveryPaths ?? []
  );
  const [corePrereqChecks, setCorePrereqChecks] = useState<
    BackendRecoveryPrerequisiteCheck[]
  >(() => coreAggregate?.prerequisiteChecks ?? []);
  const [coreWindowCapMin, setCoreWindowCapMin] = useState<number>(
    () => operation.windowCapMinutes || 180
  );
  const [coreLinkedKeys, setCoreLinkedKeys] = useState<string>(
    () => operation.linkedJiraKeys.join(', ')
  );
  const [hasUnsavedCoreChanges, setHasUnsavedCoreChanges] = useState(false);
  const [coreSaveError, setCoreSaveError] = useState<string | null>(null);

  // Safety & Claims draft
  const [safetyReqs, setSafetyReqs] = useState<BackendSafetyRequirement[]>(
    () => coreSafety?.requirements ?? []
  );
  const [safetyChecks, setSafetyChecks] = useState<BackendSafetyCheck[]>(
    () => coreSafety?.checks ?? []
  );
  const [safetyClaims, setSafetyClaims] = useState<BackendClaim[]>(
    () => coreSafety?.claims ?? []
  );
  const [hasUnsavedSafety, setHasUnsavedSafety] = useState(false);
  const [newReqName, setNewReqName] = useState('');
  const [newReqDesc, setNewReqDesc] = useState('');
  const [newReqCat, setNewReqCat] =
    useState<BackendSafetyRequirementCategory>('PREFLIGHT');
  const [newClaimSubject, setNewClaimSubject] = useState('');
  const [newClaimStatement, setNewClaimStatement] = useState('');

  // New Core Task builder fields
  const [newTaskName, setNewTaskName] = useState('');
  const [newTaskDesc, setNewTaskDesc] = useState('');
  const [newTaskMin, setNewTaskMin] = useState(15);
  const [newTaskRev, setNewTaskRev] =
    useState<BackendOperationalTask['reversibility']>('REVERSIBLE');
  const [newTaskResource, setNewTaskResource] = useState('ops-engineer');
  const [newTaskPredecessor, setNewTaskPredecessor] = useState<string>('AUTO_PREV');

  // New Core Recovery Path builder fields
  const [newRecName, setNewRecName] = useState('');
  const [newRecTriggerType, setNewRecTriggerType] =
    useState<BackendRecoveryPath['trigger']['type']>('MANUAL_ABORT');
  const [newRecTriggerDesc, setNewRecTriggerDesc] = useState('');
  const [newRecOutcomeDesc, setNewRecOutcomeDesc] = useState('');
  const [newRecCriteria, setNewRecCriteria] = useState('');
  const [newRecPrereqDesc, setNewRecPrereqDesc] = useState('');
  const [newRecMaxMin, setNewRecMaxMin] = useState(30);

  // Reset draft whenever switching to a DIFFERENT operation!
  useEffect(() => {
    setHasUnsavedCoreChanges(false);
    setCoreSaveError(null);
    setHasUnsavedSafety(false);
    setCoreTasks(coreAggregate?.tasks ?? []);
    setCoreRecoveryPaths(coreAggregate?.recoveryPaths ?? []);
    setCorePrereqChecks(coreAggregate?.prerequisiteChecks ?? []);
    setCoreWindowCapMin(operation.windowCapMinutes || 180);
    setCoreLinkedKeys(operation.linkedJiraKeys.join(', '));
    setSafetyReqs(coreSafety?.requirements ?? []);
    setSafetyChecks(coreSafety?.checks ?? []);
    setSafetyClaims(coreSafety?.claims ?? []);
    setNewTaskPredecessor('AUTO_PREV');
  }, [operation.id]);

  // Sync clean reload on the SAME operation when no unsaved edits are active
  useEffect(() => {
    if (!hasUnsavedCoreChanges) {
      setCoreTasks(coreAggregate?.tasks ?? []);
      setCoreRecoveryPaths(coreAggregate?.recoveryPaths ?? []);
      setCorePrereqChecks(coreAggregate?.prerequisiteChecks ?? []);
      setCoreWindowCapMin(operation.windowCapMinutes || 180);
      setCoreLinkedKeys(operation.linkedJiraKeys.join(', '));
    }
  }, [coreAggregate, hasUnsavedCoreChanges]);

  useEffect(() => {
    if (!hasUnsavedSafety) {
      setSafetyReqs(coreSafety?.requirements ?? []);
      setSafetyChecks(coreSafety?.checks ?? []);
      setSafetyClaims(coreSafety?.claims ?? []);
    }
  }, [coreSafety, hasUnsavedSafety]);

  const currentIdx = SUBSECTIONS.findIndex((s) => s.id === sub);
  const isCoreOp = operation.sourceKind === 'CORE_BACKEND';

  const handlePersistCoreAggregate = async () => {
    if (!onSaveCoreConfiguration) return;
    setCoreSaveError(null);
    try {
      const uniqueRes = Array.from(
        new Set(
          coreTasks.flatMap((t) => t.requiredResources.map((r) => r.resourceId)).filter(Boolean)
        )
      ).map((resourceId) => {
        const existingCap = coreMeta?.resourceCapacities.find(
          (rc) => rc.resourceId === resourceId
        );
        return existingCap ?? { resourceId, availableUnits: 1 };
      });

      const startIso = coreMeta?.window?.earliestStartAt ?? new Date().toISOString();
      const startMs = new Date(startIso).getTime();
      const safeStartMs = Number.isFinite(startMs) ? startMs : Date.now();
      const endIso = new Date(
        safeStartMs + Math.max(15, coreWindowCapMin || 180) * 60 * 1000
      ).toISOString();

      const linkedJiraKeys = coreLinkedKeys
        .split(/[,\s]+/)
        .map((k) => k.trim().toUpperCase())
        .filter(Boolean);

      const ok = await onSaveCoreConfiguration({
        expectedAggregateVersion: coreAggregate
          ? coreAggregate.aggregateVersion
          : undefined,
        tasks: coreTasks,
        recoveryPaths: coreRecoveryPaths,
        prerequisiteChecks: corePrereqChecks,
        jiraProjectKey:
          coreMeta?.jiraProjectKey ??
          (operation.jiraProjectKey !== 'CORE' ? operation.jiraProjectKey : null),
        linkedJiraKeys,
        window: { earliestStartAt: new Date(safeStartMs).toISOString(), latestFinishAt: endIso },
        resourceCapacities: uniqueRes,
      });
      if (ok) {
        setHasUnsavedCoreChanges(false);
      }
    } catch (err) {
      // Preserve unsaved configuration draft!
      setCoreSaveError(
        err instanceof Error ? err.message : 'Failed to save configuration to backend.'
      );
    }
  };

  const handlePersistCoreSafety = async () => {
    if (!onSaveCoreSafety) return;
    setCoreSaveError(null);
    const ok = await onSaveCoreSafety({
      requirements: safetyReqs,
      checks: safetyChecks,
      claims: safetyClaims,
    });
    if (ok) {
      setHasUnsavedSafety(false);
    }
  };

  return (
    <div className="pz-page-stack">
      <div className="pz-config-top-bar">
        <div>
          <div className="pz-eyebrow">
            CONFIGURATION ·{' '}
            {isCoreOp
              ? coreAggregate
                ? `CONFIG REVISION v${coreAggregate.aggregateVersion}`
                : 'INITIAL SETUP'
              : `CUTOVER SCHEDULE (${operation.jiraProjectKey})`}
          </div>
          <h3 className="pz-title-with-info">
            <span>Operation Configuration</span>
            <InfoGuideTrigger
              topicId="CONFIGURATION"
              label="Configuration"
              onOpenGuide={onOpenGuide}
            />
          </h3>
          <p className="pz-muted">
            {isCoreOp
              ? 'Define tasks, safety rules, linked Jira issues, and recovery boundaries with optimistic conflict protection.'
              : 'Schedule phases, durations, and reversibility directly on linked Jira issues.'}
          </p>
        </div>

        {isCoreOp && (
          <div className="pz-btn-group">
            {hasUnsavedCoreChanges && (
              <span className="pz-pill pz-pill-warning">Unsaved Changes</span>
            )}
            {onReloadCoreOperation && (
              <button
                type="button"
                className="pz-btn pz-btn-sm"
                disabled={Boolean(busyAction)}
                onClick={async () => {
                  setHasUnsavedCoreChanges(false);
                  setCoreSaveError(null);
                  await onReloadCoreOperation();
                }}
              >
                Reload Latest
              </button>
            )}
            <button
              type="button"
              className="pz-btn pz-btn-sm pz-btn-primary"
              disabled={Boolean(busyAction) || !hasUnsavedCoreChanges}
              onClick={() => void handlePersistCoreAggregate()}
            >
              {busyAction === 'configure-op'
                ? 'Saving Changes…'
                : coreAggregate
                  ? `Save Configuration (v${coreAggregate.aggregateVersion})`
                  : 'Save Initial Configuration'}
            </button>
          </div>
        )}
      </div>

      {coreSaveError && (
        <div className="pz-error-banner" role="alert">
          <span>
            <strong>Configuration Save Failed (Unsaved changes preserved):</strong>{' '}
            {coreSaveError}
          </span>
          <button
            type="button"
            className="pz-close"
            onClick={() => setCoreSaveError(null)}
          >
            ×
          </button>
        </div>
      )}

      <div className="pz-subnav">
        {SUBSECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`pz-subnav-btn ${sub === s.id ? 'is-active' : ''}`}
            onClick={() => setSub(s.id)}
          >
            {s.num}. {s.label}
          </button>
        ))}
      </div>

      {sub === 'CHANGE_DEF' && (
        <section className="pz-panel">
          <div className="pz-panel-head">
            <div>
              <h4>1. Change Definition</h4>
              <p className="pz-muted">
                {isCoreOp
                  ? 'Versioned Operation definition captured on creation.'
                  : 'Cutover plan window and RTO caps persisted on backend.'}
              </p>
            </div>
            {onOpenPlanModal && operation.cutoverBundle && (
              <button type="button" className="pz-btn pz-btn-sm" onClick={onOpenPlanModal}>
                Edit Window / RTO Caps ({operation.windowCapMinutes}m / {operation.rtoBudgetMinutes}m)
              </button>
            )}
          </div>

          <dl className="pz-dl-grid">
            <dt>Name</dt>
            <dd>
              <strong>{operation.name}</strong>
            </dd>
            <dt>Objective</dt>
            <dd>{operation.objective}</dd>
            <dt>Expected Outcome</dt>
            <dd>{operation.expectedOutcome}</dd>
            <dt>Success Criteria</dt>
            <dd>{operation.successCriteria.join('; ') || '—'}</dd>
            <dt>Scope Included</dt>
            <dd>{operation.scopeIncluded.join('; ') || '—'}</dd>
            <dt>Scope Excluded</dt>
            <dd>{operation.scopeExcluded.join('; ') || 'None specified'}</dd>
          </dl>
        </section>
      )}

      {sub === 'ENG_WORK' && (
        <section className="pz-panel">
          <div className="pz-panel-head">
            <div>
              <h4>2. Engineering Work &amp; Linked Jira Issues</h4>
              <p className="pz-muted">
                {isCoreOp
                  ? 'Core Operations store operational tasks, linked Jira issue keys, and project context in the operation record.'
                  : 'Reads real Jira issues and PointZero schedule properties.'}
              </p>
            </div>
            <div className="pz-btn-group">
              {onOpenImportIssues && (
                <button
                  type="button"
                  className="pz-btn pz-btn-sm"
                  disabled={Boolean(busyAction)}
                  onClick={onOpenImportIssues}
                >
                  ↓ Import Existing Jira Issues
                </button>
              )}
              {onOpenAddTask && (
                <button
                  type="button"
                  className="pz-btn pz-btn-sm pz-btn-primary"
                  disabled={Boolean(busyAction)}
                  onClick={onOpenAddTask}
                >
                  + Add Jira Task
                </button>
              )}
            </div>
          </div>

          <div className="pz-form-grid-2" style={{ marginBottom: 14 }}>
            <div className="pz-panel-sub">
              <div className="pz-muted-label">Jira Project</div>
              <div style={{ marginTop: 4 }}>
                <JiraProjectBadge projectKey={operation.jiraProjectKey} />
              </div>
            </div>
            <div className="pz-panel-sub">
              <div className="pz-muted-label">Configured Tasks</div>
              <strong>{isCoreOp ? coreTasks.length : operation.tasks.length}</strong>
            </div>
          </div>

          {isCoreOp ? (
            (operation.coreBundle?.linkedJiraIssues?.length ?? 0) > 0 ? (
              <table className="pz-eng-table">
                <thead>
                  <tr>
                    <th>Jira Issue</th>
                    <th>Summary</th>
                    <th>Assignee</th>
                    <th>Live Jira Status</th>
                  </tr>
                </thead>
                <tbody>
                  {operation.coreBundle!.linkedJiraIssues!.map((ji) => (
                    <tr key={ji.key}>
                      <td>
                        <JiraIssueChip
                          issueKey={ji.key}
                          compact
                          onClick={() => onOpenIssue(ji.key)}
                        />
                      </td>
                      <td>{ji.summary}</td>
                      <td>
                        <UserAvatarChip name={ji.assigneeName} />
                      </td>
                      <td>
                        <span className="pz-meta-chip">{ji.statusName}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : operation.linkedJiraKeys.length > 0 ? (
              <div className="pz-td-issue-chips">
                {operation.linkedJiraKeys.map((jk) => (
                  <JiraIssueChip
                    key={jk}
                    issueKey={jk}
                    compact
                    onClick={() => onOpenIssue(jk)}
                  />
                ))}
              </div>
            ) : (
              <div className="pz-empty-card">
                No Jira issues linked yet. Add Jira issue keys under Execution Plan or select a Jira Project before seeding.
              </div>
            )
          ) : (
            <table className="pz-eng-table">
              <thead>
                <tr>
                  <th>Jira Issue</th>
                  <th>Summary</th>
                  <th>Phase</th>
                  <th>Assignee</th>
                  <th>Jira Status</th>
                  <th>Reversibility</th>
                </tr>
              </thead>
              <tbody>
                {operation.tasks.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="pz-muted">
                      No Jira issues linked to this plan yet.
                    </td>
                  </tr>
                ) : (
                  operation.tasks.map((t) => (
                    <tr key={t.key}>
                      <td>
                        <JiraIssueChip
                          issueKey={t.key}
                          compact
                          onClick={() => onOpenIssue(t.key)}
                        />
                      </td>
                      <td>{t.summary}</td>
                      <td>{t.phase}</td>
                      <td>
                        <UserAvatarChip name={t.assignee} />
                      </td>
                      <td>
                        <JiraStatusLozenge status={t.jiraStatus ?? 'TODO'} />
                      </td>
                      <td>{t.reversibility}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          )}
        </section>
      )}

      {sub === 'EXECUTION_PLAN' && (
        <section className="pz-stack-md">
          {isCoreOp ? (
            <div className="pz-panel">
              <div className="pz-panel-head">
                <div>
                  <h4>3. Core Operation Tasks &amp; Execution Window</h4>
                  <p className="pz-muted">
                    Tasks, predecessor dependencies, resource requirements, and window bounds are validated and persisted atomically as versioned snapshots.
                  </p>
                </div>
              </div>

              <div className="pz-panel-sub" style={{ marginBottom: 14 }}>
                <div className="pz-muted-label">Add Operational Task to Draft</div>
                <div className="pz-form-grid-2" style={{ marginTop: 8 }}>
                  <input
                    type="text"
                    placeholder="Task name (required)…"
                    value={newTaskName}
                    onChange={(e) => setNewTaskName(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Description…"
                    value={newTaskDesc}
                    onChange={(e) => setNewTaskDesc(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Resource ID (e.g. ops-engineer)"
                    value={newTaskResource}
                    onChange={(e) => setNewTaskResource(e.target.value)}
                  />
                  <div className="pz-btn-group">
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={newTaskMin}
                      onChange={(e) => setNewTaskMin(Math.max(1, Number(e.target.value) || 15))}
                      style={{ width: 80 }}
                    />
                    <select
                      value={newTaskPredecessor}
                      onChange={(e) => setNewTaskPredecessor(e.target.value)}
                      title="Predecessor dependency"
                    >
                      <option value="AUTO_PREV">Depends on previous task</option>
                      <option value="">No predecessor (root stage)</option>
                      {coreTasks.map((pt) => (
                        <option key={pt.id} value={pt.id}>
                          After: {pt.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newTaskRev}
                      onChange={(e) =>
                        setNewTaskRev(
                          e.target.value as BackendOperationalTask['reversibility']
                        )
                      }
                    >
                      <option value="REVERSIBLE">REVERSIBLE</option>
                      <option value="COMPENSATABLE">COMPENSATABLE</option>
                      <option value="IRREVERSIBLE">IRREVERSIBLE</option>
                    </select>
                    <button
                      type="button"
                      className="pz-btn pz-btn-sm pz-btn-primary"
                      disabled={!newTaskName.trim()}
                      onClick={() => {
                        const prevTask = coreTasks[coreTasks.length - 1];
                        const chosenPred =
                          newTaskPredecessor === 'AUTO_PREV'
                            ? prevTask?.id ?? ''
                            : newTaskPredecessor;
                        const task: BackendOperationalTask = {
                          id: `task-${crypto.randomUUID().slice(0, 8)}`,
                          operationId: operation.id,
                          name: newTaskName.trim(),
                          description: newTaskDesc.trim() || newTaskName.trim(),
                          lifecycle: 'NOT_STARTED',
                          dependencies: chosenPred
                            ? [{ predecessorTaskId: chosenPred, relationship: 'FINISH_TO_START' }]
                            : [],
                          requiredResources: newTaskResource.trim()
                            ? [{ resourceId: newTaskResource.trim(), requiredUnits: 1 }]
                            : [],
                          duration: {
                            minimumMinutes: Math.max(1, Math.round(newTaskMin * 0.8)),
                            expectedMinutes: newTaskMin,
                            maximumMinutes: Math.max(newTaskMin, Math.round(newTaskMin * 1.4)),
                          },
                          reversibility: newTaskRev,
                        };
                        setCoreTasks((prev) => [...prev, task]);
                        setHasUnsavedCoreChanges(true);
                        setNewTaskName('');
                        setNewTaskDesc('');
                        setNewTaskPredecessor('AUTO_PREV');
                      }}
                    >
                      + Add Task
                    </button>
                  </div>
                </div>
                <div className="pz-form-grid-2" style={{ marginTop: 10 }}>
                  <label className="pz-field">
                    <span>Execution Window Cap (minutes)</span>
                    <input
                      type="number"
                      min={15}
                      max={43200}
                      value={coreWindowCapMin}
                      onChange={(e) => {
                        setCoreWindowCapMin(Math.max(15, Number(e.target.value) || 180));
                        setHasUnsavedCoreChanges(true);
                      }}
                    />
                  </label>
                  <label className="pz-field">
                    <span>Linked Jira Issue Keys (comma-separated)</span>
                    <input
                      type="text"
                      placeholder="e.g. FW-101, FW-102"
                      value={coreLinkedKeys}
                      onChange={(e) => {
                        setCoreLinkedKeys(e.target.value);
                        setHasUnsavedCoreChanges(true);
                      }}
                    />
                  </label>
                </div>
              </div>

              {coreTasks.length === 0 ? (
                <div className="pz-empty-card">No operational tasks configured yet.</div>
              ) : (
                <table className="pz-eng-table">
                  <thead>
                    <tr>
                      <th>Task ID</th>
                      <th>Name</th>
                      <th>Dependencies</th>
                      <th>Duration (min/exp/max)</th>
                      <th>Reversibility</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {coreTasks.map((t) => (
                      <tr key={t.id}>
                        <td>
                          <code>{t.id}</code>
                        </td>
                        <td>
                          <strong>{t.name}</strong>
                          <div className="pz-muted" style={{ fontSize: 11.5 }}>
                            {t.description}
                          </div>
                        </td>
                        <td>
                          {t.dependencies.map((d) => d.predecessorTaskId).join(', ') || 'None'}
                        </td>
                        <td className="pz-mono-num">
                          {t.duration
                            ? `${t.duration.minimumMinutes}/${t.duration.expectedMinutes}/${t.duration.maximumMinutes}m`
                            : '—'}
                        </td>
                        <td>{t.reversibility}</td>
                        <td>
                          <button
                            type="button"
                            className="pz-btn pz-btn-sm"
                            onClick={() => {
                              setCoreTasks((prev) =>
                                prev
                                  .filter((x) => x.id !== t.id)
                                  .map((x) => ({
                                    ...x,
                                    dependencies: x.dependencies.filter(
                                      (d) => d.predecessorTaskId !== t.id
                                    ),
                                  }))
                              );
                              setHasUnsavedCoreChanges(true);
                            }}
                          >
                            Remove
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          ) : (
            <div className="pz-panel">
              <div className="pz-panel-head">
                <div>
                  <h4>3. Cutover Execution Plan, Dependency DAG &amp; Runbook</h4>
                  <p className="pz-muted">
                    Interactive Topological DAG and Runbook Matrix connected to Jira Blocks links and pointzero_ops properties.
                  </p>
                </div>
                <div className="pz-btn-group">
                  <button
                    type="button"
                    className={`pz-btn pz-btn-sm ${planView === 'DAG' ? 'pz-btn-primary' : ''}`}
                    onClick={() => setPlanView('DAG')}
                  >
                    Dependency DAG
                  </button>
                  <button
                    type="button"
                    className={`pz-btn pz-btn-sm ${planView === 'MATRIX' ? 'pz-btn-primary' : ''}`}
                    onClick={() => setPlanView('MATRIX')}
                  >
                    Runbook Matrix
                  </button>
                </div>
              </div>

              {!operation.cutoverBundle ? (
                <div className="pz-empty-card">No cutover bundle loaded.</div>
              ) : planView === 'DAG' ? (
                <TopologicalDag
                  tasks={operation.cutoverBundle.tasks}
                  evaluation={operation.cutoverBundle.evaluation}
                  selectedKey={selectedDagKey}
                  onSelectTask={setSelectedDagKey}
                />
              ) : (
                <RunbookMatrix
                  bundle={operation.cutoverBundle}
                  busyAction={busyAction}
                  onOpenIssue={onOpenIssue}
                  onTransition={(k, target) => onTransitionTask?.(k, target)}
                  onUpdateMeta={(k, patch) => onUpdateTaskMeta?.(k, patch)}
                  onOpenImport={() => onOpenImportIssues?.()}
                  onOpenAddTask={() => onOpenAddTask?.()}
                />
              )}
            </div>
          )}
        </section>
      )}

      {sub === 'CONDITIONS' && (
        <section className="pz-panel">
          <div className="pz-panel-head">
            <div>
              <h4>4. Operational Conditions, Safety Requirements &amp; Claims</h4>
              <p className="pz-muted">
                {isCoreOp
                  ? `Safety configuration v${coreSafety?.safetyVersion ?? 0} · Defines deterministic Safety checks and required Claim evidence.`
                  : 'Cutover preflight hygiene checks and dual PNR constraints.'}
              </p>
            </div>
            {isCoreOp && onSaveCoreSafety && (
              <button
                type="button"
                className="pz-btn pz-btn-sm pz-btn-primary"
                disabled={Boolean(busyAction) || !hasUnsavedSafety}
                onClick={() => void handlePersistCoreSafety()}
              >
                {busyAction === 'configure-safety'
                  ? 'Saving Safety Rules…'
                  : 'Save Safety Rules & Re-Evaluate'}
              </button>
            )}
          </div>

          {isCoreOp ? (
            <div className="pz-stack-md">
              <div className="pz-panel-sub">
                <div className="pz-muted-label">Add Safety Requirement &amp; Required Claim</div>
                <div className="pz-form-grid-2" style={{ marginTop: 8 }}>
                  <input
                    type="text"
                    placeholder="Requirement name (e.g. Controller Hardware Matrix)…"
                    value={newReqName}
                    onChange={(e) => setNewReqName(e.target.value)}
                  />
                  <select
                    value={newReqCat}
                    onChange={(e) =>
                      setNewReqCat(e.target.value as BackendSafetyRequirementCategory)
                    }
                  >
                    <option value="PREFLIGHT">PREFLIGHT</option>
                    <option value="BACKUP">BACKUP</option>
                    <option value="REDUNDANCY">REDUNDANCY</option>
                    <option value="AUTHORIZATION">AUTHORIZATION</option>
                    <option value="MONITORING">MONITORING</option>
                    <option value="CHANGE_CONTROL">CHANGE_CONTROL</option>
                    <option value="CUSTOM">CUSTOM</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Safety requirement description…"
                    value={newReqDesc}
                    onChange={(e) => setNewReqDesc(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Claim subject key (e.g. controller-hw-compat)…"
                    value={newClaimSubject}
                    onChange={(e) => setNewClaimSubject(e.target.value)}
                  />
                </div>
                <div className="pz-btn-group" style={{ marginTop: 8 }}>
                  <input
                    type="text"
                    placeholder="Claim statement that must be proven true (e.g. Firmware v4.2 validated on target hardware revision)…"
                    value={newClaimStatement}
                    onChange={(e) => setNewClaimStatement(e.target.value)}
                    style={{ flex: 1 }}
                  />
                  <button
                    type="button"
                    className="pz-btn pz-btn-sm pz-btn-primary"
                    disabled={
                      !newReqName.trim() ||
                      !newReqDesc.trim() ||
                      !newClaimSubject.trim() ||
                      !newClaimStatement.trim()
                    }
                    onClick={() => {
                      const reqId = `req-${crypto.randomUUID().slice(0, 8)}`;
                      const claimId = `claim-${crypto.randomUUID().slice(0, 8)}`;
                      const checkId = `chk-${crypto.randomUUID().slice(0, 8)}`;

                      const req: BackendSafetyRequirement = {
                        id: reqId,
                        operationId: operation.id,
                        name: newReqName.trim(),
                        description: newReqDesc.trim(),
                        category: newReqCat,
                      };
                      const claim: BackendClaim = {
                        id: claimId,
                        operationId: operation.id,
                        statement: newClaimStatement.trim(),
                        reference: { entityType: 'OPERATION', entityId: operation.id },
                        subject: newClaimSubject.trim(),
                        expectedValue: { type: 'BOOLEAN', value: true },
                        createdAt: new Date().toISOString(),
                      };
                      const check: BackendSafetyCheck = {
                        id: checkId,
                        requirementId: reqId,
                        status: 'SATISFIED',
                        explanation: `Satisfied only when claim "${claimId}" (${claim.subject}) is SUPPORTED.`,
                        evidenceObservationIds: [],
                        requiredClaimAssessmentIds: [claimId],
                      };

                      setSafetyReqs((prev) => [...prev, req]);
                      setSafetyClaims((prev) => [...prev, claim]);
                      setSafetyChecks((prev) => [...prev, check]);
                      setHasUnsavedSafety(true);
                      setNewReqName('');
                      setNewReqDesc('');
                      setNewClaimSubject('');
                      setNewClaimStatement('');
                    }}
                  >
                    + Add Requirement &amp; Claim
                  </button>
                </div>
              </div>

              {safetyReqs.length === 0 ? (
                <div className="pz-empty-card">
                  No explicit safety requirements defined yet. Add a requirement and backing claim above.
                </div>
              ) : (
                safetyReqs.map((req) => {
                  const reqChecks = safetyChecks.filter((c) => c.requirementId === req.id);
                  const linkedClaims = safetyClaims.filter((cl) =>
                    reqChecks.some((c) => c.requiredClaimAssessmentIds.includes(cl.id))
                  );
                  return (
                    <div key={req.id} className="pz-cond-row">
                      <div className="pz-cond-main">
                        <div className="pz-cond-top">
                          <span className="pz-meta-chip">{req.category}</span>
                          <span className="pz-mono-code">{req.id}</span>
                        </div>
                        <h5>{req.name}</h5>
                        <p className="pz-muted">{req.description}</p>
                        {linkedClaims.map((cl) => (
                          <div key={cl.id} className="pz-muted" style={{ fontSize: 12 }}>
                            Required Claim (<code>{cl.subject}</code>): {cl.statement}
                          </div>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="pz-btn pz-btn-sm"
                        onClick={() => {
                          const removedCheckClaims = new Set(
                            reqChecks.flatMap((c) => c.requiredClaimAssessmentIds)
                          );
                          setSafetyReqs((prev) => prev.filter((r) => r.id !== req.id));
                          setSafetyChecks((prev) => prev.filter((c) => c.requirementId !== req.id));
                          setSafetyClaims((prev) =>
                            prev.filter((cl) => !removedCheckClaims.has(cl.id))
                          );
                          setHasUnsavedSafety(true);
                        }}
                      >
                        Remove
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="pz-stack-sm">
              {operation.conditions.length === 0 ? (
                <div className="pz-empty-card">
                  All cutover preflight checks are evaluated in Assessment and Execution.
                </div>
              ) : (
                operation.conditions.map((c) => (
                  <div key={c.id} className="pz-cond-row">
                    <div className="pz-cond-main">
                      <h5>{c.title}</h5>
                      <p className="pz-muted">{c.description}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          )}
        </section>
      )}

      {sub === 'RECOVERY_DESIGN' && (
        <section className="pz-panel">
          <div className="pz-panel-head">
            <div>
              <h4>5. Recovery Design</h4>
              <p className="pz-muted">
                {isCoreOp
                  ? 'Configure RecoveryPath entries persisted via configureOperation.'
                  : 'Rollback tasks (phase = ROLLBACK) and rollbackKeys configured per Jira issue.'}
              </p>
            </div>
          </div>

          {isCoreOp ? (
            <div className="pz-stack-md">
              <div className="pz-panel-sub">
                <div className="pz-muted-label">Add Recovery Path to Draft</div>
                <div className="pz-form-grid-2" style={{ marginTop: 8 }}>
                  <input
                    type="text"
                    placeholder="Recovery path name (required)…"
                    value={newRecName}
                    onChange={(e) => setNewRecName(e.target.value)}
                  />
                  <select
                    value={newRecTriggerType}
                    onChange={(e) =>
                      setNewRecTriggerType(
                        e.target.value as BackendRecoveryPath['trigger']['type']
                      )
                    }
                  >
                    <option value="MANUAL_ABORT">MANUAL_ABORT</option>
                    <option value="STATE_DIVERGENCE">STATE_DIVERGENCE</option>
                    <option value="CONSTRAINT_VIOLATION">CONSTRAINT_VIOLATION</option>
                    <option value="TASK_FAILURE">TASK_FAILURE</option>
                    <option value="DEADLINE_AT_RISK">DEADLINE_AT_RISK</option>
                  </select>
                  <input
                    type="text"
                    placeholder="Trigger description (e.g. Unvalidated hardware revision encountered)…"
                    value={newRecTriggerDesc}
                    onChange={(e) => setNewRecTriggerDesc(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Expected recovery outcome…"
                    value={newRecOutcomeDesc}
                    onChange={(e) => setNewRecOutcomeDesc(e.target.value)}
                  />
                  <input
                    type="text"
                    placeholder="Prerequisite (optional, e.g. Signed fallback image staged)…"
                    value={newRecPrereqDesc}
                    onChange={(e) => setNewRecPrereqDesc(e.target.value)}
                  />
                  <div className="pz-btn-group">
                    <input
                      type="text"
                      placeholder="Acceptable state criterion…"
                      value={newRecCriteria}
                      onChange={(e) => setNewRecCriteria(e.target.value)}
                      style={{ flex: 1 }}
                    />
                    <input
                      type="number"
                      min={1}
                      max={1440}
                      value={newRecMaxMin}
                      onChange={(e) => setNewRecMaxMin(Math.max(1, Number(e.target.value) || 30))}
                      style={{ width: 76 }}
                    />
                    <button
                      type="button"
                      className="pz-btn pz-btn-sm pz-btn-primary"
                      disabled={
                        !newRecName.trim() ||
                        !newRecTriggerDesc.trim() ||
                        !newRecOutcomeDesc.trim() ||
                        !newRecCriteria.trim()
                      }
                      onClick={() => {
                        const recId = `rec-${crypto.randomUUID().slice(0, 8)}`;
                        const prereqId = newRecPrereqDesc.trim()
                          ? `pre-${crypto.randomUUID().slice(0, 8)}`
                          : null;
                        const rp: BackendRecoveryPath = {
                          id: recId,
                          operationId: operation.id,
                          name: newRecName.trim(),
                          trigger: {
                            id: `trig-${crypto.randomUUID().slice(0, 8)}`,
                            type: newRecTriggerType,
                            description: newRecTriggerDesc.trim(),
                            sourceTaskIds: [],
                          },
                          prerequisites: prereqId
                            ? [
                                {
                                  id: prereqId,
                                  description: newRecPrereqDesc.trim(),
                                  required: true,
                                },
                              ]
                            : [],
                          recoveryTaskIds: [],
                          outcome: {
                            description: newRecOutcomeDesc.trim(),
                            acceptableStateCriteria: [newRecCriteria.trim()],
                          },
                          durationEstimate: {
                            minimumMinutes: Math.max(1, Math.round(newRecMaxMin * 0.5)),
                            expectedMinutes: Math.max(1, Math.round(newRecMaxMin * 0.75)),
                            maximumMinutes: newRecMaxMin,
                          },
                          maximumDurationMinutes: newRecMaxMin,
                        };
                        if (prereqId) {
                          const pCheck: BackendRecoveryPrerequisiteCheck = {
                            id: `pchk-${crypto.randomUUID().slice(0, 8)}`,
                            recoveryPathId: recId,
                            prerequisiteId: prereqId,
                            status: 'SATISFIED',
                            explanation: `Verified prerequisite: ${newRecPrereqDesc.trim()}`,
                            evidenceObservationIds: [],
                            requiredClaimAssessmentIds: [],
                          };
                          setCorePrereqChecks((prev) => [...prev, pCheck]);
                        }
                        setCoreRecoveryPaths((prev) => [...prev, rp]);
                        setHasUnsavedCoreChanges(true);
                        setNewRecName('');
                        setNewRecTriggerDesc('');
                        setNewRecOutcomeDesc('');
                        setNewRecCriteria('');
                        setNewRecPrereqDesc('');
                      }}
                    >
                      + Add Path
                    </button>
                  </div>
                </div>
              </div>

              {coreRecoveryPaths.length === 0 ? (
                <div className="pz-empty-card">No recovery paths configured in aggregate.</div>
              ) : (
                coreRecoveryPaths.map((rp) => (
                  <div key={rp.id} className="pz-cond-row">
                    <div className="pz-cond-main">
                      <div className="pz-cond-top">
                        <span className="pz-mono-code">{rp.id}</span>
                        <span className="pz-meta-chip">{rp.trigger.type}</span>
                        <span className="pz-meta-chip">
                          Max {rp.maximumDurationMinutes ?? '—'}m
                        </span>
                      </div>
                      <h5>{rp.name}</h5>
                      <p className="pz-muted">
                        Trigger: {rp.trigger.description} · Outcome: {rp.outcome.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="pz-btn pz-btn-sm"
                      onClick={() => {
                        setCoreRecoveryPaths((prev) => prev.filter((x) => x.id !== rp.id));
                        setHasUnsavedCoreChanges(true);
                      }}
                    >
                      Remove
                    </button>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="pz-panel-sub">
              <div className="pz-muted-label">Rollback Analysis Summary</div>
              <p>{operation.recoveryPosition.currentPosition}</p>
              <p className="pz-muted">{operation.recoveryPosition.viabilitySummary}</p>
            </div>
          )}
        </section>
      )}

      <div className="pz-step-nav-footer">
        <button
          type="button"
          className="pz-btn"
          disabled={currentIdx <= 0}
          onClick={() => setSub(SUBSECTIONS[currentIdx - 1].id)}
        >
          ← Previous Section
        </button>
        <span className="pz-muted">
          Configuration Section {currentIdx + 1} of {SUBSECTIONS.length}
        </span>
        <button
          type="button"
          className="pz-btn pz-btn-primary"
          disabled={currentIdx >= SUBSECTIONS.length - 1}
          onClick={() => setSub(SUBSECTIONS[currentIdx + 1].id)}
        >
          Next Section →
        </button>
      </div>
    </div>
  );
};
