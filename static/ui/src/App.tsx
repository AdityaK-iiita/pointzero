import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { router, view } from '@forge/bridge';
import { AddTaskModal } from './components/AddTaskModal';
import { ImportIssuesModal } from './components/ImportIssuesModal';
import { IssuePanelView } from './components/IssuePanelView';
import { PlanModal } from './components/PlanModal';
import { GuardrailRequest, PnrGuardrailModal } from './components/PnrGuardrailModal';
import { ControlRoomShell } from './components/control-room/ControlRoomShell';
import { OverviewSection } from './components/control-room/OverviewSection';
import { ConfigurationSection } from './components/control-room/ConfigurationSection';
import { AssessmentSection } from './components/control-room/AssessmentSection';
import { ExecutionSection } from './components/control-room/ExecutionSection';
import { RecoverySection } from './components/control-room/RecoverySection';
import { EvidenceSection } from './components/control-room/EvidenceSection';
import { GlobalNav } from './components/shell/GlobalNav';
import { PointZeroLogo } from './components/shell/PointZeroLogo';
import { IssueContextDrawer } from './components/shell/IssueContextDrawer';
import { ContextualGuideDrawer } from './components/help/ContextualGuideDrawer';
import { GuideTopicId } from './content/userGuides';
import { CommandCenterView } from './components/views/CommandCenterView';

const OperationsListView = lazy(() =>
  import('./components/views/OperationsListView').then((m) => ({
    default: m.OperationsListView,
  }))
);
const IntelligenceView = lazy(() =>
  import('./components/views/IntelligenceView').then((m) => ({
    default: m.IntelligenceView,
  }))
);
const AdministrationView = lazy(() =>
  import('./components/views/AdministrationView').then((m) => ({
    default: m.AdministrationView,
  }))
);
const OperationWizardView = lazy(() =>
  import('./components/views/OperationWizardView').then((m) => ({
    default: m.OperationWizardView,
  }))
);
import { pointzeroApi } from './services/pointzeroApi';
import {
  coreBundleToOperationRecord,
  planBundleToOperationRecord,
} from './utils/operationAdapter';
import {
  AuditReportResponse,
  BackendClaim,
  BackendEvidenceReference,
  BackendEvidenceSourceType,
  BackendObservationValue,
  BackendOperationAggregate,
  BackendOperationalTask,
  BackendRecoveryPath,
  BackendRecoveryPrerequisiteCheck,
  BackendSafetyCheck,
  BackendSafetyRequirement,
  ControlRoomSection,
  CoreAuditReportResponse,
  CoreOperationHistoryResponse,
  CoreOperationResponse,
  GlobalDestination,
  JiraProjectSummary,
  JiraUserSummary,
  LoadedPlanBundle,
  OperationLifecycle,
  OperationRecord,
  PlanHeaderRow,
} from './types';

interface ForgeViewContext {
  moduleKey?: string;
  siteUrl?: string;
  extension?: {
    project?: { key?: string };
    issue?: { key?: string };
  };
}

const CORE_OP_IDS_STORAGE = 'pz_core_operation_ids_v1';

function readStoredCoreOperationIds(): string[] {
  try {
    const raw = window.localStorage.getItem(CORE_OP_IDS_STORAGE);
    const parsed = raw ? (JSON.parse(raw) as unknown) : [];
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function writeStoredCoreOperationIds(ids: string[]) {
  try {
    window.localStorage.setItem(CORE_OP_IDS_STORAGE, JSON.stringify([...new Set(ids)]));
  } catch {
    // ignore storage quota errors
  }
}

export default function App() {
  const [ctx, setCtx] = useState<ForgeViewContext | null>(null);
  const [forgeAvailable, setForgeAvailable] = useState<boolean>(false);
  const [booting, setBooting] = useState<boolean>(true);
  const [initialLoadDone, setInitialLoadDone] = useState<boolean>(false);
  const [actorAccountId, setActorAccountId] = useState<string | null>(null);
  const [isVerifiedApprover, setIsVerifiedApprover] = useState<boolean | null>(null);
  const [approverCount, setApproverCount] = useState<number | null>(null);
  const [isGlobalAdmin, setIsGlobalAdmin] = useState<boolean>(false);

  // Navigation state
  const [destination, setDestination] = useState<GlobalDestination>('COMMAND_CENTER');
  const [activeOperationId, setActiveOperationId] = useState<string | null>(null);
  const [controlSection, setControlSection] = useState<ControlRoomSection>('OVERVIEW');
  const [wizardOpen, setWizardOpen] = useState<boolean>(false);
  const [inspectedIssue, setInspectedIssue] = useState<{
    operationId: string;
    issueKey: string;
  } | null>(null);
  const [guideOpen, setGuideOpen] = useState<boolean>(false);
  const [guideTopicId, setGuideTopicId] = useState<GuideTopicId>('COMMAND_CENTER');

  // Backend-loaded Jira & Cutover Plan state
  const [projects, setProjects] = useState<JiraProjectSummary[]>([]);
  const [selectedProject, setSelectedProject] = useState<string>('');
  const [plans, setPlans] = useState<PlanHeaderRow[]>([]);
  const [bundlesByPlanId, setBundlesByPlanId] = useState<
    Record<string, LoadedPlanBundle>
  >({});
  const [auditsByPlanId, setAuditsByPlanId] = useState<
    Record<string, AuditReportResponse>
  >({});
  const [assignableUsers, setAssignableUsers] = useState<JiraUserSummary[]>([]);

  // Backend-loaded Core Operations state (keyed by operationId)
  const [coreResponsesById, setCoreResponsesById] = useState<
    Record<string, CoreOperationResponse>
  >({});
  const [coreHistoriesById, setCoreHistoriesById] = useState<
    Record<string, CoreOperationHistoryResponse>
  >({});
  const [coreAuditsById, setCoreAuditsById] = useState<
    Record<string, CoreAuditReportResponse>
  >({});

  // Interactive Cutover, Simulation, Clock & Modal States
  const [simBundle, setSimBundle] = useState<LoadedPlanBundle | null>(null);
  const [simTaskKey, setSimTaskKey] = useState<string>('');
  const [simDelayMin, setSimDelayMin] = useState<number>(0);
  const [guardrail, setGuardrail] = useState<GuardrailRequest | null>(null);
  const [planModalMode, setPlanModalMode] = useState<'CREATE' | 'EDIT' | null>(null);
  const [addTaskOpen, setAddTaskOpen] = useState<boolean>(false);
  const [importModalOpen, setImportModalOpen] = useState<boolean>(false);

  const [currentTimeMin, setCurrentTimeMin] = useState<number>(0);
  const [dryRunClockOverride, setDryRunClockOverride] = useState<boolean>(false);
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(true);
  const [isBackgroundSyncing, setIsBackgroundSyncing] = useState<boolean>(false);
  const [lastSyncedAtMs, setLastSyncedAtMs] = useState<number | null>(null);

  const [loadingWorkspace, setLoadingWorkspace] = useState<boolean>(false);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const evalGenerationRef = useRef<number>(0);
  const bgSyncInFlightRef = useRef<boolean>(false);
  const forgeHistoryRef = useRef<{ push?: (path: string) => void } | null>(null);

  const navigateToDestination = (dest: GlobalDestination) => {
    setGuideOpen(false);
    setWizardOpen(false);
    setActiveOperationId(null);
    setDestination(dest);
    const routeMap: Record<GlobalDestination, string> = {
      COMMAND_CENTER: '/command-center',
      OPERATIONS: '/operations',
      INTELLIGENCE: '/intelligence',
      ADMINISTRATION: '/administration',
    };
    if (
      ctx?.moduleKey === 'pz-command-center' &&
      typeof forgeHistoryRef.current?.push === 'function'
    ) {
      try {
        forgeHistoryRef.current.push(routeMap[dest]);
      } catch {
        // ignore history push errors outside Forge globalPage context
      }
    }
  };

  // Sync Forge manifest globalPage routes (command-center, operations, intelligence, administration)
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    const syncRoute = (pathname: string) => {
      const seg = pathname.split('/').filter(Boolean).pop()?.toLowerCase() ?? '';
      if (seg === 'command-center') {
        setWizardOpen(false);
        setActiveOperationId(null);
        setDestination('COMMAND_CENTER');
      } else if (seg === 'operations') {
        setWizardOpen(false);
        setActiveOperationId(null);
        setDestination('OPERATIONS');
      } else if (seg === 'intelligence') {
        setWizardOpen(false);
        setActiveOperationId(null);
        setDestination('INTELLIGENCE');
      } else if (seg === 'administration') {
        setWizardOpen(false);
        setActiveOperationId(null);
        setDestination('ADMINISTRATION');
      }
    };

    view
      .createHistory()
      .then((history) => {
        forgeHistoryRef.current = history as { push?: (path: string) => void };
        if (history?.location?.pathname) syncRoute(history.location.pathname);
        if (typeof history?.listen === 'function') {
          const stop = (
            history.listen as (
              cb: (
                update: { pathname?: string; location?: { pathname?: string } } | string
              ) => void
            ) => (() => void) | void
          )((loc) => {
            const p =
              typeof loc === 'string'
                ? loc
                : loc?.location?.pathname ?? loc?.pathname;
            if (p) syncRoute(p);
          });
          if (typeof stop === 'function') unlisten = stop;
        }
      })
      .catch(() => {
        if (typeof window !== 'undefined' && window.location?.pathname) {
          syncRoute(window.location.pathname);
        }
      });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  const refreshApproverStatus = async () => {
    try {
      const status = await pointzeroApi.getAuthorityStatus();
      setIsVerifiedApprover(status.isApprover);
      setActorAccountId(status.currentActorAccountId);
      setApproverCount(status.approverCount);
      setIsGlobalAdmin(status.isGlobalAdmin);
    } catch {
      setIsVerifiedApprover(false);
    }
  };

  // Detect Forge context & bootstrap real backend connectivity
  useEffect(() => {
    let cancelled = false;
    view
      .getContext()
      .then(async (c) => {
        if (cancelled) return;
        const typed = c as ForgeViewContext;
        setCtx(typed);
        setForgeAvailable(true);
        if (typed.extension?.project?.key) {
          setSelectedProject(typed.extension.project.key);
        }
        if (typed.moduleKey !== 'pz-issue-ops-panel') {
          try {
            await pointzeroApi.ping();
            await pointzeroApi.ensureMigrations();
            const [list] = await Promise.all([
              pointzeroApi.listProjects(),
              refreshApproverStatus(),
            ]);
            if (!cancelled) {
              setProjects(list);
              if (!typed.extension?.project?.key && list.length > 0) {
                setSelectedProject(list[0].key);
              }
            }
          } catch (e) {
            if (!cancelled) {
              setErrorMsg(
                e instanceof Error ? e.message : 'Failed to connect to Forge backend.'
              );
            }
          } finally {
            if (!cancelled) setBooting(false);
          }
        } else {
          setBooting(false);
          setInitialLoadDone(true);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setForgeAvailable(false);
          setBooting(false);
          setInitialLoadDone(true);
          setErrorMsg(
            'Atlassian Forge bridge is unavailable outside Jira. Open PointZero inside Jira to connect to the live backend.'
          );
        }
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const loadCoreOperations = async () => {
    const nextOps: Record<string, CoreOperationResponse> = {};
    try {
      const listed = await pointzeroApi.listOperations();
      for (const bundle of listed.operations) {
        nextOps[bundle.operation.id] = bundle;
      }
      if (listed.operations.length > 0) {
        writeStoredCoreOperationIds(listed.operations.map((b) => b.operation.id));
      }
    } catch {
      // Fall back to local index only if listing failed
      const ids = readStoredCoreOperationIds();
      const results = await Promise.all(
        ids.map(async (id) => {
          try {
            return await pointzeroApi.getOperation(id);
          } catch {
            return null;
          }
        })
      );
      for (const item of results) {
        if (item) nextOps[item.operation.id] = item;
      }
    }

    setCoreResponsesById(nextOps);
  };

  const refreshWorkspace = async (projectKey = selectedProject) => {
    if (!forgeAvailable || ctx?.moduleKey === 'pz-issue-ops-panel') return;
    setLoadingWorkspace(true);
    setErrorMsg(null);
    try {
      const jobs: Array<Promise<void>> = [loadCoreOperations()];
      if (projectKey) {
        jobs.push(
          (async () => {
            const [planList, users] = await Promise.all([
              pointzeroApi.listPlans(projectKey),
              pointzeroApi.getAssignableUsers(projectKey),
            ]);
            setPlans(planList);
            setAssignableUsers(users);
            const entries = await Promise.all(
              planList.map(async (pl) => {
                const bundle = await pointzeroApi.loadPlanEvaluation({ planId: pl.id });
                return [pl.id, bundle] as const;
              })
            );
            setBundlesByPlanId(Object.fromEntries(entries));
            setLastSyncedAtMs(Date.now());
          })()
        );
      }
      await Promise.all(jobs);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to load workspace data from backend.');
    } finally {
      setLoadingWorkspace(false);
      setInitialLoadDone(true);
    }
  };

  useEffect(() => {
    if (forgeAvailable && ctx?.moduleKey !== 'pz-issue-ops-panel') {
      void refreshWorkspace(selectedProject);
    }
  }, [forgeAvailable, selectedProject, ctx?.moduleKey]);

  // Combine Core Operations and Cutover Plans from authoritative backend records
  const operations = useMemo<OperationRecord[]>(() => {
    const coreOps = Object.values(coreResponsesById).map((res) =>
      coreBundleToOperationRecord(
        res,
        coreHistoriesById[res.operation.id] ?? null
      )
    );
    const planOps = plans
      .map((pl) => bundlesByPlanId[pl.id])
      .filter((b): b is LoadedPlanBundle => Boolean(b))
      .map((bundle) =>
        planBundleToOperationRecord(bundle, auditsByPlanId[bundle.plan.id])
      );
    return [...coreOps, ...planOps];
  }, [coreResponsesById, coreHistoriesById, plans, bundlesByPlanId, auditsByPlanId]);

  const activeOperation = useMemo(
    () => operations.find((op) => op.id === activeOperationId) ?? null,
    [operations, activeOperationId]
  );

  // Sync simulation/clock defaults when switching active record
  useEffect(() => {
    if (activeOperation?.cutoverBundle?.evaluatedTimeMin !== undefined) {
      setCurrentTimeMin(activeOperation.cutoverBundle.evaluatedTimeMin);
    } else {
      setCurrentTimeMin(0);
    }
    setSimBundle(null);
    setSimDelayMin(0);
    if (activeOperation?.cutoverBundle?.templateKeyMap?.T4) {
      setSimTaskKey(activeOperation.cutoverBundle.templateKeyMap.T4);
    } else if (activeOperation?.cutoverBundle?.tasks[0]) {
      setSimTaskKey(activeOperation.cutoverBundle.tasks[0].key);
    } else {
      setSimTaskKey('');
    }
  }, [activeOperationId]);

  // Live War-Room 15s background polling
  const activeBundle = activeOperation?.cutoverBundle;
  const isLiveActive = Boolean(activeBundle?.liveSession?.active);
  useEffect(() => {
    if (!forgeAvailable || !isLiveActive || !autoSyncEnabled || !activeBundle) return;
    const planId = activeBundle.plan.id;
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
      void refreshLiveBundle(planId, dryRunClockOverride ? currentTimeMin : undefined, true);
    }, 15000);
    return () => window.clearInterval(id);
  }, [
    forgeAvailable,
    isLiveActive,
    autoSyncEnabled,
    activeBundle?.plan.id,
    busyAction,
    simBundle,
    guardrail,
    planModalMode,
    addTaskOpen,
    importModalOpen,
    dryRunClockOverride,
    currentTimeMin,
  ]);

  // Jira Issue Panel Entry Point
  if (ctx?.moduleKey === 'pz-issue-ops-panel') {
    const issueKey = ctx.extension?.issue?.key ?? '';
    const projectKey = ctx.extension?.project?.key ?? '';
    return <IssuePanelView issueKey={issueKey} projectKey={projectKey} />;
  }

  const getEvalTimeArg = (): number | undefined =>
    activeBundle?.liveSession?.active && !dryRunClockOverride ? undefined : currentTimeMin;

  const applyReturnedBundle = (next: LoadedPlanBundle) => {
    setBundlesByPlanId((prev) => ({ ...prev, [next.plan.id]: next }));
    setLastSyncedAtMs(Date.now());
    if (typeof next.evaluatedTimeMin === 'number') {
      setCurrentTimeMin(next.evaluatedTimeMin);
    }
  };

  const refreshLiveBundle = async (
    planId: string,
    timeMin?: number,
    silent = false
  ) => {
    if (silent && bgSyncInFlightRef.current) return;
    const reqGen = silent ? evalGenerationRef.current : ++evalGenerationRef.current;
    try {
      if (silent) {
        bgSyncInFlightRef.current = true;
        setIsBackgroundSyncing(true);
      } else {
        setBusyAction('loading');
        setErrorMsg(null);
      }
      const data = await pointzeroApi.loadPlanEvaluation({
        planId,
        currentTimeMin: timeMin,
      });
      if (reqGen === evalGenerationRef.current) {
        applyReturnedBundle(data);
      }
    } catch (e) {
      if (!silent) setErrorMsg(e instanceof Error ? e.message : 'Evaluation failed.');
    } finally {
      if (silent) {
        bgSyncInFlightRef.current = false;
        setIsBackgroundSyncing(false);
      } else {
        setBusyAction(null);
      }
    }
  };

  const loadCoreOperationById = async (operationId: string) => {
    setBusyAction('load-core-op');
    setErrorMsg(null);
    try {
      const [opRes, histRes] = await Promise.all([
        pointzeroApi.getOperation(operationId),
        pointzeroApi.listOperationHistory(operationId),
      ]);
      setCoreResponsesById((prev) => ({ ...prev, [operationId]: opRes }));
      setCoreHistoriesById((prev) => ({ ...prev, [operationId]: histRes }));
      writeStoredCoreOperationIds([...readStoredCoreOperationIds(), operationId]);
      setActiveOperationId(operationId);
      setControlSection('OVERVIEW');
      setToastMsg(`Loaded Core Operation ${operationId.slice(0, 8)} (v${opRes.operation.stateVersion}).`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to load Operation from backend.');
    } finally {
      setBusyAction(null);
    }
  };

  const refreshCoreOperation = async (operationId: string) => {
    setBusyAction('load-core-history');
    setErrorMsg(null);
    try {
      const [opRes, histRes] = await Promise.all([
        pointzeroApi.getOperation(operationId),
        pointzeroApi.listOperationHistory(operationId),
      ]);
      setCoreResponsesById((prev) => ({ ...prev, [operationId]: opRes }));
      setCoreHistoriesById((prev) => ({ ...prev, [operationId]: histRes }));
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to refresh Operation state.');
    } finally {
      setBusyAction(null);
    }
  };

  const openIssueInJira = (issueKey: string) => {
    const url = ctx?.siteUrl
      ? `${ctx.siteUrl.replace(/\/$/, '')}/browse/${issueKey}`
      : `/browse/${issueKey}`;
    void router.open(url);
  };

  const openOperation = (opId: string, section: ControlRoomSection = 'OVERVIEW') => {
    setGuideOpen(false);
    setWizardOpen(false);
    setActiveOperationId(opId);
    setControlSection(section);
    const targetOp = operations.find((o) => o.id === opId);
    if (section === 'EVIDENCE') {
      if (targetOp?.cutoverBundle) {
        void handleExportAudit(targetOp.cutoverBundle.plan.id);
      } else if (targetOp?.sourceKind === 'CORE_BACKEND') {
        void refreshCoreOperation(targetOp.id);
        void handleExportCoreAudit(targetOp.id);
      }
    }
  };

  const handleSeedDemoPlan = async () => {
    if (!selectedProject) return;
    setBusyAction('seeding');
    setErrorMsg(null);
    try {
      const seeded = await pointzeroApi.seedDemoPlan(selectedProject, plans.length > 0);
      await refreshWorkspace(selectedProject);
      setActiveOperationId(seeded.plan.id);
      setControlSection('OVERVIEW');
      setToastMsg(`Seeded 14 Jira issues and 15 Blocks links into ${selectedProject}.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Seeding failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveCoreConfiguration = async (payload: {
    expectedAggregateVersion?: number;
    tasks: BackendOperationalTask[];
    recoveryPaths: BackendRecoveryPath[];
    prerequisiteChecks: BackendRecoveryPrerequisiteCheck[];
    jiraProjectKey?: string | null;
    linkedJiraKeys?: string[];
    window?: { earliestStartAt: string; latestFinishAt: string } | null;
    resourceCapacities?: Array<{ resourceId: string; availableUnits: number }>;
  }): Promise<boolean> => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return false;
    setBusyAction('configure-op');
    setErrorMsg(null);
    try {
      await pointzeroApi.configureOperation({
        operationId: activeOperation.id,
        ...payload,
      });
      await refreshCoreOperation(activeOperation.id);
      setToastMsg('Saved Core Operation configuration revision to backend.');
      return true;
    } finally {
      setBusyAction(null);
    }
  };

  const handleConfigureOperationSafety = async (payload: {
    requirements: BackendSafetyRequirement[];
    checks: BackendSafetyCheck[];
    claims: BackendClaim[];
  }): Promise<boolean> => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return false;
    setBusyAction('configure-safety');
    setErrorMsg(null);
    try {
      const res = await pointzeroApi.configureOperationSafety({
        operationId: activeOperation.id,
        ...payload,
      });
      await refreshCoreOperation(activeOperation.id);
      setToastMsg(
        `Saved safety rules (v${res.safetyConfig.safetyVersion}) — Decision: ${res.decisionRecord.decision.outcome}.`
      );
      return true;
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to save safety configuration.');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleRecordOperationObservation = async (payload: {
    sourceType?: BackendEvidenceSourceType;
    sourceName?: string;
    reference: BackendEvidenceReference;
    subject: string;
    value: BackendObservationValue;
    supersedesObservationId?: string | null;
  }): Promise<boolean> => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return false;
    setBusyAction('record-observation');
    setErrorMsg(null);
    try {
      const res = await pointzeroApi.recordOperationObservation({
        operationId: activeOperation.id,
        ...payload,
      });
      await refreshCoreOperation(activeOperation.id);
      setToastMsg(
        `Recorded observation for "${payload.subject}" — Decision updated: ${res.decisionRecord.decision.outcome}.`
      );
      return true;
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to record observation.');
      return false;
    } finally {
      setBusyAction(null);
    }
  };

  const handleEvaluateCoreOperation = async () => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return;
    setBusyAction('evaluate-core');
    setErrorMsg(null);
    try {
      const decRec = await pointzeroApi.evaluateCoreOperation(activeOperation.id);
      await refreshCoreOperation(activeOperation.id);
      setToastMsg(
        `Assessed Feasibility, Safety & Recoverability — Decision: ${decRec.decision.outcome}.`
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Evaluation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleAuthorizeCoreOperation = async (explanation: string) => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return;
    setBusyAction('authorize-core');
    setErrorMsg(null);
    try {
      await pointzeroApi.authorizeCoreOperation({
        operationId: activeOperation.id,
        explanation,
      });
      await refreshCoreOperation(activeOperation.id);
      setToastMsg('Operation authorized by independent Operational Approver.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Authorization rejected.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRevokeCoreAuthorization = async (authorizationId: string, reason: string) => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return;
    setBusyAction('revoke-core-auth');
    setErrorMsg(null);
    try {
      await pointzeroApi.revokeCoreOperationAuthorization({
        operationId: activeOperation.id,
        authorizationId,
        reason,
      });
      await refreshCoreOperation(activeOperation.id);
      setToastMsg('Authorization revoked and recorded in audit trail.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Revocation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleUpdateCoreTaskStatus = async (
    taskId: string,
    targetLifecycle: BackendOperationalTask['lifecycle'],
    expectedAggregateVersion: number,
    overrideReason?: string
  ) => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return;
    setBusyAction(`core-task-${taskId}`);
    setErrorMsg(null);
    try {
      await pointzeroApi.updateCoreTaskStatus({
        operationId: activeOperation.id,
        taskId,
        targetLifecycle,
        expectedAggregateVersion,
        overrideReason,
      });
      await refreshCoreOperation(activeOperation.id);
      setToastMsg(`Updated task ${taskId} → ${targetLifecycle}.`);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Task lifecycle update rejected.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSeedFlagshipScenario = async () => {
    setBusyAction('seed-flagship');
    setErrorMsg(null);
    try {
      const targetProject = selectedProject || undefined;
      const seeded = await pointzeroApi.seedFlagshipFirmwareScenario(targetProject);
      let cutoverSeeded = false;
      let cutoverWarning: string | null = null;
      if (selectedProject && plans.length === 0) {
        try {
          await pointzeroApi.seedDemoPlan(selectedProject, false);
          cutoverSeeded = true;
        } catch (cutErr) {
          cutoverWarning =
            cutErr instanceof Error
              ? cutErr.message
              : 'Sample cutover schedule could not be seeded.';
        }
      }
      if (selectedProject) {
        await refreshWorkspace(selectedProject);
      } else {
        await loadCoreOperations();
      }
      setActiveOperationId(seeded.operation.id);
      setControlSection('OVERVIEW');
      const jiraCount =
        seeded.linkedJiraIssues?.length ??
        seeded.linkedJiraKeys?.length ??
        seeded.meta?.linkedJiraKeys.length ??
        0;
      const warnings = [seeded.jiraSyncWarning, cutoverWarning].filter(
        (w): w is string => Boolean(w)
      );
      if (warnings.length > 0) {
        setErrorMsg(warnings.join(' · '));
      }
      setToastMsg(
        `Ready: Firmware v4.2 Rollout (${seeded.decisionRecord.decision.outcome})${
          jiraCount > 0 ? ` with ${jiraCount} linked Jira issues` : ''
        }${cutoverSeeded ? ' + Core Banking Cutover Plan loaded.' : '.'}`
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to seed Flagship scenario.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExecuteCoreRecoveryPath = async (
    recoveryPathId: string,
    expectedStateVersion: number,
    reason: string
  ) => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return;
    setBusyAction(`recover-core-${recoveryPathId}`);
    setErrorMsg(null);
    try {
      const updated = await pointzeroApi.executeCoreRecoveryPath({
        operationId: activeOperation.id,
        recoveryPathId,
        expectedStateVersion,
        reason,
      });
      await refreshCoreOperation(activeOperation.id);
      setToastMsg(
        `Activated recovery path — Operation is now ${updated.lifecycle} (v${updated.stateVersion}).`
      );
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Recovery activation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTransitionCoreLifecycle = async (
    targetLifecycle: OperationLifecycle,
    expectedStateVersion: number,
    reason: string
  ) => {
    if (!activeOperation || activeOperation.sourceKind !== 'CORE_BACKEND') return;
    setBusyAction('transition-core');
    setErrorMsg(null);
    try {
      const updated = await pointzeroApi.transitionOperation({
        operationId: activeOperation.id,
        targetLifecycle,
        expectedStateVersion,
        reason,
      });
      await refreshCoreOperation(activeOperation.id);
      setToastMsg(
        `Transitioned Operation → ${updated.lifecycle} (stateVersion v${updated.stateVersion}).`
      );
    } finally {
      setBusyAction(null);
    }
  };

  const handleSimulateSlip = async (issueKey: string, delayMinutes: number) => {
    setSimTaskKey(issueKey);
    setSimDelayMin(delayMinutes);
    if (!activeOperation?.cutoverBundle) return;
    try {
      setBusyAction('simulating');
      setErrorMsg(null);
      const preview = await pointzeroApi.loadPlanEvaluation({
        planId: activeOperation.cutoverBundle.plan.id,
        currentTimeMin: getEvalTimeArg(),
        simulatedSlip: { issueKey, delayMinutes },
      });
      setSimBundle(preview);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Simulation failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleRecordSlip = async (
    issueKey: string,
    deltaMin: number,
    replaceAbsolute = false
  ) => {
    if (!activeOperation?.cutoverBundle) return;
    const task = activeOperation.cutoverBundle.tasks.find((t) => t.key === issueKey);
    const nextSlip = replaceAbsolute
      ? Math.max(0, deltaMin)
      : Math.max(0, (task?.reportedSlipMin ?? 0) + deltaMin);
    try {
      setBusyAction(`slip-${issueKey}`);
      setErrorMsg(null);
      setSimBundle(null);
      const updated = await pointzeroApi.recordTaskSlip({
        planId: activeOperation.cutoverBundle.plan.id,
        issueKey,
        reportedSlipMin: nextSlip,
        currentTimeMin: getEvalTimeArg(),
        reason: `Operator logged ${nextSlip}m slip variance`,
      });
      applyReturnedBundle(updated);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Failed to record slip.');
    } finally {
      setBusyAction(null);
    }
  };

  const executeTransitionTask = async (
    issueKey: string,
    targetStatus: 'TODO' | 'IN_PROGRESS' | 'DONE',
    overrideReason?: string
  ) => {
    if (!activeOperation?.cutoverBundle) return;
    try {
      setBusyAction(`status-${issueKey}`);
      setErrorMsg(null);
      setSimBundle(null);
      const updated = await pointzeroApi.transitionTaskStatus({
        planId: activeOperation.cutoverBundle.plan.id,
        issueKey,
        targetStatus,
        currentTimeMin: getEvalTimeArg(),
        overrideReason,
      });
      applyReturnedBundle(updated);
      setGuardrail(null);
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Jira task transition failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const requestTransitionTask = (
    issueKey: string,
    targetStatus: 'TODO' | 'IN_PROGRESS' | 'DONE'
  ) => {
    if (!activeOperation?.cutoverBundle) return;
    const task = activeOperation.cutoverBundle.tasks.find((t) => t.key === issueKey);
    if (!task) return;

    if (targetStatus === 'IN_PROGRESS') {
      if (task.reversibility === 'IRREVERSIBLE') {
        setGuardrail({ kind: 'IRREVERSIBLE_START', task });
        return;
      }
      const statusMap = new Map(
        activeOperation.cutoverBundle.tasks.map((t) => [t.key, t.status])
      );
      const incomplete = task.predecessors.filter((pk) => statusMap.get(pk) !== 'DONE');
      if (incomplete.length > 0) {
        setGuardrail({
          kind: 'OUT_OF_ORDER_START',
          task,
          incompletePredecessors: incomplete,
        });
        return;
      }
    }

    void executeTransitionTask(issueKey, targetStatus);
  };

  const handleExportAudit = async (planIdOverride?: string) => {
    const planId = planIdOverride ?? activeOperation?.cutoverBundle?.plan.id;
    if (!planId) return;
    try {
      setBusyAction('export');
      setErrorMsg(null);
      const res = await pointzeroApi.exportAuditMarkdown(planId, getEvalTimeArg());
      setAuditsByPlanId((prev) => ({ ...prev, [planId]: res }));
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Audit verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleExportCoreAudit = async (opIdOverride?: string) => {
    const opId =
      opIdOverride ??
      (activeOperation?.sourceKind === 'CORE_BACKEND' ? activeOperation.id : undefined);
    if (!opId) return;
    try {
      setBusyAction('export-core');
      setErrorMsg(null);
      const res = await pointzeroApi.exportCoreOperationMarkdown(opId);
      setCoreAuditsById((prev) => ({ ...prev, [opId]: res }));
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : 'Core ledger verification failed.');
    } finally {
      setBusyAction(null);
    }
  };

  const openGuide = (topicId: GuideTopicId) => {
    setGuideTopicId(topicId);
    setGuideOpen(true);
  };

  const activeCoreAggregate: BackendOperationAggregate | null =
    activeOperation?.sourceKind === 'CORE_BACKEND'
      ? coreResponsesById[activeOperation.id]?.aggregate ?? null
      : null;

  if (booting || (forgeAvailable && !initialLoadDone)) {
    return (
      <div className="pz-shell">
        <div className="pz-boot-screen" role="status" aria-live="polite">
          <div className="pz-boot-card">
            <PointZeroLogo variant="light" size="md" />
            <div className="pz-boot-spinner" aria-hidden="true" />
            <h2>Setting up PointZero workspace…</h2>
            <p>
              Connecting to Jira projects, Operational Approvers, and Forge SQL assurance ledger.
            </p>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="pz-shell">
      <GlobalNav
        activeDestination={destination}
        inControlRoom={Boolean(activeOperationId)}
        inWizard={wizardOpen}
        forgeAvailable={forgeAvailable}
        actorAccountId={actorAccountId}
        isVerifiedApprover={isVerifiedApprover}
        approverCount={approverCount}
        projects={projects}
        selectedProject={selectedProject}
        onSelectProject={setSelectedProject}
        onSelectDestination={navigateToDestination}
        onStartCreateWizard={() => {
          setGuideOpen(false);
          setActiveOperationId(null);
          setWizardOpen(true);
        }}
      />

      <main className="pz-main">
        {errorMsg && (
          <div className="pz-error-banner" role="alert">
            <span>{errorMsg}</span>
            <button type="button" className="pz-close" onClick={() => setErrorMsg(null)}>
              ×
            </button>
          </div>
        )}
        {toastMsg && (
          <div className="pz-toast-banner">
            <span>{toastMsg}</span>
            <button type="button" className="pz-close" onClick={() => setToastMsg(null)}>
              ×
            </button>
          </div>
        )}

        {wizardOpen ? (
          <Suspense fallback={<div className="pz-empty-card">Loading creation wizard…</div>}>
            <OperationWizardView
              forgeAvailable={forgeAvailable}
              projects={projects}
              selectedProject={selectedProject}
              isVerifiedApprover={isVerifiedApprover}
              approverCount={approverCount}
              onGoToAdministration={() => {
                setWizardOpen(false);
                navigateToDestination('ADMINISTRATION');
              }}
              onCancel={() => setWizardOpen(false)}
              onToast={setToastMsg}
              onCreatedCoreOperation={async (newOp, partialWarning) => {
                writeStoredCoreOperationIds([...readStoredCoreOperationIds(), newOp.id]);
                setWizardOpen(false);
                await loadCoreOperationById(newOp.id);
                if (partialWarning) {
                  setErrorMsg(partialWarning);
                  setControlSection('CONFIGURATION');
                }
              }}
              onCreatedCutoverPlan={async (planId) => {
                setWizardOpen(false);
                await refreshWorkspace(selectedProject);
                setActiveOperationId(planId);
                setControlSection('OVERVIEW');
              }}
            />
          </Suspense>
        ) : activeOperation ? (
          <ControlRoomShell
            operation={activeOperation}
            activeSection={controlSection}
            onSelectSection={(sec) => {
              setGuideOpen(false);
              setControlSection(sec);
              if (sec === 'EVIDENCE') {
                if (activeOperation.cutoverBundle) {
                  void handleExportAudit(activeOperation.cutoverBundle.plan.id);
                } else if (activeOperation.sourceKind === 'CORE_BACKEND') {
                  void refreshCoreOperation(activeOperation.id);
                  void handleExportCoreAudit(activeOperation.id);
                }
              }
            }}
            onBackToOperations={() => navigateToDestination('OPERATIONS')}
          >
            {controlSection === 'OVERVIEW' && (
              <OverviewSection
                operation={activeOperation}
                actorAccountId={actorAccountId}
                isVerifiedApprover={isVerifiedApprover}
                approverCount={approverCount}
                busyAction={busyAction}
                onNavigateSection={setControlSection}
                onOpenAdministration={() => navigateToDestination('ADMINISTRATION')}
                onOpenIssueInJira={openIssueInJira}
                onInspectIssueContext={(issueKey) =>
                  setInspectedIssue({ operationId: activeOperation.id, issueKey })
                }
                onEvaluateCoreOperation={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleEvaluateCoreOperation
                    : undefined
                }
                onTransitionCoreLifecycle={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleTransitionCoreLifecycle
                    : undefined
                }
                onAuthorizeCoreOperation={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleAuthorizeCoreOperation
                    : undefined
                }
                onRevokeCoreAuthorization={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleRevokeCoreAuthorization
                    : undefined
                }
                onOpenGuide={(id) => openGuide(id)}
              />
            )}

            {controlSection === 'CONFIGURATION' && (
              <ConfigurationSection
                operation={activeOperation}
                coreAggregate={activeCoreAggregate}
                busyAction={busyAction}
                onOpenIssue={openIssueInJira}
                onTransitionTask={requestTransitionTask}
                onUpdateTaskMeta={async (issueKey, patch) => {
                  if (!activeOperation.cutoverBundle) return;
                  try {
                    setBusyAction(`meta-${issueKey}`);
                    setErrorMsg(null);
                    const updated = await pointzeroApi.updateTaskScheduleMeta({
                      planId: activeOperation.cutoverBundle.plan.id,
                      issueKey,
                      currentTimeMin: getEvalTimeArg(),
                      ...patch,
                    });
                    applyReturnedBundle(updated);
                    setToastMsg(`Updated ${issueKey} cutover metadata.`);
                  } catch (e) {
                    setErrorMsg(e instanceof Error ? e.message : 'Metadata update failed.');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                onOpenImportIssues={
                  activeOperation.cutoverBundle ? () => setImportModalOpen(true) : undefined
                }
                onOpenAddTask={
                  activeOperation.cutoverBundle ? () => setAddTaskOpen(true) : undefined
                }
                onOpenPlanModal={
                  activeOperation.cutoverBundle ? () => setPlanModalMode('EDIT') : undefined
                }
                onSaveCoreConfiguration={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleSaveCoreConfiguration
                    : undefined
                }
                onSaveCoreSafety={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleConfigureOperationSafety
                    : undefined
                }
                onReloadCoreOperation={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? () => refreshCoreOperation(activeOperation.id)
                    : undefined
                }
                onOpenGuide={(id) => openGuide(id)}
              />
            )}

            {controlSection === 'ASSESSMENT' && (
              <AssessmentSection
                operation={activeOperation}
                simBundle={simBundle}
                simTaskKey={simTaskKey}
                simDelayMin={simDelayMin}
                currentTimeMin={currentTimeMin}
                busyAction={busyAction}
                onSelectSimTask={setSimTaskKey}
                onSimulateSlip={(k, d) => void handleSimulateSlip(k, d)}
                onCommitSlip={(k, d) => void handleRecordSlip(k, d, true)}
                onClearSim={() => {
                  setSimBundle(null);
                  setSimDelayMin(0);
                }}
                onEvaluateCoreOperation={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleEvaluateCoreOperation
                    : undefined
                }
                onRecordCoreObservation={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleRecordOperationObservation
                    : undefined
                }
                onRefreshBackend={() => {
                  if (activeOperation.cutoverBundle) {
                    void refreshLiveBundle(
                      activeOperation.cutoverBundle.plan.id,
                      getEvalTimeArg()
                    );
                  } else if (activeOperation.sourceKind === 'CORE_BACKEND') {
                    void refreshCoreOperation(activeOperation.id);
                  }
                }}
                onOpenGuide={(id) => openGuide(id)}
              />
            )}

            {controlSection === 'EXECUTION' && (
              <ExecutionSection
                operation={activeOperation}
                assignableUsers={assignableUsers}
                currentTimeMin={currentTimeMin}
                dryRunClockOverride={dryRunClockOverride}
                autoSyncEnabled={autoSyncEnabled}
                isBackgroundSyncing={isBackgroundSyncing}
                lastSyncedAtMs={lastSyncedAtMs}
                busyAction={busyAction}
                onChangeTimeMin={setCurrentTimeMin}
                onApplyDryRunClock={(t) => {
                  setCurrentTimeMin(t);
                  setDryRunClockOverride(true);
                  if (activeOperation.cutoverBundle) {
                    void refreshLiveBundle(activeOperation.cutoverBundle.plan.id, t);
                  }
                }}
                onReturnToLiveClock={() => {
                  setDryRunClockOverride(false);
                  if (activeOperation.cutoverBundle) {
                    void refreshLiveBundle(activeOperation.cutoverBundle.plan.id, undefined);
                  }
                }}
                onStartLive={async () => {
                  if (!activeOperation.cutoverBundle) return;
                  try {
                    setBusyAction('live-start');
                    setErrorMsg(null);
                    const updated = await pointzeroApi.startLiveCutover(
                      activeOperation.cutoverBundle.plan.id
                    );
                    applyReturnedBundle(updated);
                    setToastMsg('Live Cutover T0 locked in SHA-256 ledger.');
                  } catch (e) {
                    setErrorMsg(e instanceof Error ? e.message : 'Failed to start live cutover.');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                onStopLive={async () => {
                  if (!activeOperation.cutoverBundle) return;
                  try {
                    setBusyAction('live-stop');
                    setErrorMsg(null);
                    const updated = await pointzeroApi.stopLiveCutover(
                      activeOperation.cutoverBundle.plan.id
                    );
                    applyReturnedBundle(updated);
                    setToastMsg('Live Cutover ended and logged to SHA-256 ledger.');
                  } catch (e) {
                    setErrorMsg(e instanceof Error ? e.message : 'Failed to stop live cutover.');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                onToggleAutoSync={setAutoSyncEnabled}
                onTransitionTask={requestTransitionTask}
                onRecordSlip={(k, d, abs) => void handleRecordSlip(k, d, abs)}
                onResolveConflict={async (conflict, newAccountId, newRoleName) => {
                  if (!activeOperation.cutoverBundle) return;
                  try {
                    setBusyAction(`reassign-${conflict.delayedTaskKey}`);
                    setErrorMsg(null);
                    const updated = await pointzeroApi.reassignTaskOwner({
                      planId: activeOperation.cutoverBundle.plan.id,
                      issueKey: conflict.delayedTaskKey,
                      newAccountId,
                      newRoleName,
                      currentTimeMin: getEvalTimeArg(),
                    });
                    applyReturnedBundle(updated);
                    setToastMsg(`Reassigned ${conflict.delayedTaskKey} and recalculated RCPS.`);
                  } catch (e) {
                    setErrorMsg(e instanceof Error ? e.message : 'Reassignment failed.');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                onToggleCycleTest={
                  activeOperation.cutoverBundle
                    ? async () => {
                        try {
                          setBusyAction('cycle-test');
                          setErrorMsg(null);
                          const res = await pointzeroApi.toggleCyclePreflightTest(
                            activeOperation.cutoverBundle!.plan.id,
                            getEvalTimeArg()
                          );
                          applyReturnedBundle(res);
                          setToastMsg(
                            res.cycleTestAction === 'INJECTED'
                              ? `Injected circular Jira Blocks link (${res.cycleEdge}).`
                              : `Removed circular Jira link (${res.cycleEdge}).`
                          );
                        } catch (e) {
                          setErrorMsg(e instanceof Error ? e.message : 'Cycle test failed.');
                        } finally {
                          setBusyAction(null);
                        }
                      }
                    : undefined
                }
                onCalibrate={
                  activeOperation.cutoverBundle
                    ? async () => {
                        try {
                          setBusyAction('calibrate');
                          setErrorMsg(null);
                          const res = await pointzeroApi.calibrateFromActuals(
                            activeOperation.cutoverBundle!.plan.id
                          );
                          setToastMsg(
                            res.updatedKeys.length > 0
                              ? `Calibrated ${res.updatedKeys.length} Jira task estimate(s) from actuals.`
                              : 'No completed tasks with timing variance found to calibrate.'
                          );
                          await refreshLiveBundle(
                            activeOperation.cutoverBundle!.plan.id,
                            getEvalTimeArg()
                          );
                        } catch (e) {
                          setErrorMsg(e instanceof Error ? e.message : 'Calibration failed.');
                        } finally {
                          setBusyAction(null);
                        }
                      }
                    : undefined
                }
                onResetExecution={
                  activeOperation.cutoverBundle
                    ? () => {
                        const b = activeOperation.cutoverBundle!;
                        setGuardrail({
                          kind: 'RESET_EXECUTION',
                          planName: b.plan.name,
                          nonTodoCount: b.tasks.filter((t) => t.status !== 'TODO').length,
                          isLiveActive: Boolean(b.liveSession?.active),
                        });
                      }
                    : undefined
                }
                onOpenIssue={openIssueInJira}
                onInspectIssueContext={(issueKey) =>
                  setInspectedIssue({ operationId: activeOperation.id, issueKey })
                }
                onTransitionCoreLifecycle={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleTransitionCoreLifecycle
                    : undefined
                }
                onUpdateCoreTaskStatus={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleUpdateCoreTaskStatus
                    : undefined
                }
                onRecordCoreObservation={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleRecordOperationObservation
                    : undefined
                }
                onNavigateSection={setControlSection}
                onOpenGuide={(id) => openGuide(id)}
              />
            )}

            {controlSection === 'RECOVERY' && (
              <RecoverySection
                operation={activeOperation}
                currentTimeMin={currentTimeMin}
                busyAction={busyAction}
                onTriggerAbortRollback={
                  activeOperation.cutoverBundle
                    ? () => {
                        const rb = activeOperation.cutoverBundle!.evaluation.rollback;
                        setGuardrail({
                          kind: 'ABORT_ROLLBACK',
                          activeRollbackKeys: rb?.activeRollbackKeys ?? [],
                          rollbackDuration: rb?.rollbackDuration ?? 0,
                          currentTimeMin,
                        });
                      }
                    : undefined
                }
                onExecuteCoreRecoveryPath={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? handleExecuteCoreRecoveryPath
                    : undefined
                }
                onOpenGuide={(id) => openGuide(id)}
              />
            )}

            {controlSection === 'EVIDENCE' && (
              <EvidenceSection
                operation={activeOperation}
                auditReport={
                  activeOperation.cutoverBundle
                    ? auditsByPlanId[activeOperation.cutoverBundle.plan.id] ?? null
                    : null
                }
                coreAuditReport={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? coreAuditsById[activeOperation.id] ?? null
                    : null
                }
                busyAction={busyAction}
                onRefreshVerify={() => void handleExportAudit()}
                onRefreshCoreVerify={() => void handleExportCoreAudit()}
                onRefreshCoreHistory={
                  activeOperation.sourceKind === 'CORE_BACKEND'
                    ? () => void refreshCoreOperation(activeOperation.id)
                    : undefined
                }
                onPostToJira={async (issueKey) => {
                  if (!activeOperation.cutoverBundle) return;
                  try {
                    setBusyAction('post-jira');
                    setErrorMsg(null);
                    await pointzeroApi.postEvidenceCommentToJira({
                      planId: activeOperation.cutoverBundle.plan.id,
                      issueKey,
                      currentTimeMin: getEvalTimeArg(),
                    });
                    await handleExportAudit(activeOperation.cutoverBundle.plan.id);
                    setToastMsg(`Posted signed evidence panel to Jira issue ${issueKey}.`);
                  } catch (e) {
                    setErrorMsg(e instanceof Error ? e.message : 'Failed to post Jira comment.');
                  } finally {
                    setBusyAction(null);
                  }
                }}
                onOpenIssue={openIssueInJira}
                onCopyMarkdown={(md) => {
                  navigator.clipboard?.writeText(md);
                  setToastMsg('Copied SHA-256 Audit Markdown to clipboard.');
                }}
                onDownloadMarkdown={(md) => {
                  const slug = activeOperation.cutoverBundle?.plan.plan_slug ?? activeOperation.code;
                  const blob = new Blob([md], { type: 'text/markdown;charset=utf-8' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `pointzero-audit-${slug}.md`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                onOpenGuide={(id) => openGuide(id)}
              />
            )}
          </ControlRoomShell>
        ) : (
          <>
            {destination === 'COMMAND_CENTER' && (
              <CommandCenterView
                operations={operations}
                forgeAvailable={forgeAvailable}
                isVerifiedApprover={isVerifiedApprover}
                approverCount={approverCount}
                isGlobalAdmin={isGlobalAdmin}
                loading={loadingWorkspace}
                errorMsg={errorMsg}
                selectedProject={selectedProject}
                onOpenOperation={openOperation}
                onOpenIssueInJira={openIssueInJira}
                onInspectIssueContext={(operationId, issueKey) =>
                  setInspectedIssue({ operationId, issueKey })
                }
                onGoToOperations={() => navigateToDestination('OPERATIONS')}
                onGoToAdministration={() => navigateToDestination('ADMINISTRATION')}
                onStartCreateWizard={() => setWizardOpen(true)}
                onSeedDemoPlan={
                  forgeAvailable && selectedProject
                    ? () => void handleSeedDemoPlan()
                    : undefined
                }
                onSeedFlagshipScenario={
                  forgeAvailable
                    ? () => void handleSeedFlagshipScenario()
                    : undefined
                }
                onRefresh={() => void refreshWorkspace(selectedProject)}
                onOpenGuide={(id) => openGuide(id)}
                busyAction={busyAction}
              />
            )}

            {destination === 'OPERATIONS' && (
              <Suspense fallback={<div className="pz-empty-card">Loading operations directory…</div>}>
                <OperationsListView
                  operations={operations}
                  forgeAvailable={forgeAvailable}
                  projects={projects}
                  selectedProject={selectedProject}
                  loading={loadingWorkspace}
                  errorMsg={errorMsg}
                  busyAction={busyAction}
                  onSelectProject={setSelectedProject}
                  onOpenOperation={(id) => openOperation(id, 'OVERVIEW')}
                  onOpenIssueInJira={openIssueInJira}
                  onInspectIssueContext={(operationId, issueKey) =>
                    setInspectedIssue({ operationId, issueKey })
                  }
                  onStartCreateWizard={() => setWizardOpen(true)}
                  onLoadOperationById={loadCoreOperationById}
                  onSeedDemoPlan={
                    forgeAvailable && selectedProject
                      ? () => void handleSeedDemoPlan()
                      : undefined
                  }
                  onSeedFlagshipScenario={
                    forgeAvailable
                      ? () => void handleSeedFlagshipScenario()
                      : undefined
                  }
                  onRefreshLive={() => void refreshWorkspace(selectedProject)}
                  onOpenGuide={(id) => openGuide(id)}
                />
              </Suspense>
            )}

            {destination === 'INTELLIGENCE' && (
              <Suspense fallback={<div className="pz-empty-card">Loading intelligence…</div>}>
                <IntelligenceView
                  operations={operations}
                  onOpenOperation={openOperation}
                  onOpenGuide={(id) => openGuide(id)}
                />
              </Suspense>
            )}

            {destination === 'ADMINISTRATION' && (
              <Suspense fallback={<div className="pz-empty-card">Loading administration…</div>}>
                <AdministrationView
                  forgeAvailable={forgeAvailable}
                  selectedProject={selectedProject}
                  assignableUsers={assignableUsers}
                  onToast={setToastMsg}
                  onAuthorityUpdated={() => void refreshApproverStatus()}
                  onOpenGuide={(id) => openGuide(id)}
                />
              </Suspense>
            )}
          </>
        )}
      </main>

      <IssueContextDrawer
        issueKey={inspectedIssue?.issueKey ?? null}
        operation={
          inspectedIssue
            ? operations.find((op) => op.id === inspectedIssue.operationId) ?? null
            : null
        }
        onClose={() => setInspectedIssue(null)}
        onOpenInJira={openIssueInJira}
        onNavigateToOperation={(opId, sec) => openOperation(opId, sec)}
      />

      <ContextualGuideDrawer
        open={guideOpen}
        topicId={guideTopicId}
        onClose={() => setGuideOpen(false)}
      />

      <PnrGuardrailModal
        request={guardrail}
        busy={Boolean(busyAction)}
        onCancel={() => setGuardrail(null)}
        onConfirm={async (reason) => {
          if (!guardrail || !activeOperation?.cutoverBundle) return;
          if (guardrail.kind === 'ABORT_ROLLBACK') {
            try {
              setBusyAction('abort');
              setErrorMsg(null);
              const updated = await pointzeroApi.triggerAbortRollback({
                planId: activeOperation.cutoverBundle.plan.id,
                currentTimeMin: getEvalTimeArg(),
                reason,
              });
              applyReturnedBundle(updated);
              setGuardrail(null);
              setToastMsg('Rollback activated and recorded in SHA-256 execution ledger.');
            } catch (e) {
              setErrorMsg(e instanceof Error ? e.message : 'Abort failed.');
            } finally {
              setBusyAction(null);
            }
          } else if (guardrail.kind === 'RESET_EXECUTION') {
            try {
              setBusyAction('reset');
              setErrorMsg(null);
              const updated = await pointzeroApi.resetPlanExecution(
                activeOperation.cutoverBundle.plan.id
              );
              applyReturnedBundle(updated);
              setCurrentTimeMin(0);
              setGuardrail(null);
              setToastMsg('Reset all plan tasks to To Do.');
            } catch (e) {
              setErrorMsg(e instanceof Error ? e.message : 'Reset failed.');
            } finally {
              setBusyAction(null);
            }
          } else {
            await executeTransitionTask(guardrail.task.key, 'IN_PROGRESS', reason);
          }
        }}
      />

      <PlanModal
        mode={planModalMode}
        projectKey={selectedProject}
        activePlan={activeOperation?.cutoverBundle?.plan ?? null}
        busy={busyAction === 'save-plan'}
        onCancel={() => setPlanModalMode(null)}
        onSubmit={async (values) => {
          if (!selectedProject) return;
          try {
            setBusyAction('save-plan');
            setErrorMsg(null);
            const saved = await pointzeroApi.createOrUpdatePlan({
              projectKey: selectedProject,
              ...values,
            });
            setPlanModalMode(null);
            await refreshWorkspace(selectedProject);
            setActiveOperationId(saved.id);
            setToastMsg(`Saved "${saved.name}".`);
          } catch (e) {
            setErrorMsg(e instanceof Error ? e.message : 'Failed to save plan.');
          } finally {
            setBusyAction(null);
          }
        }}
      />

      {activeOperation?.cutoverBundle && (
        <>
          <AddTaskModal
            open={addTaskOpen}
            planSlug={activeOperation.cutoverBundle.plan.plan_slug}
            resourceMode={activeOperation.cutoverBundle.resourceMode}
            existingTasks={activeOperation.cutoverBundle.tasks}
            assignableUsers={assignableUsers}
            busy={busyAction === 'create-task'}
            onCancel={() => setAddTaskOpen(false)}
            onSubmit={async (values) => {
              try {
                setBusyAction('create-task');
                setErrorMsg(null);
                const res = await pointzeroApi.createPlanTask({
                  planId: activeOperation.cutoverBundle!.plan.id,
                  currentTimeMin: getEvalTimeArg(),
                  ...values,
                });
                applyReturnedBundle(res);
                setAddTaskOpen(false);
                setToastMsg(`Created Jira issue ${res.createdKey}.`);
              } catch (e) {
                setErrorMsg(e instanceof Error ? e.message : 'Failed to create Jira task.');
              } finally {
                setBusyAction(null);
              }
            }}
          />

          <ImportIssuesModal
            open={importModalOpen}
            projectKey={selectedProject}
            planSlug={activeOperation.cutoverBundle.plan.plan_slug}
            busy={busyAction === 'import-issues'}
            onCancel={() => setImportModalOpen(false)}
            onImport={async (values) => {
              try {
                setBusyAction('import-issues');
                setErrorMsg(null);
                const res = await pointzeroApi.importJiraIssuesToPlan({
                  planId: activeOperation.cutoverBundle!.plan.id,
                  currentTimeMin: getEvalTimeArg(),
                  ...values,
                });
                applyReturnedBundle(res);
                setImportModalOpen(false);
                setToastMsg(`Imported ${res.importedCount} Jira issue(s).`);
              } catch (e) {
                setErrorMsg(e instanceof Error ? e.message : 'Import failed.');
              } finally {
                setBusyAction(null);
              }
            }}
          />
        </>
      )}

      <footer className="pz-global-footer">
        <span>
          <strong>PointZero</strong> · Engineering Operations Assurance for Jira
          {forgeAvailable ? ` · ${selectedProject || 'Installation scope'}` : ''}
        </span>
        <span>
          <strong>Jira</strong> manages the engineering work. <strong>PointZero</strong> assures
          and controls the operation.
        </span>
      </footer>
    </div>
  );
}
