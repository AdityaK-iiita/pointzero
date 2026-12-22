import React, { useEffect, useState } from 'react';
import { pointzeroApi } from '../services/pointzeroApi';
import { PointZeroLogo } from './shell/PointZeroLogo';
import {
  AssessmentStatus,
  BackendObservationValue,
  IssuePanelData,
  IssuePanelLinkedOperation,
  IssuePanelPlanSummary,
  ResourceConflict,
  ReversibilityClass,
  TaskPhase,
} from '../types';

interface Props {
  issueKey: string;
  projectKey: string;
}

const PHASES: TaskPhase[] = [
  'PREFLIGHT',
  'CUTOVER',
  'VALIDATE',
  'GO_LIVE',
  'POST_LIVE',
  'ROLLBACK',
];

function plainVerdict(plan: IssuePanelPlanSummary): {
  tone: 'safe' | 'warn' | 'danger';
  badge: string;
  headline: string;
} {
  if (plan.hasCycle) {
    return {
      tone: 'danger',
      badge: 'BLOCKED',
      headline: 'Circular dependency detected — remove the loop before shipping.',
    };
  }
  if (plan.status === 'FEASIBLE' || plan.status === 'COMPLETED_VERIFIED') {
    return {
      tone: 'safe',
      badge: 'SAFE TO SHIP',
      headline: `Fits inside your ${plan.rtoMinutes}m downtime limit with ${plan.rtoMargin ?? 0}m to spare.`,
    };
  }
  if (plan.allConflicts.length > 0) {
    const c = plan.allConflicts[0];
    const who = c.ownerName ?? c.ownerId;
    const overrun =
      plan.rtoMargin !== null && plan.rtoMargin < 0
        ? `${Math.abs(plan.rtoMargin)}m over downtime limit`
        : `adds +${c.taskWaitMinutes}m delay`;
    return {
      tone: 'warn',
      badge: 'HOLD · BOTTLENECK',
      headline: `${overrun} — ${who} is double-booked on ${c.blockingTaskKey} and ${c.delayedTaskKey}.`,
    };
  }
  if (plan.rollback?.structuralPnrCrossed) {
    return {
      tone: 'danger',
      badge: 'ROLLBACK LOCKED',
      headline: `Irreversible step started (${plan.rollback.irreversibleActiveKeys.join(', ')}). Must roll forward.`,
    };
  }
  return {
    tone: 'danger',
    badge: 'HOLD · OVER LIMIT',
    headline: plan.recommendation,
  };
}

function plainReversibility(r: ReversibilityClass): string {
  if (r === 'IRREVERSIBLE') return 'Point of No Return';
  if (r === 'COMPENSATABLE') return 'Manual Undo Needed';
  return 'Safe to Roll Back';
}

function opTone(op: IssuePanelLinkedOperation): 'safe' | 'warn' | 'danger' | 'neutral' {
  if (op.decisionOutcome === 'DENY' || op.safetyStatus === 'VIOLATED') return 'danger';
  if (op.decisionOutcome === 'DEFER' || op.missingEvidenceCount > 0) return 'warn';
  if (op.decisionOutcome === 'PERMIT') return 'safe';
  return 'neutral';
}

function statusPillClass(status: AssessmentStatus | string): string {
  if (status === 'SATISFIED' || status === 'ACTIVE' || status === 'PERMIT') return 'safe';
  if (status === 'VIOLATED' || status === 'DENY' || status === 'REVOKED') return 'danger';
  if (status === 'UNKNOWN' || status === 'DEFER' || status === 'STALE') return 'warn';
  return 'neutral';
}

export const IssuePanelView: React.FC<Props> = ({ issueKey, projectKey }) => {
  const [data, setData] = useState<IssuePanelData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Assurance Operation linking & field-condition reporting state
  const [attachOpId, setAttachOpId] = useState<string>('');
  const [reportOpId, setReportOpId] = useState<string | null>(null);
  const [fieldSubject, setFieldSubject] = useState<string>('controller_hw_revision_validated');
  const [fieldValueKind, setFieldValueKind] = useState<'UNKNOWN' | 'FALSE' | 'TRUE'>('UNKNOWN');
  const [fieldReason, setFieldReason] = useState<string>('');

  // Cutover Schedule attach / bottleneck / delay state
  const [attachPlanId, setAttachPlanId] = useState<string>('');
  const [reassignTarget, setReassignTarget] = useState<string>('');
  const [delayPreview, setDelayPreview] = useState<{
    delayMin: number;
    status: string;
    outageDuration: number | null;
    rtoMargin: number | null;
    pnrDeadline: number | null;
  } | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [draftMinutes, setDraftMinutes] = useState(15);
  const [draftPhase, setDraftPhase] = useState<TaskPhase>('CUTOVER');
  const [draftRev, setDraftRev] = useState<ReversibilityClass>('REVERSIBLE');
  const [draftRto, setDraftRto] = useState(true);

  const loadContext = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await pointzeroApi.getIssuePanelContext({
        issueKey,
        projectKey,
      });
      setData(res);
      if ((res.availableOperations?.length ?? 0) > 0 && !attachOpId) {
        setAttachOpId(res.availableOperations![0].operationId);
      }
      if (res.availablePlans.length > 0 && !attachPlanId) {
        setAttachPlanId(res.availablePlans[0].id);
      }
      if (res.ops) {
        setDraftMinutes(res.ops.plannedMinutes);
        setDraftPhase(res.ops.phase);
        setDraftRev(res.ops.reversibility);
        setDraftRto(res.ops.consumesRto);
      }
      const topConflict =
        res.planSummary?.issueConflicts[0] ?? res.planSummary?.allConflicts[0];
      if (res.planSummary && topConflict) {
        if (res.planSummary.resourceMode === 'JIRA_ASSIGNEE') {
          const alt = res.assignableUsers.find(
            (u) => u.accountId !== topConflict.ownerId
          );
          setReassignTarget(alt?.accountId ?? '');
        } else {
          const altRole = res.planSummary.availableRoles.find(
            (r) => r !== topConflict.ownerName && r !== topConflict.ownerId
          );
          setReassignTarget(altRole ?? 'Backup Responder');
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load operational assurance context.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (issueKey && projectKey) {
      void loadContext();
    }
  }, [issueKey, projectKey]);

  const handleLinkToOperation = async () => {
    if (!attachOpId) return;
    try {
      setBusy('link-op');
      setError(null);
      await pointzeroApi.linkJiraIssueToOperation({
        operationId: attachOpId,
        issueKey,
      });
      setNotice(`Linked ${issueKey} to the Assurance Operation.`);
      await loadContext();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not link issue to operation.');
    } finally {
      setBusy(null);
    }
  };

  const handleOpenReportCondition = (op: IssuePanelLinkedOperation) => {
    setReportOpId(op.operationId);
    const defaultClaim = op.claims[0];
    setFieldSubject(defaultClaim?.subject ?? 'controller_hw_revision_validated');
    setFieldValueKind('UNKNOWN');
    setFieldReason('');
  };

  const handleSubmitFieldCondition = async (op: IssuePanelLinkedOperation) => {
    if (!fieldSubject.trim()) return;
    const matchedClaim = op.claims.find((c) => c.subject === fieldSubject.trim());
    const value: BackendObservationValue =
      fieldValueKind === 'TRUE'
        ? { type: 'BOOLEAN', value: true }
        : fieldValueKind === 'FALSE'
          ? { type: 'BOOLEAN', value: false }
          : {
              type: 'UNKNOWN',
              reason:
                fieldReason.trim() ||
                `Field validation missing on ${issueKey}: unverified compatibility evidence.`,
            };

    try {
      setBusy(`obs-${op.operationId}`);
      setError(null);
      const res = await pointzeroApi.recordOperationObservation({
        operationId: op.operationId,
        sourceType: 'HUMAN',
        sourceName: `Jira Issue ${issueKey}`,
        reference: matchedClaim?.reference ?? {
          entityType: 'OPERATION',
          entityId: op.operationId,
        },
        subject: fieldSubject.trim(),
        value,
      });
      setReportOpId(null);
      setFieldReason('');
      setNotice(
        `Recorded observation from ${issueKey} — Decision is now ${res.decisionRecord.decision.outcome}.`
      );
      await loadContext();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not record field condition.');
    } finally {
      setBusy(null);
    }
  };

  const handleReevaluateOperation = async (opId: string) => {
    try {
      setBusy(`eval-${opId}`);
      setError(null);
      const res = await pointzeroApi.evaluateCoreOperation(opId);
      setNotice(`Re-assessed Operation — Verdict: ${res.decision.outcome}.`);
      await loadContext();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Re-evaluation failed.');
    } finally {
      setBusy(null);
    }
  };

  const handlePostCoreBrief = async (opId: string) => {
    try {
      setBusy(`core-brief-${opId}`);
      setError(null);
      await pointzeroApi.postCoreEvidenceCommentToJira({
        operationId: opId,
        issueKey,
      });
      setNotice(`Posted signed Assurance Brief + SHA-256 chain head to ${issueKey} comments.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not post Jira comment.');
    } finally {
      setBusy(null);
    }
  };

  const handleSimulateDelay = async (delayMin: number) => {
    if (!data?.planSummary) return;
    try {
      setBusy('sim');
      setError(null);
      const preview = await pointzeroApi.loadPlanEvaluation({
        planId: data.planSummary.planId,
        simulatedSlip: { issueKey, delayMinutes: delayMin },
      });
      setDelayPreview({
        delayMin,
        status: preview.evaluation.status,
        outageDuration: preview.evaluation.rcps?.outageDuration ?? null,
        rtoMargin: preview.evaluation.rcps?.rtoMargin ?? null,
        pnrDeadline: preview.evaluation.rollback?.effectivePnrDeadline ?? null,
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Delay simulation failed.');
    } finally {
      setBusy(null);
    }
  };

  const handlePostBrief = async () => {
    if (!data?.planSummary) return;
    try {
      setBusy('brief');
      setError(null);
      await pointzeroApi.postEvidenceCommentToJira({
        planId: data.planSummary.planId,
        issueKey,
      });
      setNotice(`Posted signed Go/No-Go brief to ${issueKey} comments.`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not post Jira comment.');
    } finally {
      setBusy(null);
    }
  };

  const handleSaveTiming = async () => {
    if (!data?.planSummary) return;
    try {
      setBusy('save-meta');
      setError(null);
      setDelayPreview(null);
      await pointzeroApi.updateTaskScheduleMeta({
        planId: data.planSummary.planId,
        issueKey,
        phase: draftPhase,
        plannedMinutes: Math.max(1, draftMinutes),
        reversibility: draftRev,
        consumesRto: draftRto,
      });
      setEditOpen(false);
      setNotice(`Updated ${issueKey} timing and recalculated cutover window.`);
      await loadContext();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save task timing.');
    } finally {
      setBusy(null);
    }
  };

  const handleAttachToPlan = async () => {
    if (!attachPlanId) return;
    try {
      setBusy('attach');
      setError(null);
      await pointzeroApi.importJiraIssuesToPlan({
        planId: attachPlanId,
        issueKeys: [issueKey],
        defaultPhase: 'CUTOVER',
        defaultPlannedMinutes: 20,
        defaultReversibility: 'REVERSIBLE',
        defaultConsumesRto: true,
      });
      setNotice(`Added ${issueKey} to the cutover schedule.`);
      await loadContext();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not attach issue to schedule.');
    } finally {
      setBusy(null);
    }
  };

  const handleFixBottleneck = async (conflict: ResourceConflict) => {
    if (!data?.planSummary) return;
    try {
      setBusy('fix');
      setError(null);
      setDelayPreview(null);
      const isAssigneeMode = data.planSummary.resourceMode === 'JIRA_ASSIGNEE';
      await pointzeroApi.reassignTaskOwner({
        planId: data.planSummary.planId,
        issueKey: conflict.delayedTaskKey,
        newAccountId: isAssigneeMode ? reassignTarget : undefined,
        newRoleName: !isAssigneeMode ? (reassignTarget || 'Backup Responder') : undefined,
      });
      setNotice(`Reassigned ${conflict.delayedTaskKey} and recalculated cutover guardrails.`);
      await loadContext();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not reassign conflicting task.');
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="pz-ip-root">
        <div className="pz-ip-muted">Loading PointZero operational assurance for {issueKey}…</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="pz-ip-root">
        <div className="pz-ip-error">{error ?? 'Unable to load PointZero context.'}</div>
      </div>
    );
  }

  const linkedOps = data.linkedOperations ?? [];
  const availableOps = data.availableOperations ?? [];
  const plan = data.planSummary;

  const renderAssuranceOperation = (op: IssuePanelLinkedOperation) => {
    const tone = opTone(op);
    const isReporting = reportOpId === op.operationId;
    return (
      <div key={op.operationId} className="pz-ip-op-block">
        <div className={`pz-ip-verdict ${tone}`}>
          <div className="pz-ip-verdict-top">
            <span className={`pz-ip-badge ${tone}`}>
              {op.decisionOutcome ?? 'UNASSESSED'}
            </span>
            <span className="pz-ip-plan-tag">
              {op.name} · {op.lifecycle} · v{op.stateVersion}
            </span>
            <button
              className="pz-link-btn"
              style={{ marginLeft: 'auto', fontSize: 11.5 }}
              disabled={Boolean(busy)}
              onClick={() => void loadContext()}
            >
              Refresh
            </button>
          </div>
          <div className="pz-ip-headline">
            {op.decisionExplanation ??
              'Deterministic safety, feasibility, and recoverability assessment pending.'}
          </div>
          <div className="pz-ip-subdetail" style={{ marginTop: 4 }}>
            Jira Status: <strong>{data.statusName}</strong> · Assignee:{' '}
            <strong>{data.assigneeName}</strong> · Completing this Jira issue does not
            automatically authorize execution or satisfy operational safety.
          </div>
        </div>

        {/* 4 Independent Operational Assurance Signals */}
        <div className="pz-ip-pillars">
          <div className="pz-ip-metric">
            <span className="pz-ip-metric-label">Feasibility</span>
            <strong className={`pz-ip-status-txt ${statusPillClass(op.feasibilityStatus)}`}>
              {op.feasibilityStatus}
            </strong>
          </div>
          <div className="pz-ip-metric">
            <span className="pz-ip-metric-label">Safety</span>
            <strong className={`pz-ip-status-txt ${statusPillClass(op.safetyStatus)}`}>
              {op.safetyStatus}
            </strong>
          </div>
          <div className="pz-ip-metric">
            <span className="pz-ip-metric-label">Recoverability</span>
            <strong className={`pz-ip-status-txt ${statusPillClass(op.recoverabilityStatus)}`}>
              {op.recoverabilityStatus}
            </strong>
          </div>
          <div className="pz-ip-metric">
            <span className="pz-ip-metric-label">Sign-Off</span>
            <strong className={`pz-ip-status-txt ${statusPillClass(op.authorizationStatus)}`}>
              {op.authorizationStatus}
            </strong>
          </div>
        </div>

        {op.missingEvidenceCount > 0 && (
          <div className="pz-ip-sim-box" style={{ background: '#fff7e6', borderColor: '#f5cd47', color: '#7f5f01' }}>
            <div>
              <strong>Unverified Evidence ({op.missingEvidenceCount}):</strong> Lack of validation
              evidence does not prove incompatibility—verify or adjust recovery before proceeding.
            </div>
          </div>
        )}

        <div className="pz-ip-ticket-row">
          <div className="pz-ip-chips">
            <span className="pz-meta-chip">
              <strong>{op.completedTaskCount}/{op.taskCount}</strong> stages complete
            </span>
            <span className="pz-meta-chip">
              <strong>{op.recoveryPathCount}</strong> recovery path{op.recoveryPathCount === 1 ? '' : 's'}
            </span>
            {op.ledgerValid !== null && (
              <span className="pz-meta-chip">
                Ledger: <strong>{op.ledgerValid ? 'VERIFIED' : 'ALERT'}</strong> ({op.ledgerEventCount})
              </span>
            )}
          </div>
        </div>

        {isReporting && (
          <div className="pz-ip-edit-box">
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
              Report Field Condition from {issueKey}
            </div>
            <div className="pz-ip-edit-grid">
              <label>
                Safety Claim
                {op.claims.length > 0 ? (
                  <select
                    value={fieldSubject}
                    onChange={(e) => setFieldSubject(e.target.value)}
                  >
                    {op.claims.map((c) => (
                      <option key={c.id} value={c.subject}>
                        {c.subject}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={fieldSubject}
                    onChange={(e) => setFieldSubject(e.target.value)}
                  />
                )}
              </label>
              <label>
                Finding
                <select
                  value={fieldValueKind}
                  onChange={(e) => setFieldValueKind(e.target.value as 'UNKNOWN' | 'FALSE' | 'TRUE')}
                >
                  <option value="UNKNOWN">Missing Evidence (Unknown → Defer)</option>
                  <option value="FALSE">Safety Breach (Fail → Deny)</option>
                  <option value="TRUE">Verified Safe (Pass)</option>
                </select>
              </label>
              <label>
                Observed Detail
                <input
                  type="text"
                  placeholder="e.g. Controller Rev-C not in validated matrix"
                  value={fieldReason}
                  onChange={(e) => setFieldReason(e.target.value)}
                />
              </label>
            </div>
            <div className="pz-ip-edit-foot" style={{ gap: 6, flexWrap: 'wrap' }}>
              <button
                type="button"
                className="pz-btn pz-btn-sm"
                onClick={() => {
                  setFieldValueKind('UNKNOWN');
                  setFieldReason(
                    'Target controller hardware revision Rev-C is not covered by validated compatibility evidence.'
                  );
                }}
              >
                Load Rev-C Mismatch Example
              </button>
              <div style={{ display: 'flex', gap: 6, marginLeft: 'auto' }}>
                <button
                  type="button"
                  className="pz-btn pz-btn-sm"
                  onClick={() => setReportOpId(null)}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="pz-btn pz-btn-sm pz-btn-danger"
                  disabled={Boolean(busy) || !fieldSubject.trim()}
                  onClick={() => void handleSubmitFieldCondition(op)}
                >
                  {busy === `obs-${op.operationId}` ? 'Recording…' : 'Record & Re-Evaluate'}
                </button>
              </div>
            </div>
          </div>
        )}

        <div className="pz-ip-actions">
          <button
            type="button"
            className="pz-btn pz-btn-sm"
            disabled={Boolean(busy)}
            onClick={() =>
              isReporting ? setReportOpId(null) : handleOpenReportCondition(op)
            }
          >
            {isReporting ? 'Close Field Form' : 'Report Field Condition'}
          </button>
          <button
            type="button"
            className="pz-btn pz-btn-sm"
            disabled={Boolean(busy)}
            onClick={() => void handleReevaluateOperation(op.operationId)}
          >
            {busy === `eval-${op.operationId}` ? 'Checking…' : 'Re-Assess'}
          </button>
          <button
            type="button"
            className="pz-btn pz-btn-sm pz-btn-primary"
            disabled={Boolean(busy)}
            onClick={() => void handlePostCoreBrief(op.operationId)}
          >
            {busy === `core-brief-${op.operationId}`
              ? 'Posting…'
              : 'Post Signed Assurance Brief'}
          </button>
        </div>
      </div>
    );
  };

  const renderCutoverSection = (cutoverPlan: IssuePanelPlanSummary) => {
    const verdict = plainVerdict(cutoverPlan);
    const topConflict = cutoverPlan.issueConflicts[0] ?? cutoverPlan.allConflicts[0] ?? null;
    const rollbackLabel = !cutoverPlan.rollback
      ? 'Unavailable'
      : cutoverPlan.rollback.structuralPnrCrossed
        ? 'Locked (No Rollback)'
        : cutoverPlan.rollback.effectivePnrDeadline !== null
          ? `Minute ${cutoverPlan.rollback.effectivePnrDeadline}`
          : 'Open';

    return (
      <div className="pz-ip-op-block">
        <div className={`pz-ip-verdict ${verdict.tone}`}>
          <div className="pz-ip-verdict-top">
            <span className={`pz-ip-badge ${verdict.tone}`}>{verdict.badge}</span>
            <span className="pz-ip-plan-tag">
              {cutoverPlan.planName}{' '}
              {cutoverPlan.isLive ? `· LIVE T+${cutoverPlan.evaluatedTimeMin}m` : ''}
            </span>
            <button
              className="pz-link-btn"
              style={{ marginLeft: 'auto', fontSize: 11.5 }}
              disabled={Boolean(busy)}
              onClick={() => void loadContext()}
            >
              Refresh
            </button>
          </div>
          <div className="pz-ip-headline">{verdict.headline}</div>
          <div className="pz-ip-subdetail" style={{ marginTop: 4 }}>
            Jira Status: <strong>{data.statusName}</strong> · Assignee:{' '}
            <strong>{data.assigneeName}</strong> · Completing this Jira issue does not
            automatically satisfy operational safety or authorize the next stage.
          </div>
        </div>

        {(data.ops?.reversibility === 'IRREVERSIBLE' ||
          cutoverPlan.rollback?.structuralPnrCrossed) && (
          <div
            className="pz-ip-sim-box"
            style={{ background: '#fef2f2', borderColor: '#fecaca', color: '#b91c1c' }}
          >
            <div>
              <strong>Operational Restriction:</strong>{' '}
              {cutoverPlan.rollback?.structuralPnrCrossed
                ? `Structural PNR already crossed (${cutoverPlan.rollback.irreversibleActiveKeys.join(', ')}). Rollback is locked.`
                : `${issueKey} is marked IRREVERSIBLE — starting it crosses the Structural Point of No Return.`}
            </div>
          </div>
        )}

        <div className="pz-ip-metrics">
          <div className="pz-ip-metric">
            <span className="pz-ip-metric-label">Total Window</span>
            <strong>
              {cutoverPlan.makespanEnd ?? '—'}m{' '}
              <span className="pz-ip-cap">/ {cutoverPlan.windowMinutes}m</span>
            </strong>
          </div>
          <div
            className={`pz-ip-metric ${
              cutoverPlan.rtoMargin !== null && cutoverPlan.rtoMargin < 0 ? 'metric-bad' : ''
            }`}
          >
            <span className="pz-ip-metric-label">Service Downtime</span>
            <strong>
              {cutoverPlan.outageDuration ?? '—'}m{' '}
              <span className="pz-ip-cap">/ {cutoverPlan.rtoMinutes}m</span>
            </strong>
          </div>
          <div className="pz-ip-metric">
            <span className="pz-ip-metric-label">Last Safe Rollback</span>
            <strong>{rollbackLabel}</strong>
          </div>
        </div>

        {topConflict && (
          <div className="pz-ip-fix-card">
            <div className="pz-ip-fix-text">
              <strong>Fix Bottleneck:</strong> Move <code>{topConflict.delayedTaskKey}</code> off{' '}
              <strong>{topConflict.ownerName ?? topConflict.ownerId}</strong> (double-booked with{' '}
              <code>{topConflict.blockingTaskKey}</code>) to save{' '}
              <strong>{topConflict.taskWaitMinutes}m</strong>.
            </div>
            <div className="pz-ip-fix-controls">
              {cutoverPlan.resourceMode === 'JIRA_ASSIGNEE' ? (
                <select
                  value={reassignTarget}
                  onChange={(e) => setReassignTarget(e.target.value)}
                >
                  {data.assignableUsers
                    .filter((u) => u.accountId !== topConflict.ownerId)
                    .map((u) => (
                      <option key={u.accountId} value={u.accountId}>
                        {u.displayName}
                      </option>
                    ))}
                </select>
              ) : (
                <select
                  value={reassignTarget}
                  onChange={(e) => setReassignTarget(e.target.value)}
                >
                  {cutoverPlan.availableRoles
                    .filter((r) => r !== topConflict.ownerName && r !== topConflict.ownerId)
                    .map((r) => (
                      <option key={r} value={r}>
                        {r}
                      </option>
                    ))}
                  <option value="Backup Responder">Backup Responder</option>
                </select>
              )}
              <button
                className="pz-btn pz-btn-primary pz-btn-sm"
                disabled={Boolean(busy)}
                onClick={() => void handleFixBottleneck(topConflict)}
              >
                {busy === 'fix' ? 'Fixing…' : 'Reassign & Recalculate'}
              </button>
            </div>
          </div>
        )}

        {data.ops && (
          <div className="pz-ip-ticket-row">
            <div className="pz-ip-chips">
              <span className="pz-meta-chip">
                <strong>{data.ops.plannedMinutes}m</strong> planned
              </span>
              {cutoverPlan.interval && (
                <span className="pz-meta-chip">
                  Scheduled{' '}
                  <strong>
                    t={cutoverPlan.interval.start}–{cutoverPlan.interval.end}m
                  </strong>
                </span>
              )}
              <span className="pz-meta-chip">
                {data.ops.consumesRto ? 'System Offline' : 'Zero Downtime'}
              </span>
              <span
                className={`pz-meta-chip ${
                  data.ops.reversibility === 'IRREVERSIBLE' ? 'chip-danger' : ''
                }`}
              >
                {plainReversibility(data.ops.reversibility)}
              </span>
            </div>
            <button
              className="pz-link-btn"
              style={{ fontSize: 12 }}
              onClick={() => setEditOpen((v) => !v)}
            >
              {editOpen ? 'Close' : 'Edit timing'}
            </button>
          </div>
        )}

        {editOpen && (
          <div className="pz-ip-edit-box">
            <div className="pz-ip-edit-grid">
              <label>
                Minutes
                <input
                  type="number"
                  min={1}
                  max={1440}
                  value={draftMinutes}
                  onChange={(e) => setDraftMinutes(Math.max(1, Number(e.target.value) || 1))}
                />
              </label>
              <label>
                Phase
                <select
                  value={draftPhase}
                  onChange={(e) => setDraftPhase(e.target.value as TaskPhase)}
                >
                  {PHASES.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Rollback Safety
                <select
                  value={draftRev}
                  onChange={(e) => setDraftRev(e.target.value as ReversibilityClass)}
                >
                  <option value="REVERSIBLE">Safe to Roll Back</option>
                  <option value="COMPENSATABLE">Manual Undo Needed</option>
                  <option value="IRREVERSIBLE">Point of No Return</option>
                </select>
              </label>
            </div>
            <div className="pz-ip-edit-foot">
              <label className="pz-checkbox-inline">
                <input
                  type="checkbox"
                  checked={draftRto}
                  onChange={(e) => setDraftRto(e.target.checked)}
                />
                Service offline during this step
              </label>
              <button
                className="pz-btn pz-btn-primary pz-btn-sm"
                disabled={Boolean(busy)}
                onClick={handleSaveTiming}
              >
                {busy === 'save-meta' ? 'Saving…' : 'Save'}
              </button>
            </div>
          </div>
        )}

        {delayPreview && (
          <div className="pz-ip-sim-box">
            <div>
              <strong>If {issueKey} slips +{delayPreview.delayMin}m:</strong> Downtime becomes{' '}
              <strong>
                {delayPreview.outageDuration ?? '—'}m / {cutoverPlan.rtoMinutes}m
              </strong>{' '}
              (
              {delayPreview.rtoMargin !== null && delayPreview.rtoMargin < 0
                ? `${Math.abs(delayPreview.rtoMargin)}m over limit`
                : `${delayPreview.rtoMargin ?? 0}m spare`}
              )
              {delayPreview.pnrDeadline !== null && (
                <>
                  {' '}
                  · Last safe rollback moves to <strong>minute {delayPreview.pnrDeadline}</strong>
                </>
              )}
              .
            </div>
            <button className="pz-close" onClick={() => setDelayPreview(null)}>
              ×
            </button>
          </div>
        )}

        <div className="pz-ip-actions">
          <button
            className="pz-btn pz-btn-sm"
            disabled={Boolean(busy)}
            onClick={() => void handleSimulateDelay(30)}
          >
            {busy === 'sim' ? 'Testing…' : 'What if this slips +30m?'}
          </button>
          <button
            className="pz-btn pz-btn-sm pz-btn-primary"
            disabled={Boolean(busy)}
            onClick={handlePostBrief}
          >
            {busy === 'brief' ? 'Posting…' : 'Post Signed Go/No-Go Brief'}
          </button>
        </div>
      </div>
    );
  };

  const hasAnyLinkedWork = linkedOps.length > 0 || Boolean(data.ops && plan);

  return (
    <div className="pz-ip-root">
      <div className="pz-ip-brand-head">
        <PointZeroLogo variant="light" size="xs" />
        <span className="pz-ip-brand-sub">Engineering Operations Assurance</span>
      </div>

      {error && <div className="pz-ip-error">{error}</div>}
      {notice && (
        <div className="pz-ip-notice">
          <span>{notice}</span>
          <button className="pz-close" onClick={() => setNotice(null)}>
            ×
          </button>
        </div>
      )}

      {linkedOps.map(renderAssuranceOperation)}

      {data.ops && plan && renderCutoverSection(plan)}

      {!hasAnyLinkedWork && (
        <div className="pz-ip-verdict info">
          <div className="pz-ip-headline">Not linked to an Operation yet</div>
          <div className="pz-ip-subdetail">
            Link {issueKey} to an Assurance Operation or Cutover Schedule to enforce safety checks,
            track missing evidence, and maintain a tamper-evident audit trail.
          </div>
        </div>
      )}

      {availableOps.length > 0 && linkedOps.length === 0 && (
        <div className="pz-ip-attach-row">
          <select
            value={attachOpId}
            onChange={(e) => setAttachOpId(e.target.value)}
            aria-label="Target Assurance Operation"
            style={{ flex: 1, minWidth: 200 }}
          >
            {availableOps.map((op) => (
              <option key={op.operationId} value={op.operationId}>
                {op.name} ({op.lifecycle})
              </option>
            ))}
          </select>
          <button
            className="pz-btn pz-btn-sm pz-btn-primary"
            disabled={Boolean(busy) || !attachOpId}
            onClick={() => void handleLinkToOperation()}
          >
            {busy === 'link-op' ? 'Linking…' : 'Link to Assurance Operation'}
          </button>
        </div>
      )}

      {(!data.ops || !plan) && data.availablePlans.length > 0 && (
        <div className="pz-ip-attach-row">
          <select
            value={attachPlanId}
            onChange={(e) => setAttachPlanId(e.target.value)}
            aria-label="Target Cutover Schedule"
            style={{ flex: 1, minWidth: 200 }}
          >
            {data.availablePlans.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.rtoMinutes}m downtime cap)
              </option>
            ))}
          </select>
          <button
            className="pz-btn pz-btn-sm"
            disabled={Boolean(busy) || !attachPlanId}
            onClick={() => void handleAttachToPlan()}
          >
            {busy === 'attach' ? 'Adding…' : 'Add to Cutover Schedule'}
          </button>
        </div>
      )}

      {!hasAnyLinkedWork && availableOps.length === 0 && data.availablePlans.length === 0 && (
        <div className="pz-ip-muted">
          No operations or cutover schedules created yet for {projectKey}. Open PointZero from the top Jira navigation to create one or try the Firmware v4.2 demo.
        </div>
      )}
    </div>
  );
};
