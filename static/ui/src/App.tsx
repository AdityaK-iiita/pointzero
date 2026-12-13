import React, { useEffect, useState, useRef } from 'react';
import { router, view } from '@forge/bridge';
import { invoke } from './bridge';
import { AddTaskModal } from './components/AddTaskModal';
import { AuditEvidenceView } from './components/AuditEvidenceView';
import { FeasibilityBanner } from './components/FeasibilityBanner';
import { ImportIssuesModal } from './components/ImportIssuesModal';
import { IssuePanelView } from './components/IssuePanelView';
import { LiveWarRoomBar } from './components/LiveWarRoomBar';
import { PlanModal } from './components/PlanModal';
import {
  GuardrailRequest,
  PnrGuardrailModal,
} from './components/PnrGuardrailModal';
import { PnrTimelineBar } from './components/PnrTimelineBar';
import { ResponderLoadStrip } from './components/ResponderLoadStrip';
import { RunbookMatrix } from './components/RunbookMatrix';
import { TopologicalDag } from './components/TopologicalDag';
import { WhatIfSimulator } from './components/WhatIfSimulator';
import {
  AuditReportResponse,
  JiraProjectSummary,
  JiraUserSummary,
  LoadedPlanBundle,
  PlanHeaderRow,
  ResourceConflict,
  ReversibilityClass,
  TaskPhase,
} from './types';

interface ForgeViewContext {
  moduleKey?: string;
  siteUrl?: string;
  extension?: {
    project?: { key?: string };
    issue?: { key?: string };
  };
}

export default function App() {
  const [ctx, setCtx] = useState<ForgeViewContext | null>(null);
  const [projects, setProjects] = useState<JiraProjectSummary[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>('');
  const [plans, setPlans] = useState<PlanHeaderRow[]>([]);
  const [activePlanId, setActivePlanId] = useState<string>('');
  const [bundle, setBundle] = useState<LoadedPlanBundle | null>(null);
  const [assignableUsers, setAssignableUsers] = useState<JiraUserSummary[]>([]);

  // Interactive, Modal & Lab states
  const [labOpen, setLabOpen] = useState<boolean>(false);
  const [showSimDrawer, setShowSimDrawer] = useState<boolean>(false);
  const [simBundle, setSimBundle] = useState<LoadedPlanBundle | null>(null);
  const [simTaskKey, setSimTaskKey] = useState<string>('');
  const [simDelayMin, setSimDelayMin] = useState<number>(0);
  const [guardrail, setGuardrail] = useState<GuardrailRequest | null>(null);
  const [planModalMode, setPlanModalMode] = useState<'CREATE' | 'EDIT' | null>(null);
  const [addTaskOpen, setAddTaskOpen] = useState<boolean>(false);
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [showJudgeGuide, setShowJudgeGuide] = useState<boolean>(true);

  // Live War-Room & Clock states
  const [currentTimeMin, setCurrentTimeMin] = useState<number>(0);
  const [dryRunClockOverride, setDryRunClockOverride] = useState<boolean>(false);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(true);
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState<boolean>(false);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'DAG' | 'WHAT_IF' | 'LOAD' | 'MATRIX' | 'LAB' | 'AUDIT'>('DAG');
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [auditReport, setAuditReport] = useState<AuditReportResponse | null>(null);

  const clearSimulation = () => {
    setSimBundle(null);
    setSimDelayMin(0);
  };

  // In Live Mode without an explicit Dry-Run override, omit currentTimeMin so
  // the backend computes exact elapsed wall-clock minutes from T0.
  const getEvalTimeArg = (): number | undefined =>
    bundle?.liveSession?.active && !dryRunClockOverride
      ? undefined
      : currentTimeMin;

  const applyReturnedBundle = (next: LoadedPlanBundle) => {
    setBundle(next);
    setLastSyncedAtMs(Date.now());
    if (typeof next.evaluatedTimeMin === 'number') {
      setCurrentTimeMin(next.evaluatedTimeMin);
    }
    if (!simTaskKey && next.templateKeyMap?.T4) {
      setSimTaskKey(next.templateKeyMap.T4);
    }
  };

  useEffect(() => {
    view.getContext().then((c) => {
      const typed = c as ForgeViewContext;
      setCtx(typed);
      if (typed.extension?.project?.key) {
        setSelectedProject(typed.extension.project.key);
      }
    });
  }, []);

  useEffect(() => {
    if (!ctx || ctx.moduleKey === 'pz-issue-ops-panel') return;
    invoke<JiraProjectSummary[]>('listProjects')
      .then((list) => {
        setProjects(list);
        if (!selectedProject && list.length > 0) {
          setSelectedProject(list[0].key);
        }
      })
      .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Failed to list projects'));
  }, [ctx]);

  useEffect(() => {
    if (!selectedProject || ctx?.moduleKey === 'pz-issue-ops-panel') return;
    setErrorMsg(null);
    clearSimulation();
    Promise.all([
      invoke<PlanHeaderRow[]>('listPlans', { projectKey: selectedProject }),
      invoke<JiraUserSummary[]>('getAssignableUsers', { projectKey: selectedProject }),
    ])
      .then(([planList, users]) => {
        setPlans(planList);
        setAssignableUsers(users);
        if (planList.length > 0) {
          setActivePlanId(planList[0].id);
        } else {
          setActivePlanId('');
          setBundle(null);
        }
      })
      .catch((e) => setErrorMsg(e instanceof Error ? e.message : 'Failed to load plans'));
  }, [selectedProject, ctx]);

  const evalGenerationRef = useRef<number>(0);
  const bgSyncInFlightRef = useRef<boolean>(false);
  const activePlanIdRef = useRef(activePlanId);
  activePlanIdRef.current = activePlanId;

  // Any in-flight mutation invalidates older background auto-sync polls
  useEffect(() => {
    if (busyAction && busyAction !== 'loading') {
      evalGenerationRef.current += 1;
    }
  }, [busyAction]);

  const refreshEvaluation = async (
    planId = activePlanId,
    timeMin?: number,
    options?: { silent?: boolean }
  ) => {
    if (!planId) return;
    const isSilent = Boolean(options?.silent);
    if (isSilent && bgSyncInFlightRef.current) return;

    const requestGen = isSilent
      ? evalGenerationRef.current
      : ++evalGenerationRef.current;

    try {
      if (isSilent) {
        bgSyncInFlightRef.current = true;
        setIsBackgroundSyncing(true);
      } else {
        setBusyAction('loading');
        setErrorMsg(null);
        clearSimulation();
      }
      const data = await invoke<LoadedPlanBundle>('loadPlanEvaluation', {
        planId,
        currentTimeMin: timeMin,
      });
      if (
        requestGen !== evalGenerationRef.current ||
        activePlanIdRef.current !== planId
      ) {
        return;
      }
      applyReturnedBundle(data);
    } catch (e) {
      if (!isSilent && requestGen === evalGenerationRef.current) {
        setErrorMsg(e instanceof Error ? e.message : 'Evaluation failed');
      }
    } finally {
      if (isSilent) {
        bgSyncInFlightRef.current = false;
        setIsBackgroundSyncing(false);
      } else {
        setBusyAction(null);
      }
    }
  };

  useEffect(() => {
    if (activePlanId) {
      setDryRunClockOverride(false);
      void refreshEvaluation(activePlanId, undefined);
    }
  }, [activePlanId]);

  // Silent 15-second Jira auto-sync while Live War Room is active
  const isLiveActive = Boolean(bundle?.liveSession?.active);
  useEffect(() => {
    if (!isLiveActive || !autoSyncEnabled || !activePlanId) return;
    const id = window.setInterval(() => {
      if (
        bgSyncInFlightRef.current ||
        busyAction ||
        simBundle ||
        guardrail ||
        planModalMode ||
        addTaskOpen ||
        importModalOpen
      ) {
        return;
      }
      void refreshEvaluation(
        activePlanId,
        dryRunClockOverride ? currentTimeMin : undefined,
        { silent: true }
      );
    }, 15000);
    return () => window.clearInterval(id);
  }, [
    isLiveActive,
    autoSyncEnabled,
    activePlanId,
    busyAction,
    simBundle,
    guardrail,
    planModalMode,
    addTaskOpen,
    importModalOpen,
    dryRunClockOverride,
    currentTimeMin,
  ]);

  if (ctx?.moduleKey === 'pz-issue-ops-panel') {
    const issueKey = ctx.extension?.issue?.key ?? '';
    const projectKey = ctx.extension?.project?.key ?? '';
    return <IssuePanelView issueKey={issueKey} projectKey={projectKey} />;
  }

  const openIssueInJira = (issueKey: string) => {
    const url = ctx?.siteUrl
      ? `${ctx.siteUrl.replace(/\/$/, '')}/browse/${issueKey}`
      : `/browse/${issueKey}`;
    void router.open(url);
  };

  const handleSeedDemo = async () => {
    if (!selectedProject) return;
    try {
      setBusyAction('seeding');
      setErrorMsg(null);
      clearSimulation();
      setDryRunClockOverride(false);
      const seeded = await invoke<LoadedPlanBundle>('seedDemoPlan', {
        projectKey: selectedProject,
        forceNew: plans.length > 0,
      });
      applyReturnedBundle(seeded);
      setActivePlanId(seeded.plan.id);
      setCurrentTimeMin(0);
      const updatedPlans = await invoke<PlanHeaderRow[]>('listPlans', {
        projectKey: selectedProject,
      });
      setPlans(updatedPlans);
      setToastMsg(`Seeded 14 real Jira issues and 15 Blocks links into ${selectedProject}.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Seeding failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSavePlan = async (values: {
    planSlug: string;
    name: string;
    windowMinutes: number;
    rtoMinutes: number;
  }) => {
    if (!selectedProject) return;
    try {
      setBusyAction('save-plan');
      setErrorMsg(null);
      const saved = await invoke<PlanHeaderRow>('createOrUpdatePlan', {
        projectKey: selectedProject,
        ...values,
      });
      const updatedPlans = await invoke<PlanHeaderRow[]>('listPlans', {
        projectKey: selectedProject,
      });
      setPlans(updatedPlans);
      setActivePlanId(saved.id);
      setPlanModalMode(null);
      await refreshEvaluation(saved.id, getEvalTimeArg());
      setToastMsg(`Saved "${saved.name}" (${saved.window_minutes}m window / ${saved.rto_minutes}m RTO).`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to save plan');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCreateTask = async (values: {
    summary: string;
    phase: TaskPhase;
    plannedMinutes: number;
    reversibility: ReversibilityClass;
    consumesRto: boolean;
    assigneeAccountId: string | null;
    resourceRole: string;
    predecessorKeys: string[];
  }) => {
    if (!bundle) return;
    try {
      setBusyAction('create-task');
      setErrorMsg(null);
      clearSimulation();
      const res = await invoke<LoadedPlanBundle & { createdKey: string }>('createPlanTask', {
        planId: bundle.plan.id,
        currentTimeMin: getEvalTimeArg(),
        ...values,
      });
      applyReturnedBundle(res);
      setAddTaskOpen(false);
      setSelectedKey(res.createdKey);
      setToastMsg(`Created Jira issue ${res.createdKey} and linked it into ${bundle.plan.plan_slug}.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to create Jira task');
    } finally {
      setBusyAction(null);
    }
  };

  const handleImportIssues = async (values: {
    issueKeys: string[];
    defaultPhase: TaskPhase;
    defaultPlannedMinutes: number;
    defaultReversibility: ReversibilityClass;
    defaultConsumesRto: boolean;
  }) => {
    if (!bundle) return;
    try {
      setBusyAction('import-issues');
      setErrorMsg(null);
      clearSimulation();
      const res = await invoke<LoadedPlanBundle & { importedCount: number }>(
        'importJiraIssuesToPlan',
        {
          planId: bundle.plan.id,
          currentTimeMin: getEvalTimeArg(),
          ...values,
        }
      );
      applyReturnedBundle(res);
      setImportModalOpen(false);
      setToastMsg(
        `Imported ${res.importedCount} existing Jira issue${res.importedCount === 1 ? '' : 's'} into ${bundle.plan.plan_slug}.`
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to import Jira issues');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateTaskMeta = async (
    issueKey: string,
    patch: {
      phase?: TaskPhase;
      plannedMinutes?: number;
      reversibility?: ReversibilityClass;
      consumesRto?: boolean;
    }
  ) => {
    if (!bundle) return;
    try {
      setBusyAction(`meta-${issueKey}`);
      setErrorMsg(null);
      clearSimulation();
      const updated = await invoke<LoadedPlanBundle>('updateTaskScheduleMeta', {
        planId: bundle.plan.id,
        issueKey,
        currentTimeMin: getEvalTimeArg(),
        ...patch,
      });
      applyReturnedBundle(updated);
      setToastMsg(`Updated ${issueKey} cutover metadata — schedule and RTO recalculated.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : `Failed to update ${issueKey}`);
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleCycleTest = async () => {
    if (!bundle) return;
    try {
      setBusyAction('cycle-test');
      setErrorMsg(null);
      clearSimulation();
      const res = await invoke<
        LoadedPlanBundle & { cycleTestAction: 'INJECTED' | 'CLEARED'; cycleEdge: string }
      >('toggleCyclePreflightTest', {
        planId: bundle.plan.id,
        currentTimeMin: getEvalTimeArg(),
      });
      applyReturnedBundle(res);
      setActiveTab('DAG');
      setToastMsg(
        res.cycleTestAction === 'INJECTED'
          ? `Injected circular Jira Blocks link (${res.cycleEdge}) — Preflight Gate blocked cutover.`
          : `Removed circular Jira link (${res.cycleEdge}) — Schedule restored.`
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Cycle preflight test failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateSlip = async (issueKey: string, delayMinutes: number) => {
    if (!bundle) return;
    setSimTaskKey(issueKey);
    setSimDelayMin(delayMinutes);
    try {
      setBusyAction('simulating');
      setErrorMsg(null);
      const preview = await invoke<LoadedPlanBundle>('loadPlanEvaluation', {
        planId: bundle.plan.id,
        currentTimeMin: getEvalTimeArg(),
        simulatedSlip: { issueKey, delayMinutes },
      });
      setSimBundle(preview);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'What-if simulation failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleResolveConflict = async (
    conflict: ResourceConflict,
    newAccountId?: string,
    newRoleName?: string
  ) => {
    if (!bundle) return;
    try {
      setBusyAction(`reassign-${conflict.delayedTaskKey}`);
      setErrorMsg(null);
      clearSimulation();
      const updated = await invoke<LoadedPlanBundle>('reassignTaskOwner', {
        planId: bundle.plan.id,
        issueKey: conflict.delayedTaskKey,
        newAccountId,
        newRoleName,
        currentTimeMin: getEvalTimeArg(),
      });
      applyReturnedBundle(updated);
      setToastMsg(`Reassigned ${conflict.delayedTaskKey} — bottleneck eliminated and RTO recalculated.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Reassignment failed');
    } finally {
      setBusyAction(null);
    }
  };

  const executeTransition = async (
    issueKey: string,
    targetStatus: 'TODO' | 'IN_PROGRESS' | 'DONE',
    overrideReason?: string
  ) => {
    if (!bundle) return;
    try {
      setBusyAction(`status-${issueKey}`);
      setErrorMsg(null);
      clearSimulation();
      const updated = await invoke<LoadedPlanBundle>('transitionTaskStatus', {
        planId: bundle.plan.id,
        issueKey,
        targetStatus,
        currentTimeMin: getEvalTimeArg(),
        overrideReason,
      });
      applyReturnedBundle(updated);
      setGuardrail(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Jira status transition failed');
    } finally {
      setBusyAction(null);
    }
  };

  const requestTransition = (
    issueKey: string,
    targetStatus: 'TODO' | 'IN_PROGRESS' | 'DONE'
  ) => {
    if (!bundle) return;
    const task = bundle.tasks.find((t) => t.key === issueKey);
    if (!task) return;

    if (targetStatus === 'IN_PROGRESS') {
      if (task.reversibility === 'IRREVERSIBLE') {
        setGuardrail({ kind: 'IRREVERSIBLE_START', task });
        return;
      }
      const statusByKey = new Map(bundle.tasks.map((t) => [t.key, t.status]));
      const incomplete = task.predecessors.filter((pk) => statusByKey.get(pk) !== 'DONE');
      if (incomplete.length > 0) {
        setGuardrail({
          kind: 'OUT_OF_ORDER_START',
          task,
          incompletePredecessors: incomplete,
        });
        return;
      }
    }

    void executeTransition(issueKey, targetStatus);
  };

  const handleRecordSlip = async (
    issueKey: string,
    deltaMin: number,
    replaceAbsolute = false
  ) => {
    if (!bundle) return;
    const task = bundle.tasks.find((t) => t.key === issueKey);
    const nextSlip = replaceAbsolute
      ? Math.max(0, deltaMin)
      : Math.max(0, (task?.reportedSlipMin ?? 0) + deltaMin);
    try {
      setBusyAction(`slip-${issueKey}`);
      setErrorMsg(null);
      clearSimulation();
      const updated = await invoke<LoadedPlanBundle>('recordTaskSlip', {
        planId: bundle.plan.id,
        issueKey,
        reportedSlipMin: nextSlip,
        currentTimeMin: getEvalTimeArg(),
        reason: `Operator logged ${nextSlip}m total slip variance`,
      });
      applyReturnedBundle(updated);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to log slip');
    } finally {
      setBusyAction(null);
    }
  };

  const executeAbortRollback = async (reason: string) => {
    if (!bundle) return;
    try {
      setBusyAction('abort');
      clearSimulation();
      const updated = await invoke<LoadedPlanBundle>('triggerAbortRollback', {
        planId: bundle.plan.id,
        currentTimeMin: getEvalTimeArg(),
        reason,
      });
      applyReturnedBundle(updated);
      setGuardrail(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Abort failed');
    } finally {
      setBusyAction(null);
    }
  };

  const executeReset = async () => {
    if (!bundle) return;
    try {
      setBusyAction('reset');
      clearSimulation();
      setDryRunClockOverride(false);
      const updated = await invoke<LoadedPlanBundle>('resetPlanExecution', {
        planId: bundle.plan.id,
      });
      applyReturnedBundle(updated);
      setCurrentTimeMin(0);
      setGuardrail(null);
      setToastMsg('Reset all plan tasks to To Do and cleared simulation clock.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Reset failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfirmGuardrail = (reason: string) => {
    if (!guardrail) return;
    if (guardrail.kind === 'ABORT_ROLLBACK') {
      void executeAbortRollback(reason);
    } else if (guardrail.kind === 'RESET_EXECUTION') {
      void executeReset();
    } else {
      void executeTransition(guardrail.task.key, 'IN_PROGRESS', reason);
    }
  };

  const handleReset = () => {
    if (!bundle) return;
    const nonTodoCount = bundle.tasks.filter((t) => t.status !== 'TODO').length;
    setGuardrail({
      kind: 'RESET_EXECUTION',
      planName: bundle.plan.name,
      nonTodoCount,
      isLiveActive: Boolean(bundle.liveSession?.active),
    });
  };

  const handleStartLiveCutover = async () => {
    if (!bundle) return;
    try {
      setBusyAction('live-start');
      setErrorMsg(null);
      clearSimulation();
      setDryRunClockOverride(false);
      const updated = await invoke<LoadedPlanBundle>('startLiveCutover', {
        planId: bundle.plan.id,
      });
      applyReturnedBundle(updated);
      setToastMsg('Live Cutover T0 locked in SHA-256 ledger. Auto-syncing Jira every 15s.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to start live cutover');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopLiveCutover = async () => {
    if (!bundle) return;
    try {
      setBusyAction('live-stop');
      setErrorMsg(null);
      clearSimulation();
      setDryRunClockOverride(false);
      const updated = await invoke<LoadedPlanBundle>('stopLiveCutover', {
        planId: bundle.plan.id,
      });
      applyReturnedBundle(updated);
      setToastMsg('Live Cutover ended and final elapsed time logged to SHA-256 ledger.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to end live cutover');
    } finally {
      setBusyAction(null);
    }
  };

  const handleCalibrate = async () => {
    if (!bundle) return;
    try {
      setBusyAction('calibrate');
      setErrorMsg(null);
      const res = await invoke<{
        updatedKeys: Array<{ key: string; oldMin: number; newMin: number }>;
      }>('calibrateFromActuals', { planId: bundle.plan.id });
      setToastMsg(
        res.updatedKeys.length > 0
          ? `Calibrated ${res.updatedKeys.length} Jira task estimate(s) from actual execution timings.`
          : 'No completed tasks with timing variance found to calibrate yet.'
      );
      await refreshEvaluation(bundle.plan.id, getEvalTimeArg());
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Calibration failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportAudit = async () => {
    if (!bundle) return;
    try {
      setBusyAction('export');
      const res = await invoke<AuditReportResponse>('exportAuditMarkdown', {
        planId: bundle.plan.id,
        currentTimeMin: getEvalTimeArg(),
      });
      setAuditReport(res);
      setActiveTab('AUDIT');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Audit verification failed');
    } finally {
      setBusyAction(null);
    }
  };

  const handlePostBriefToJira = async (issueKey: string) => {
    if (!bundle) return;
    try {
      setBusyAction('post-jira');
      setErrorMsg(null);
      await invoke('postEvidenceCommentToJira', {
        planId: bundle.plan.id,
        issueKey,
        currentTimeMin: getEvalTimeArg(),
      });
      const refreshed = await invoke<AuditReportResponse>('exportAuditMarkdown', {
        planId: bundle.plan.id,
        currentTimeMin: getEvalTimeArg(),
      });
      setAuditReport(refreshed);
      setToastMsg(`Posted signed PointZero evidence panel directly to Jira issue ${issueKey}.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to post comment to Jira');
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadAuditFile = (markdown: string) => {
    if (!bundle) return;
    const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `pointzero-audit-${bundle.plan.plan_slug}.md`;
    a.click();
    URL.revokeObjectURL(url);
    setToastMsg(`Downloaded pointzero-audit-${bundle.plan.plan_slug}.md`);
  };

  const displayBundle = simBundle ?? bundle;
  const selectedTask = displayBundle?.tasks.find((t) => t.key === selectedKey) ?? null;
  const hasCycle = Boolean(displayBundle?.evaluation.cyclePath?.length);
  const conflictCount = displayBundle?.evaluation.resourceConflicts.length ?? 0;
  const labHasActiveState =
    currentTimeMin > 0 || Boolean(simBundle) || hasCycle || dryRunClockOverride;

  return (
    <div className="pz-app">
      {/* Clean Executive Top Bar */}
      <header className="pz-header">
        <div className="pz-brand">
          <div className="pz-logo">P0</div>
          <div>
            <h1>PointZero</h1>
            <p>Capacity-Aware Cutover Planning · Live Abort Guardrails · Jira-Native</p>
          </div>
        </div>

        <div className="pz-controls">
          <select
            value={selectedProject}
            onChange={(e) => setSelectedProject(e.target.value)}
            aria-label="Jira Project"
          >
            {projects.map((p) => (
              <option key={p.id} value={p.key}>
                {p.key} — {p.name}
              </option>
            ))}
          </select>


          {plans.length > 0 && (
            <select
              value={activePlanId}
              onChange={(e) => setActivePlanId(e.target.value)}
              aria-label="Cutover Plan"
            >
              {plans.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.plan_slug} ({pl.window_minutes}m / RTO {pl.rto_minutes}m)
                </option>
              ))}
            </select>
          )}

          <button
            className="pz-btn"
            onClick={() => setPlanModalMode('CREATE')}
            disabled={!selectedProject || Boolean(busyAction)}
          >
            + New Plan
          </button>

          {bundle && (
            <button
              className="pz-btn"
              onClick={() => void refreshEvaluation(bundle.plan.id, getEvalTimeArg())}
              disabled={Boolean(busyAction)}
              title="Sync live issue statuses and links from Jira"
            >
              Sync
            </button>
          )}
        </div>
      </header>

      {errorMsg && (
        <div className="pz-error-banner" role="alert">
          <span>{errorMsg}</span>
          <button
            className="pz-close"
            onClick={() => setErrorMsg(null)}
            aria-label="Dismiss error"
          >
            ×
          </button>
        </div>
      )}
      {toastMsg && (
        <div className="pz-toast-banner">
          <span>{toastMsg}</span>
          <button className="pz-close" onClick={() => setToastMsg(null)}>×</button>
        </div>
      )}

      {!bundle || !displayBundle ? (
        <div className="pz-empty-hero">
          <div className="pz-empty-badge">READY IN {selectedProject || 'JIRA'}</div>
          <h2>Verify Your Next Cutover Before Crossing the Point of No Return</h2>
          <p>
            PointZero reads real Jira issues, <code>Blocks</code> dependencies, and assignee
            capacity to expose hidden RTO breaches and compute live abort deadlines.
          </p>
          <div className="pz-empty-pillars">
            <div className="pz-empty-pillar">
              <strong>1. Capacity-Aware Scheduling</strong>
              <span>Catches responder double-booking invisible in standard Jira timelines.</span>
            </div>
            <div className="pz-empty-pillar">
              <strong>2. Dual Point of No Return</strong>
              <span>Tracks live temporal abort deadlines and locks irreversible tasks.</span>
            </div>
            <div className="pz-empty-pillar">
              <strong>3. SHA-256 Audit &amp; Rovo / MCP</strong>
              <span>Tamper-evident Forge SQL ledger with live AI Cutover Commander actions.</span>
            </div>
          </div>
          <div className="pz-empty-actions">
            <button
              className="pz-btn pz-btn-primary pz-btn-lg"
              onClick={handleSeedDemo}
              disabled={!selectedProject || Boolean(busyAction)}
            >
              {busyAction === 'seeding'
                ? 'Seeding 14 Real Jira Issues...'
                : 'Launch 1-Click Core Banking Demo (14 Jira Issues)'}
            </button>
            <button
              className="pz-btn pz-btn-lg"
              onClick={() => setPlanModalMode('CREATE')}
              disabled={!selectedProject || Boolean(busyAction)}
            >
              Create Custom Plan
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* Live Wall-Clock War Room Ticker */}
          <LiveWarRoomBar
            liveSession={bundle.liveSession}
            autoSyncEnabled={autoSyncEnabled}
            isBackgroundSyncing={isBackgroundSyncing}
            lastSyncedAtMs={lastSyncedAtMs}
            dryRunOverrideActive={Boolean(bundle.liveSession?.active && dryRunClockOverride)}
            busy={Boolean(busyAction)}
            onStartLive={handleStartLiveCutover}
            onStopLive={handleStopLiveCutover}
            onToggleAutoSync={setAutoSyncEnabled}
            onReturnToLiveClock={() => {
              setDryRunClockOverride(false);
              void refreshEvaluation(bundle.plan.id, undefined);
            }}
          />

          <FeasibilityBanner
            bundle={displayBundle}
            currentTimeMin={currentTimeMin}
            assignableUsers={assignableUsers}
            busyAction={busyAction}
            onResolveConflict={handleResolveConflict}
            onInspectResponderLoad={() => setActiveTab('LOAD')}
          />

          {showJudgeGuide && (
            <div className="pz-guide-bar">
              <div className="pz-guide-steps">
                <span className="pz-guide-label">Quick Walkthrough</span>
                <button
                  type="button"
                  className={`pz-guide-chip ${conflictCount === 0 ? 'done' : ''}`}
                  onClick={() => setActiveTab('LOAD')}
                >
                  {conflictCount === 0
                    ? '✓ 1. Bottlenecks Cleared'
                    : `1. Resolve ${conflictCount} Responder Bottleneck${conflictCount > 1 ? 's' : ''}`}
                </button>
                <button
                  type="button"
                  className={`pz-guide-chip ${simBundle ? 'done' : ''}`}
                  onClick={() => setActiveTab('WHAT_IF')}
                >
                  {simBundle ? '✓ 2. What-If Slip Active' : '2. Test What-If Slip'}
                </button>
                <button
                  type="button"
                  className={`pz-guide-chip ${auditReport ? 'done' : ''}`}
                  onClick={handleExportAudit}
                  disabled={Boolean(busyAction)}
                >
                  {auditReport ? '✓ 3. SHA-256 Chain Verified' : '3. Verify SHA-256 Audit'}
                </button>
              </div>
              <button
                type="button"
                className="pz-close"
                onClick={() => setShowJudgeGuide(false)}
                aria-label="Hide quick walkthrough"
              >
                ×
              </button>
            </div>
          )}

          <PnrTimelineBar
            bundle={displayBundle}
            currentTimeMin={currentTimeMin}
            isSimulating={Boolean(simBundle)}
          />

          {/* Left Sidebar Navigation + Main Workspace Shell */}
          <div className="pz-workspace-shell">
            <aside className="pz-sidebar" aria-label="PointZero Sections">
              <div className="pz-sidebar-title">PointZero</div>
              <nav className="pz-sidebar-nav">
                <button
                  type="button"
                  className={activeTab === 'DAG' ? 'pz-nav-item active' : 'pz-nav-item'}
                  onClick={() => setActiveTab('DAG')}
                >
                  <span>Dependency DAG</span>
                  <span className="pz-nav-meta">{displayBundle.tasks.length}</span>
                </button>
                <button
                  type="button"
                  className={activeTab === 'WHAT_IF' ? 'pz-nav-item active' : 'pz-nav-item'}
                  onClick={() => setActiveTab('WHAT_IF')}
                >
                  <span>What-If Lab</span>
                  {simBundle && <span className="pz-tab-badge">SIM</span>}
                </button>
                <button
                  type="button"
                  className={activeTab === 'LOAD' ? 'pz-nav-item active' : 'pz-nav-item'}
                  onClick={() => setActiveTab('LOAD')}
                >
                  <span>Responder Load</span>
                  {conflictCount > 0 && (
                    <span className="pz-tab-badge">{conflictCount}</span>
                  )}
                </button>
                <button
                  type="button"
                  className={activeTab === 'MATRIX' ? 'pz-nav-item active' : 'pz-nav-item'}
                  onClick={() => setActiveTab('MATRIX')}
                >
                  <span>Runbook Matrix</span>
                </button>
                <button
                  type="button"
                  className={activeTab === 'LAB' ? 'pz-nav-item active' : 'pz-nav-item'}
                  onClick={() => setActiveTab('LAB')}
                >
                  <span>
                    {labHasActiveState && <span className="pz-live-dot" />} Lab &amp; Controls
                  </span>
                </button>
                <button
                  type="button"
                  className={activeTab === 'AUDIT' ? 'pz-nav-item active' : 'pz-nav-item'}
                  onClick={handleExportAudit}
                >
                  <span>Audit Evidence</span>
                </button>
              </nav>

              <div className="pz-sidebar-divider" />

              <div className="pz-sidebar-actions">
                {hasCycle && (
                  <button
                    type="button"
                    className="pz-btn pz-btn-success pz-btn-sm pz-sidebar-btn"
                    onClick={handleToggleCycleTest}
                    disabled={Boolean(busyAction)}
                  >
                    Remove Circular Link
                  </button>
                )}
                <button
                  type="button"
                  className="pz-btn pz-btn-danger pz-btn-sm pz-sidebar-btn"
                  onClick={() =>
                    setGuardrail({
                      kind: 'ABORT_ROLLBACK',
                      activeRollbackKeys: displayBundle.evaluation.rollback?.activeRollbackKeys ?? [],
                      rollbackDuration: displayBundle.evaluation.rollback?.rollbackDuration ?? 0,
                      currentTimeMin,
                    })
                  }
                  disabled={Boolean(busyAction)}
                >
                  Abort Cutover
                </button>
                <button
                  type="button"
                  className="pz-btn pz-btn-sm pz-sidebar-btn"
                  onClick={() => {
                    const keys = displayBundle.evaluation.rollback?.irreversibleActiveKeys ?? [];
                    const targetTask =
                      displayBundle.tasks.find((t) => keys.includes(t.key)) ??
                      displayBundle.tasks[0];
                    if (targetTask) {
                      setGuardrail({
                        kind: 'IRREVERSIBLE_START',
                        task: targetTask,
                      });
                    }
                  }}
                  disabled={Boolean(busyAction)}
                >
                  Cross / Lock PNR
                </button>
              </div>
            </aside>

            <div className="pz-main-pane">
          <div className="pz-subbar">
            <div className="pz-tabs">
              <button
                className={activeTab === 'DAG' ? 'tab active' : 'tab'}
                onClick={() => setActiveTab('DAG')}
              >
                Dependency DAG ({displayBundle.tasks.length})
              </button>
              <button
                className={activeTab === 'WHAT_IF' ? 'tab active' : 'tab'}
                onClick={() => setActiveTab('WHAT_IF')}
              >
                What-If Lab
                {simBundle && <span className="pz-tab-badge">SIM</span>}
              </button>
              <button
                className={activeTab === 'LOAD' ? 'tab active' : 'tab'}
                onClick={() => setActiveTab('LOAD')}
              >
                Responder Load
                {conflictCount > 0 && (
                  <span className="pz-tab-badge">{conflictCount}</span>
                )}
              </button>
              <button
                className={activeTab === 'MATRIX' ? 'tab active' : 'tab'}
                onClick={() => setActiveTab('MATRIX')}
              >
                Runbook Matrix
              </button>
              <button
                className={activeTab === 'LAB' ? 'tab active' : 'tab'}
                onClick={() => setActiveTab('LAB')}
              >
                {labHasActiveState && <span className="pz-live-dot" />}
                Lab &amp; Controls
              </button>
              <button
                className={activeTab === 'AUDIT' ? 'tab active' : 'tab'}
                onClick={handleExportAudit}
              >
                Audit Evidence
              </button>
            </div>

            <div className="pz-ops-actions">
              {hasCycle && (
                <button
                  className="pz-btn pz-btn-success"
                  onClick={handleToggleCycleTest}
                  disabled={Boolean(busyAction)}
                >
                  Remove Circular Link
                </button>
              )}
            </div>
          </div>
              <button
                className="pz-btn pz-btn-danger"
                onClick={() =>
                  setGuardrail({
                    kind: 'ABORT_ROLLBACK',
                    activeRollbackKeys: displayBundle.evaluation.rollback?.activeRollbackKeys ?? [],
                    rollbackDuration: displayBundle.evaluation.rollback?.rollbackDuration ?? 0,
                    currentTimeMin,
                  })
                }
                disabled={
                  Boolean(busyAction) ||
                  Boolean(displayBundle.evaluation.rollback?.structuralPnrCrossed)
                }
              >
                Abort &amp; Rollback
              </button>
            </div>
          </div>

          {/* Primary Views + Shared Right-Hand Task Inspector */}
          {(activeTab === 'DAG' || activeTab === 'LOAD') && (
            <div className="pz-workspace">
              {activeTab === 'DAG' ? (
                <TopologicalDag
                  tasks={displayBundle.tasks}
                  evaluation={displayBundle.evaluation}
                  selectedKey={selectedKey}
                  onSelectTask={setSelectedKey}
                />
              ) : (
                <ResponderLoadStrip
                  bundle={displayBundle}
                  assignableUsers={assignableUsers}
                  selectedKey={selectedKey}
                  busyAction={busyAction}
                  onSelectTask={setSelectedKey}
                  onResolveConflict={handleResolveConflict}
                />
              )}

              {selectedTask && (
                <aside className="pz-inspector">
                  <div className="pz-inspector-head">
                    <div className="pz-inspector-title-row">
                      <h3>{selectedTask.key}</h3>
                      <button
                        type="button"
                        className="pz-link-btn"
                        onClick={() => openIssueInJira(selectedTask.key)}
                      >
                        Open in Jira ↗
                      </button>
                    </div>
                    <button className="pz-close" onClick={() => setSelectedKey(null)}>
                      ×
                    </button>
                  </div>
                  <p className="pz-inspector-summary">{selectedTask.summary}</p>

                  <dl className="pz-meta-list">
                    <dt>Phase</dt>
                    <dd>{selectedTask.phase}</dd>
                    <dt>Owner</dt>
                    <dd>{selectedTask.ownerName ?? 'Unassigned'}</dd>
                    <dt>Duration</dt>
                    <dd>
                      {selectedTask.plannedMinutes}m
                      {selectedTask.reportedSlipMin ? ` (+${selectedTask.reportedSlipMin}m slip)` : ''}
                    </dd>
                    <dt>Reversibility</dt>
                    <dd>{selectedTask.reversibility}</dd>
                    <dt>Service Impact</dt>
                    <dd>{selectedTask.consumesRto ? 'Offline (Consumes RTO)' : 'Online'}</dd>
                    <dt>Blocked By</dt>
                    <dd>{selectedTask.predecessors.join(', ') || 'None'}</dd>
                    <dt>Rollback Path</dt>
                    <dd>{selectedTask.rollbackKeys.join(', ') || 'None'}</dd>
                  </dl>

                  <div className="pz-inspector-actions">
                    <div className="pz-action-label">Update Jira Status (t={currentTimeMin}m)</div>
                    <div className="pz-btn-group">
                      <button
                        className="pz-btn"
                        disabled={Boolean(busyAction)}
                        onClick={() => requestTransition(selectedTask.key, 'TODO')}
                      >
                        To Do
                      </button>
                      <button
                        className="pz-btn pz-btn-primary"
                        disabled={Boolean(busyAction)}
                        onClick={() => requestTransition(selectedTask.key, 'IN_PROGRESS')}
                      >
                        Start
                      </button>
                      <button
                        className="pz-btn pz-btn-success"
                        disabled={Boolean(busyAction)}
                        onClick={() => requestTransition(selectedTask.key, 'DONE')}
                      >
                        Done
                      </button>
                    </div>

                    <div className="pz-action-label">Log Live Slip Variance</div>
                    <div className="pz-btn-group">
                      <button
                        className="pz-btn"
                        disabled={Boolean(busyAction)}
                        onClick={() => handleRecordSlip(selectedTask.key, 15)}
                      >
                        +15m
                      </button>
                      <button
                        className="pz-btn pz-btn-danger"
                        disabled={Boolean(busyAction)}
                        onClick={() => handleRecordSlip(selectedTask.key, 30)}
                      >
                        +30m
                      </button>
                      <button
                        className="pz-btn"
                        disabled={Boolean(busyAction)}
                        onClick={() => handleRecordSlip(selectedTask.key, 0, true)}
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                </aside>
              )}
            </div>
          )}

          {activeTab === 'MATRIX' && (
            <RunbookMatrix
              bundle={displayBundle}
              busyAction={busyAction}
              onOpenIssue={openIssueInJira}
              onTransition={requestTransition}
              onUpdateMeta={handleUpdateTaskMeta}
              onOpenImport={() => setImportModalOpen(true)}
              onOpenAddTask={() => setAddTaskOpen(true)}
            />
          )}

          {activeTab === 'WHAT_IF' && (
            <WhatIfSimulator
              tasks={bundle.tasks}
              baseline={bundle}
              simulated={simBundle}
              simTaskKey={simTaskKey}
              simDelayMin={simDelayMin}
              busy={Boolean(busyAction)}
              onSelectTask={setSimTaskKey}
              onSimulate={handleSimulateSlip}
              onCommitSlip={(key, delay) => void handleRecordSlip(key, delay, true)}
              onClear={clearSimulation}
            />
          )}

          {activeTab === 'LAB' && (
            <section className="pz-lab-drawer">
              <div className="pz-lab-group">
                <span className="pz-lab-label">Dry-Run Clock</span>
                <input
                  type="number"
                  min={0}
                  max={360}
                  value={currentTimeMin}
                  onChange={(e) => setCurrentTimeMin(Math.max(0, Number(e.target.value) || 0))}
                  style={{ width: 68 }}
                />
                <button
                  className="pz-btn pz-btn-sm"
                  onClick={() => {
                    setDryRunClockOverride(true);
                    void refreshEvaluation(bundle.plan.id, currentTimeMin);
                  }}
                  disabled={Boolean(busyAction)}
                >
                  Apply t={currentTimeMin}m
                </button>
                <button
                  className="pz-btn pz-btn-sm"
                  onClick={() => {
                    const next = currentTimeMin + 15;
                    setDryRunClockOverride(true);
                    setCurrentTimeMin(next);
                    void refreshEvaluation(bundle.plan.id, next);
                  }}
                  disabled={Boolean(busyAction)}
                >
                  +15m
                </button>
              </div>

              <div className="pz-lab-divider" />

              <div className="pz-lab-group">
                <span className="pz-lab-label">Plan &amp; Tasks</span>
                <button
                  className="pz-btn pz-btn-sm"
                  onClick={() => setPlanModalMode('EDIT')}
                  disabled={Boolean(busyAction)}
                >
                  Edit Window / RTO Caps
                </button>
                <button
                  className="pz-btn pz-btn-sm"
                  onClick={() => setImportModalOpen(true)}
                  disabled={Boolean(busyAction)}
                >
                  ↓ Import Existing Jira Issues
                </button>
                <button
                  className="pz-btn pz-btn-sm"
                  onClick={() => setAddTaskOpen(true)}
                  disabled={Boolean(busyAction)}
                >
                  + Add Jira Task
                </button>
                <button
                  className="pz-btn pz-btn-sm"
                  onClick={handleCalibrate}
                  disabled={Boolean(busyAction)}
                >
                  Calibrate from Actuals
                </button>
              </div>

              <div className="pz-lab-divider" />

              <div className="pz-lab-group">
                <span className="pz-lab-label">Stress Tests</span>
                <button
                  className={`pz-btn pz-btn-sm ${hasCycle ? 'pz-btn-success' : ''}`}
                  onClick={handleToggleCycleTest}
                  disabled={Boolean(busyAction) || bundle.tasks.length < 2}
                >
                  {busyAction === 'cycle-test'
                    ? 'Updating Jira Link...'
                    : hasCycle
                      ? 'Remove Cycle Link'
                      : 'Inject Cycle Preflight Test'}
                </button>
                <button
                  className="pz-btn pz-btn-sm"
                  onClick={handleSeedDemo}
                  disabled={Boolean(busyAction)}
                >
                  Seed Fresh Demo Copy
                </button>
                <button
                  className="pz-btn pz-btn-sm"
                  onClick={handleReset}
                  disabled={Boolean(busyAction)}
                >
                  Reset Run
                </button>
              </div>
            </section>
          )}

          {activeTab === 'AUDIT' && (
            <AuditEvidenceView
              planSlug={bundle.plan.plan_slug}
              tasks={displayBundle.tasks}
              report={auditReport}
              busyAction={busyAction}
              onRefreshVerify={handleExportAudit}
              onPostToJira={handlePostBriefToJira}
              onOpenIssue={openIssueInJira}
              onCopyMarkdown={(md) => {
                navigator.clipboard?.writeText(md);
                setToastMsg('Copied SHA-256 Audit Markdown to clipboard.');
              }}
              onDownloadMarkdown={handleDownloadAuditFile}
            />
          )}

          <PnrGuardrailModal
            request={guardrail}
            busy={Boolean(busyAction)}
            onCancel={() => setGuardrail(null)}
            onConfirm={handleConfirmGuardrail}
          />
        </>
      )}

      <PlanModal
        mode={planModalMode}
        projectKey={selectedProject}
        activePlan={bundle?.plan ?? null}
        busy={busyAction === 'save-plan'}
        onCancel={() => setPlanModalMode(null)}
        onSubmit={handleSavePlan}
      />

      {bundle && (
        <AddTaskModal
          open={addTaskOpen}
          planSlug={bundle.plan.plan_slug}
          resourceMode={bundle.resourceMode}
          existingTasks={bundle.tasks}
          assignableUsers={assignableUsers}
          busy={busyAction === 'create-task'}
          onCancel={() => setAddTaskOpen(false)}
          onSubmit={handleCreateTask}
        />
      )}

      {bundle && (
        <ImportIssuesModal
          open={importModalOpen}
          projectKey={selectedProject}
          planSlug={bundle.plan.plan_slug}
          busy={busyAction === 'import-issues'}
          onCancel={() => setImportModalOpen(false)}
          onImport={handleImportIssues}
        />
      )}
    </div>
  );
}