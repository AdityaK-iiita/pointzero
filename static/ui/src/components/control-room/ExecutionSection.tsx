import React, { useState } from 'react';
import { GuideTopicId } from '../../content/userGuides';
import {
  BackendEvidenceReference,
  BackendEvidenceSourceType,
  BackendObservationValue,
  BackendOperationalTask,
  ControlRoomSection,
  JiraUserSummary,
  OperationLifecycle,
  OperationRecord,
  ResourceConflict,
} from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';
import { LiveWarRoomBar } from '../LiveWarRoomBar';
import { PnrTimelineBar } from '../PnrTimelineBar';
import { ResponderLoadStrip } from '../ResponderLoadStrip';
import { InterventionCard } from '../shell/InterventionCard';
import {
  JiraIssueChip,
  JiraStatusLozenge,
  UserAvatarChip,
} from '../shell/JiraPrimitives';
import {
  HealthBadge,
  LifecycleBadge,
} from '../shell/StatusBadge';

/** Exact backend allowedOperationTransitions from src/core/domain/operation-transition.ts */
const ALLOWED_TRANSITIONS: Record<OperationLifecycle, OperationLifecycle[]> = {
  DRAFT: ['PLANNED', 'CANCELLED'],
  PLANNED: ['READY', 'DRAFT', 'CANCELLED'],
  READY: ['IN_PROGRESS', 'PAUSED', 'CANCELLED'],
  IN_PROGRESS: ['PAUSED', 'RECOVERING', 'COMPLETED', 'FAILED', 'CANCELLED'],
  PAUSED: ['READY', 'IN_PROGRESS', 'RECOVERING', 'CANCELLED'],
  RECOVERING: ['IN_PROGRESS', 'PAUSED', 'FAILED', 'CANCELLED'],
  COMPLETED: [],
  FAILED: [],
  CANCELLED: [],
};

interface Props {
  operation: OperationRecord;
  assignableUsers: JiraUserSummary[];
  currentTimeMin: number;
  dryRunClockOverride: boolean;
  autoSyncEnabled: boolean;
  isBackgroundSyncing: boolean;
  lastSyncedAtMs: number | null;
  busyAction: string | null;
  onChangeTimeMin: (t: number) => void;
  onApplyDryRunClock: (t: number) => void;
  onReturnToLiveClock: () => void;
  onStartLive: () => void;
  onStopLive: () => void;
  onToggleAutoSync: (enabled: boolean) => void;
  onTransitionTask: (issueKey: string, target: 'TODO' | 'IN_PROGRESS' | 'DONE') => void;
  onRecordSlip: (issueKey: string, deltaMin: number, replaceAbsolute?: boolean) => void;
  onResolveConflict: (
    conflict: ResourceConflict,
    newAccountId?: string,
    newRoleName?: string
  ) => void;
  onToggleCycleTest?: () => void;
  onCalibrate?: () => void;
  onResetExecution?: () => void;
  onOpenIssue: (issueKey: string) => void;
  onInspectIssueContext: (issueKey: string) => void;
  onTransitionCoreLifecycle?: (
    target: OperationLifecycle,
    expectedStateVersion: number,
    reason: string
  ) => Promise<void>;
  onUpdateCoreTaskStatus?: (
    taskId: string,
    targetLifecycle: BackendOperationalTask['lifecycle'],
    expectedAggregateVersion: number,
    overrideReason?: string
  ) => Promise<void>;
  onRecordCoreObservation?: (payload: {
    sourceType: BackendEvidenceSourceType;
    sourceName: string;
    reference: BackendEvidenceReference;
    subject: string;
    value: BackendObservationValue;
    supersedesObservationId?: string | null;
  }) => Promise<boolean>;
  onNavigateSection: (sec: ControlRoomSection) => void;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

export const ExecutionSection: React.FC<Props> = ({
  operation,
  assignableUsers,
  currentTimeMin,
  dryRunClockOverride,
  autoSyncEnabled,
  isBackgroundSyncing,
  lastSyncedAtMs,
  busyAction,
  onChangeTimeMin,
  onApplyDryRunClock,
  onReturnToLiveClock,
  onStartLive,
  onStopLive,
  onToggleAutoSync,
  onTransitionTask,
  onRecordSlip,
  onResolveConflict,
  onToggleCycleTest,
  onCalibrate,
  onResetExecution,
  onOpenIssue,
  onInspectIssueContext,
  onTransitionCoreLifecycle,
  onUpdateCoreTaskStatus,
  onRecordCoreObservation,
  onNavigateSection,
  onOpenGuide,
}) => {
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [lifecycleReason, setLifecycleReason] = useState('');
  const [transitionError, setTransitionError] = useState<string | null>(null);
  const [showResponderLoad, setShowResponderLoad] = useState(false);
  const [fieldTaskKey, setFieldTaskKey] = useState<string | null>(null);
  const [fieldSubject, setFieldSubject] = useState('');
  const [fieldReason, setFieldReason] = useState('');

  const openInterventions = operation.interventions.filter((i) => !i.resolved);
  const bundle = operation.cutoverBundle;
  const hasCycle = Boolean(bundle?.evaluation.cyclePath?.length);
  const isCoreOp = operation.sourceKind === 'CORE_BACKEND';
  const validTargets = ALLOWED_TRANSITIONS[operation.lifecycle] ?? [];
  const coreClaims = operation.coreBundle?.safetyConfig?.claims ?? [];
  const latestCoreDecisionOutcome = operation.coreBundle?.latestDecision?.outcome ?? null;
  const coreNotStarted = isCoreOp && operation.lifecycle === 'READY';
  const forwardProgressBlocked =
    isCoreOp &&
    operation.lifecycle !== 'RECOVERING' &&
    ((latestCoreDecisionOutcome !== null && latestCoreDecisionOutcome !== 'PERMIT') ||
      operation.authorization.status === 'REVOKED' ||
      operation.authorization.status === 'INVALIDATED_BY_CHANGE');

  const handleCoreTransition = async (target: OperationLifecycle) => {
    if (!onTransitionCoreLifecycle || !lifecycleReason.trim()) return;
    setTransitionError(null);
    try {
      await onTransitionCoreLifecycle(
        target,
        operation.stateVersion,
        lifecycleReason.trim()
      );
      setLifecycleReason('');
    } catch (err) {
      setTransitionError(
        err instanceof Error ? err.message : 'Lifecycle transition failed.'
      );
    }
  };

  return (
    <div className="pz-page-stack">
      {/* 1. Execution Status */}
      <section className="pz-exec-status-bar">
        <div className="pz-exec-status-left">
          <div className="pz-eyebrow pz-title-with-info">
            <span>
              {isCoreOp
                ? `EXECUTION CONTROL · REVISION v${operation.stateVersion}`
                : 'LIVE CUTOVER EXECUTION'}
            </span>
            <InfoGuideTrigger
              topicId="EXECUTION"
              label="Execution"
              onOpenGuide={onOpenGuide}
            />
          </div>
          <div className="pz-exec-badges">
            <LifecycleBadge lifecycle={operation.lifecycle} />
            <HealthBadge health={operation.health.execution} label="Health" />
            {!isCoreOp && <span className="pz-meta-chip">Clock: t={currentTimeMin}m</span>}
          </div>
          <p className="pz-muted" style={{ marginTop: 6 }}>
            {operation.readinessSummary}
          </p>
        </div>
      </section>

      {/* Core Operation Lifecycle Transition Controls (Backend Enforced) */}
      {isCoreOp && onTransitionCoreLifecycle && (
        <section className="pz-panel">
          <div className="pz-panel-head">
            <div>
              <h4>Stage Transitions</h4>
              <p className="pz-muted">
                Enforces Operational Approver permissions, current readiness checks, and optimistic version protection.
              </p>
            </div>
            <LifecycleBadge lifecycle={operation.lifecycle} />
          </div>

          {operation.authorization.status !== 'AUTHORIZED_ACTIVE' && (
            <div className="pz-warning-strip" style={{ marginBottom: 10 }}>
              <strong>Execution Authorization Gate:</strong> Status is{' '}
              <code>{operation.authorization.status.replace(/_/g, ' ')}</code>. Transitioning to{' '}
              <code>IN_PROGRESS</code> requires an active independent Operational Approver authorization and current <code>PERMIT</code> decision.{' '}
              <button
                type="button"
                className="pz-link-btn"
                onClick={() => onNavigateSection('OVERVIEW')}
              >
                Open Overview &amp; Authorize →
              </button>
            </div>
          )}

          {transitionError && (
            <div className="pz-error-banner" role="alert">
              <span>{transitionError}</span>
              <button
                type="button"
                className="pz-close"
                onClick={() => setTransitionError(null)}
              >
                ×
              </button>
            </div>
          )}

          {validTargets.length === 0 ? (
            <div className="pz-empty-card">
              Operation is in terminal lifecycle state <code>{operation.lifecycle}</code>; no further transitions are permitted.
            </div>
          ) : (
            <div className="pz-stack-sm">
              <label className="pz-field">
                <span>Mandatory Transition Reason (recorded to transition history)</span>
                <input
                  type="text"
                  placeholder="Document reason for lifecycle transition…"
                  value={lifecycleReason}
                  disabled={Boolean(busyAction)}
                  onChange={(e) => setLifecycleReason(e.target.value)}
                />
              </label>
              <div className="pz-btn-group">
                {validTargets.map((target) => (
                  <button
                    key={target}
                    type="button"
                    className={`pz-btn pz-btn-sm ${
                      target === 'CANCELLED' || target === 'FAILED'
                        ? 'pz-btn-danger'
                        : target === 'READY' || target === 'COMPLETED'
                          ? 'pz-btn-primary'
                          : ''
                    }`}
                    disabled={Boolean(busyAction) || !lifecycleReason.trim()}
                    onClick={() => void handleCoreTransition(target)}
                  >
                    {busyAction === 'transition-core' ? 'Transitioning…' : `Transition → ${target}`}
                  </button>
                ))}
              </div>
            </div>
          )}
        </section>
      )}

      {/* Live War-Room Bar when Cutover Bundle exists */}
      {bundle && (
        <LiveWarRoomBar
          liveSession={bundle.liveSession}
          autoSyncEnabled={autoSyncEnabled}
          isBackgroundSyncing={isBackgroundSyncing}
          lastSyncedAtMs={lastSyncedAtMs}
          dryRunOverrideActive={Boolean(bundle.liveSession?.active && dryRunClockOverride)}
          busy={Boolean(busyAction)}
          onStartLive={onStartLive}
          onStopLive={onStopLive}
          onToggleAutoSync={onToggleAutoSync}
          onReturnToLiveClock={onReturnToLiveClock}
        />
      )}

      {/* Stage Progression */}
      {operation.stages.length > 0 && (
        <section className="pz-panel">
          <div className="pz-panel-head">
            <div>
              <h4>Stage Progression</h4>
              <p className="pz-muted">
                {isCoreOp
                  ? 'Grouped by topological execution stages and predecessor dependencies.'
                  : 'Grouped by cutover task phase from Jira issue properties.'}
              </p>
            </div>
          </div>

          <div className="pz-stages-grid">
            {operation.stages.map((st) => (
              <div key={st.id} className={`pz-stage-card st-${st.status.toLowerCase()}`}>
                <div className="pz-stage-top">
                  <span className="pz-mono-code">PHASE {st.order}</span>
                  <span
                    className={`pz-pill pz-pill-${
                      st.status === 'COMPLETED'
                        ? 'success'
                        : st.status === 'IN_PROGRESS'
                          ? 'info'
                          : 'neutral'
                    }`}
                  >
                    {st.status}
                  </span>
                </div>
                <h5>{st.name}</h5>
                <div className="pz-td-issue-chips" style={{ marginTop: 4 }}>
                  {st.taskKeys.map((tk) => (
                    <JiraIssueChip
                      key={tk}
                      issueKey={tk}
                      compact
                      onClick={() => onOpenIssue(tk)}
                      onInspectContext={() => onInspectIssueContext(tk)}
                    />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Live Interventions */}
      {openInterventions.length > 0 && (
        <section className="pz-section-block">
          <div className="pz-section-head">
            <h4>Backend-Detected Interventions ({openInterventions.length})</h4>
          </div>
          <div className="pz-stack-md">
            {openInterventions.map((i) => (
              <InterventionCard
                key={i.id}
                intervention={i}
                roleLens="OPS_LEAD"
                onOpenOperation={(_, sec) => onNavigateSection(sec ?? 'ASSESSMENT')}
                compact
              />
            ))}
          </div>
        </section>
      )}

      {/* Task Execution Table */}
      <section className="pz-panel">
        <div className="pz-panel-head">
          <div>
            <h4>
              {isCoreOp
                ? 'Operational Execution Steps'
                : 'Jira Cutover Tasks & Guardrails'}
            </h4>
            <p className="pz-muted">
              {isCoreOp
                ? 'Advance stage steps in order or report unexpected field conditions to automatically re-evaluate safety and authorization.'
                : 'Transitions write directly to Jira and record a tamper-evident execution trail.'}
            </p>
          </div>
          {bundle && (
            <button
              type="button"
              className="pz-btn pz-btn-sm"
              onClick={() => setShowResponderLoad((v) => !v)}
            >
              {showResponderLoad ? 'Hide Responder Swimlanes' : 'Inspect Responder Load Swimlanes'}
            </button>
          )}
        </div>

        {showResponderLoad && bundle && (
          <div style={{ marginBottom: 16 }}>
            <ResponderLoadStrip
              bundle={bundle}
              assignableUsers={assignableUsers}
              selectedKey={selectedKey}
              busyAction={busyAction}
              onSelectTask={setSelectedKey}
              onResolveConflict={onResolveConflict}
            />
          </div>
        )}

        {coreNotStarted && (
          <div className="pz-info-strip" style={{ marginBottom: 12, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <div>
              <strong>Operation Not Yet Started:</strong> Transition lifecycle from <code>READY</code> to{' '}
              <code>IN_PROGRESS</code> before advancing Stage 1, Stage 2, and Stage 3.
            </div>
            {onTransitionCoreLifecycle && operation.authorization.status === 'AUTHORIZED_ACTIVE' && (
              <button
                type="button"
                className="pz-btn pz-btn-sm pz-btn-primary"
                disabled={Boolean(busyAction)}
                onClick={() =>
                  void onTransitionCoreLifecycle(
                    'IN_PROGRESS',
                    operation.stateVersion,
                    'Initiating authorized operational execution window.'
                  )
                }
              >
                Start Live Execution (→ IN_PROGRESS)
              </button>
            )}
          </div>
        )}

        {forwardProgressBlocked && (
          <div className="pz-warning-strip" style={{ marginBottom: 12 }}>
            <strong>Forward Task Progression Paused:</strong> Current decision is{' '}
            <code>{latestCoreDecisionOutcome ?? 'HOLD'}</code> and approval is{' '}
            <code>{operation.authorization.status.replace(/_/g, ' ')}</code>. Resolve the blocker
            in{' '}
            <button
              type="button"
              className="pz-link-btn"
              onClick={() => onNavigateSection('ASSESSMENT')}
            >
              Assessment
            </button>{' '}
            or activate{' '}
            <button
              type="button"
              className="pz-link-btn"
              onClick={() => onNavigateSection('RECOVERY')}
            >
              Recovery
            </button>{' '}
            before advancing stages.
          </div>
        )}

        <table className="pz-eng-table">
          <thead>
            <tr>
              <th>{isCoreOp ? 'Task' : 'Jira Issue'}</th>
              <th>{isCoreOp ? 'Resources' : 'Jira Assignee'}</th>
              <th>Status</th>
              <th>Dependencies &amp; Reversibility</th>
              <th>Timing</th>
              <th>{isCoreOp ? 'Task Controls' : 'Jira Actions'}</th>
            </tr>
          </thead>
          <tbody>
            {operation.tasks.length === 0 ? (
              <tr>
                <td colSpan={6} className="pz-muted">
                  No tasks configured yet.
                </td>
              </tr>
            ) : (
              operation.tasks.map((t) => (
                <tr key={t.key}>
                  <td>
                    {isCoreOp ? (
                      <code>{t.key}</code>
                    ) : (
                      <JiraIssueChip
                        issueKey={t.key}
                        compact
                        onClick={() => onOpenIssue(t.key)}
                        onInspectContext={() => onInspectIssueContext(t.key)}
                      />
                    )}
                    <div style={{ fontWeight: 500, marginTop: 3 }}>{t.summary}</div>
                  </td>
                  <td>
                    <UserAvatarChip name={t.assignee} roleLabel={t.team} />
                  </td>
                  <td>
                    {isCoreOp ? (
                      <span className="pz-pill pz-pill-neutral">{t.status}</span>
                    ) : (
                      <JiraStatusLozenge status={t.jiraStatus ?? 'TODO'} />
                    )}
                  </td>
                  <td>
                    <div className="pz-muted" style={{ fontSize: 12 }}>
                      Deps: {t.predecessors.join(', ') || 'None'}
                    </div>
                    <div className="pz-muted" style={{ fontSize: 11.5 }}>
                      {t.reversibility}
                    </div>
                  </td>
                  <td className="pz-mono-num">
                    {t.plannedMinutes}m plan
                    {t.actualMinutes != null && ` / ${t.actualMinutes}m act`}
                    {t.reportedSlipMinutes ? (
                      <div className="text-danger">+{t.reportedSlipMinutes}m slip</div>
                    ) : null}
                  </td>
                  {isCoreOp ? (
                    <td>
                      <div className="pz-btn-group">
                        {onUpdateCoreTaskStatus && (
                          <>
                            <button
                              type="button"
                              className="pz-btn pz-btn-sm"
                              disabled={
                                Boolean(busyAction) ||
                                coreNotStarted ||
                                forwardProgressBlocked ||
                                t.status === 'IN_PROGRESS' ||
                                t.status === 'COMPLETED'
                              }
                              title={
                                coreNotStarted
                                  ? 'Click Start Live Execution (→ IN_PROGRESS) above before running Stage 1'
                                  : forwardProgressBlocked
                                    ? 'Blocked while operational decision is DEFER/DENY or approval is revoked'
                                    : undefined
                              }
                              onClick={() =>
                                void onUpdateCoreTaskStatus(
                                  t.key,
                                  'IN_PROGRESS',
                                  operation.aggregateVersion
                                )
                              }
                            >
                              Start
                            </button>
                            <button
                              type="button"
                              className="pz-btn pz-btn-sm pz-btn-success"
                              disabled={
                                Boolean(busyAction) ||
                                coreNotStarted ||
                                forwardProgressBlocked ||
                                t.status === 'COMPLETED'
                              }
                              title={
                                coreNotStarted
                                  ? 'Click Start Live Execution (→ IN_PROGRESS) above before completing stages'
                                  : forwardProgressBlocked
                                    ? 'Blocked while operational decision is DEFER/DENY or approval is revoked'
                                    : undefined
                              }
                              onClick={() =>
                                void onUpdateCoreTaskStatus(
                                  t.key,
                                  'COMPLETED',
                                  operation.aggregateVersion
                                )
                              }
                            >
                              Complete
                            </button>
                            <button
                              type="button"
                              className="pz-btn pz-btn-sm"
                              disabled={Boolean(busyAction) || t.status === 'BLOCKED'}
                              onClick={() =>
                                void onUpdateCoreTaskStatus(
                                  t.key,
                                  'BLOCKED',
                                  operation.aggregateVersion,
                                  'Blocked by unexpected operational condition'
                                )
                              }
                            >
                              Block
                            </button>
                          </>
                        )}
                        {onRecordCoreObservation && (
                          <button
                            type="button"
                            className="pz-btn pz-btn-sm pz-btn-danger"
                            disabled={Boolean(busyAction)}
                            onClick={() => {
                              setFieldTaskKey(t.key);
                              const taskClaim = coreClaims.find(
                                (c) =>
                                  c.reference.entityType === 'TASK' &&
                                  c.reference.entityId === t.key
                              );
                              setFieldSubject(
                                taskClaim?.subject ??
                                  coreClaims[0]?.subject ??
                                  'controller_hw_revision_validated'
                              );
                              setFieldReason('');
                            }}
                          >
                            Report Anomaly
                          </button>
                        )}
                      </div>
                    </td>
                  ) : (
                    <td>
                      <div className="pz-btn-group">
                        <button
                          type="button"
                          className="pz-btn pz-btn-sm"
                          disabled={Boolean(busyAction) || t.status === 'IN_PROGRESS'}
                          onClick={() => onTransitionTask(t.key, 'IN_PROGRESS')}
                        >
                          Start
                        </button>
                        <button
                          type="button"
                          className="pz-btn pz-btn-sm pz-btn-success"
                          disabled={Boolean(busyAction) || t.status === 'COMPLETED'}
                          onClick={() => onTransitionTask(t.key, 'DONE')}
                        >
                          Done
                        </button>
                        <button
                          type="button"
                          className="pz-btn pz-btn-sm"
                          disabled={Boolean(busyAction)}
                          onClick={() => onRecordSlip(t.key, 15)}
                        >
                          +15m Slip
                        </button>
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>

        {isCoreOp && fieldTaskKey && onRecordCoreObservation && (
          <div className="pz-panel-sub" style={{ marginTop: 12 }}>
            <div className="pz-panel-head">
              <strong>Report Unexpected Field Condition during {fieldTaskKey}</strong>
              <button
                type="button"
                className="pz-close"
                onClick={() => setFieldTaskKey(null)}
              >
                ×
              </button>
            </div>
            <p className="pz-muted" style={{ margin: '4px 0 8px' }}>
              Recording unvalidated hardware or environment findings marks the requirement as{' '}
              <code>UNKNOWN</code> (unverified), flips the decision to <code>DEFER</code>, and revokes active sign-off automatically.
            </p>
            <div className="pz-form-grid-2">
              {coreClaims.length > 0 ? (
                <select
                  aria-label="Safety Claim Subject"
                  value={fieldSubject}
                  onChange={(e) => setFieldSubject(e.target.value)}
                >
                  {coreClaims.map((c) => (
                    <option key={c.id} value={c.subject}>
                      {c.subject} ({c.reference.entityType}:{c.reference.entityId})
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="text"
                  placeholder="Verification claim (e.g. controller_hw_revision_validated)…"
                  value={fieldSubject}
                  onChange={(e) => setFieldSubject(e.target.value)}
                />
              )}
              <input
                type="text"
                placeholder="Observed condition (e.g. Target controller Rev-C lacks validated compatibility evidence)…"
                value={fieldReason}
                onChange={(e) => setFieldReason(e.target.value)}
              />
            </div>
            <div className="pz-btn-group" style={{ marginTop: 8 }}>
              <button
                type="button"
                className="pz-btn pz-btn-sm"
                onClick={() => {
                  setFieldSubject((s) => s.trim() || 'controller_hw_revision_validated');
                  setFieldReason(
                    'Target controller hardware revision Rev-C is not covered by validated compatibility evidence.'
                  );
                }}
              >
                Use Rev-C HW Mismatch Example
              </button>
              <button
                type="button"
                className="pz-btn pz-btn-sm pz-btn-danger"
                disabled={Boolean(busyAction) || !fieldSubject.trim() || !fieldReason.trim()}
                onClick={async () => {
                  const matchedClaim = coreClaims.find((c) => c.subject === fieldSubject.trim());
                  const ok = await onRecordCoreObservation({
                    sourceType: 'HUMAN',
                    sourceName: 'Executing Field Engineer',
                    reference: matchedClaim?.reference ?? {
                      entityType: 'TASK',
                      entityId: fieldTaskKey,
                    },
                    subject: fieldSubject.trim(),
                    value: { type: 'UNKNOWN', reason: fieldReason.trim() },
                  });
                  if (ok) setFieldTaskKey(null);
                }}
              >
                Report Missing Evidence &amp; Pause Readiness
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Cutover Lab & Recovery Awareness */}
      {bundle && (
        <>
          <section className="pz-panel">
            <div className="pz-panel-head">
              <div>
                <h4>Cutover Rehearsal Clock &amp; Stress Controls</h4>
                <p className="pz-muted">
                  Executes against live Jira links and Forge SQL event ledger.
                </p>
              </div>
            </div>

            <div className="pz-btn-group">
              <input
                type="number"
                min={0}
                max={360}
                value={currentTimeMin}
                onChange={(e) => onChangeTimeMin(Math.max(0, Number(e.target.value) || 0))}
                style={{ width: 68 }}
              />
              <button
                type="button"
                className="pz-btn pz-btn-sm"
                disabled={Boolean(busyAction)}
                onClick={() => onApplyDryRunClock(currentTimeMin)}
              >
                Apply t={currentTimeMin}m
              </button>
              <button
                type="button"
                className="pz-btn pz-btn-sm"
                disabled={Boolean(busyAction)}
                onClick={() => onApplyDryRunClock(currentTimeMin + 15)}
              >
                +15m
              </button>
              {onToggleCycleTest && (
                <button
                  type="button"
                  className={`pz-btn pz-btn-sm ${hasCycle ? 'pz-btn-success' : ''}`}
                  disabled={Boolean(busyAction) || bundle.tasks.length < 2}
                  onClick={onToggleCycleTest}
                >
                  {hasCycle ? 'Remove Cycle Link' : 'Inject Cycle Preflight Test'}
                </button>
              )}
              {onCalibrate && (
                <button
                  type="button"
                  className="pz-btn pz-btn-sm"
                  disabled={Boolean(busyAction)}
                  onClick={onCalibrate}
                >
                  Calibrate from Actuals
                </button>
              )}
              {onResetExecution && (
                <button
                  type="button"
                  className="pz-btn pz-btn-sm"
                  disabled={Boolean(busyAction)}
                  onClick={onResetExecution}
                >
                  Reset Run
                </button>
              )}
            </div>
          </section>

          <section className="pz-panel">
            <div className="pz-panel-head">
              <div>
                <h4>Dual Point-of-No-Return Awareness</h4>
                <p className="pz-muted">{operation.recoveryPosition.viabilitySummary}</p>
              </div>
              <button
                type="button"
                className="pz-btn pz-btn-sm pz-btn-primary"
                onClick={() => onNavigateSection('RECOVERY')}
              >
                Open Recovery Workspace →
              </button>
            </div>
            <PnrTimelineBar
              bundle={bundle}
              currentTimeMin={currentTimeMin}
              isSimulating={false}
            />
          </section>
        </>
      )}
    </div>
  );
};
