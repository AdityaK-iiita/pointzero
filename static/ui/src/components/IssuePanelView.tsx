import React, { useEffect, useState } from 'react';
import { invoke } from '../bridge';
import {
  JiraUserSummary,
  LoadedPlanBundle,
  ResourceConflict,
  ReversibilityClass,
  TaskPhase,
} from '../types';

interface Props {
  issueKey: string;
  projectKey: string;
}

interface IssuePanelPlanSummary {
  planId: string;
  planSlug: string;
  planName: string;
  status: string;
  recommendation: string;
  windowMinutes: number;
  rtoMinutes: number;
  makespanEnd: number | null;
  outageDuration: number | null;
  windowMargin: number | null;
  rtoMargin: number | null;
  evaluatedTimeMin: number;
  isLive: boolean;
  hasCycle: boolean;
  resourceMode: 'JIRA_ASSIGNEE' | 'ROLE_FALLBACK' | 'ROLE_PROPERTY';
  interval: { start: number; end: number } | null;
  issueConflicts: ResourceConflict[];
  allConflicts: ResourceConflict[];
  rollback: {
    structuralPnrCrossed: boolean;
    irreversibleActiveKeys: string[];
    effectivePnrDeadline: number | null;
    rollbackDuration: number;
    activeRollbackKeys: string[];
  } | null;
  availableRoles: string[];
  taskCount: number;
}

type EstimateSource =
  | 'REMAINING_ESTIMATE'
  | 'ORIGINAL_ESTIMATE'
  | 'STORY_POINTS'
  | 'DEFAULT_FALLBACK';

interface DeadlineTargetSummary {
  targetType: 'SPRINT' | 'FIX_VERSION' | 'DUE_DATE';
  targetName: string;
  targetDateIso: string;
  availableWorkMinutes: number;
  issueFinishMinutes: number;
  chainFinishMinutes: number;
  marginMinutes: number;
  status: 'ON_TRACK' | 'AT_RISK' | 'OVERDUE';
  simulatedFinishMinutes: number | null;
  simulatedMarginMinutes: number | null;
  slipCausesMiss: boolean;
}

interface IssuePanelData {
  issueKey: string;
  projectKey: string;
  summary: string;
  statusName: string;
  assigneeName: string;
  ops: {
    planSlug: string;
    phase: TaskPhase;
    plannedMinutes: number;
    reversibility: ReversibilityClass;
    consumesRto: boolean;
    rollbackKeys: string[];
    resourceRole?: string;
  } | null;
  planSummary: IssuePanelPlanSummary | null;
  assignableUsers: JiraUserSummary[];
  availablePlans: Array<{
    id: string;
    planSlug: string;
    name: string;
    windowMinutes: number;
    rtoMinutes: number;
  }>;
}

const PHASES: TaskPhase[] = [
  'PREFLIGHT',
  'CUTOVER',
  'VALIDATE',
  'GO_LIVE',
  'POST_LIVE',
  'ROLLBACK',
];

function formatDuration(minutes: number): string {
  if (minutes <= 0) return '0m';
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return `${mins}m`;
  if (mins === 0) return `${hours}h`;
  return `${hours}h ${mins}m`;
}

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

export const IssuePanelView: React.FC<Props> = ({ issueKey, projectKey }) => {
  const [data, setData] = useState<IssuePanelData | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Unlinked ticket attach / Cutover promotion state
  const [attachPlanId, setAttachPlanId] = useState<string>('');
  const [attachMinutes, setAttachMinutes] = useState<number>(20);

  // Quick 1-click bottleneck reassignment state (Cutover Mode)
  const [reassignTarget, setReassignTarget] = useState<string>('');

  // Quick "+30m delay check" preview state (Cutover Mode)
  const [delayPreview, setDelayPreview] = useState<{
    delayMin: number;
    status: string;
    outageDuration: number | null;
    rtoMargin: number | null;
    pnrDeadline: number | null;
  } | null>(null);

  // Collapsible inline timing editor (Cutover Mode)
  const [editOpen, setEditOpen] = useState(false);
  const [draftMinutes, setDraftMinutes] = useState(15);
  const [draftPhase, setDraftPhase] = useState<TaskPhase>('CUTOVER');
  const [draftRev, setDraftRev] = useState<ReversibilityClass>('REVERSIBLE');
  const [draftRto, setDraftRto] = useState(true);

  const loadContext = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await invoke<IssuePanelData>('getIssuePanelContext', {
        issueKey,
        projectKey,
      });
      setData(res);
      if (res.availablePlans.length > 0 && !attachPlanId) {
        setAttachPlanId(res.availablePlans[0].id);
      }
      if (res.ops) {
        setDraftMinutes(res.ops.plannedMinutes);
        setDraftPhase(res.ops.phase);
        setDraftRev(res.ops.reversibility);
        setDraftRto(res.ops.consumesRto);
      }
      // Preselect a non-conflicting replacement responder for Cutover Mode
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
      setError(e instanceof Error ? e.message : 'Could not load dependency analysis.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (issueKey && projectKey) {
      void loadContext();
    }
  }, [issueKey, projectKey]);

  const handleSimulateDelay = async (delayMin: number) => {
    if (!data?.planSummary) return;
    try {
      setBusy('sim');
      setError(null);
      const preview = await invoke<LoadedPlanBundle>('loadPlanEvaluation', {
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
      await invoke('postEvidenceCommentToJira', {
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
      await invoke('updateTaskScheduleMeta', {
        planId: data.planSummary.planId,
        issueKey,
        phase: draftPhase,
        plannedMinutes: Math.max(1, draftMinutes),
        reversibility: draftRev,
        consumesRto: draftRto,
      });
      setEditOpen(false);
      setNotice(`Updated ${issueKey} timing and recalculated release window.`);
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
      await invoke('importJiraIssuesToPlan', {
        planId: attachPlanId,
        issueKeys: [issueKey],
        defaultPhase: 'CUTOVER',
        defaultPlannedMinutes: Math.max(1, attachMinutes || 20),
        defaultReversibility: 'REVERSIBLE',
        defaultConsumesRto: true,
      });
      setNotice(`Enrolled ${issueKey} into the cutover runbook.`);
      await loadContext();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not attach issue to cutover plan.');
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
      await invoke('reassignTaskOwner', {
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
        <div className="pz-ip-muted">Analyzing dependency chain for {issueKey}...</div>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="pz-ip-root">
        <div className="pz-ip-error">{error ?? 'Unable to load PointZero.'}</div>
      </div>
    );
  }

  const plan = data.planSummary;

  if (!data.ops || !plan) {
    return (
      <div className="pz-ip-root">
        {error && <div className="pz-ip-error">{error}</div>}
        {notice && (
          <div className="pz-ip-notice">
            <span>{notice}</span>
            <button className="pz-close" onClick={() => setNotice(null)}>×</button>
          </div>
        )}
        <div className="pz-ip-verdict info">
          <div className="pz-ip-headline">Not in an active Cutover Plan</div>
          <div className="pz-ip-subdetail">
            Enroll {issueKey} in a cutover runbook to track critical path, responder load, and abort deadlines.
          </div>
        </div>
        {data.availablePlans.length > 0 ? (
          <div className="pz-ip-actions">
            <select
              value={attachPlanId}
              onChange={(e) => setAttachPlanId(e.target.value)}
              aria-label="Target Cutover Plan"
            >
              {data.availablePlans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.rtoMinutes}m downtime cap)
                </option>
              ))}
            </select>
            <button
              className="pz-btn pz-btn-sm pz-btn-primary"
              disabled={Boolean(busy) || !attachPlanId}
              onClick={handleAttachToPlan}
            >
              {busy === 'attach' ? 'Adding...' : 'Add to Cutover Plan'}
            </button>
          </div>
        ) : (
          <div className="pz-ip-muted">No cutover plans created yet for {projectKey}.</div>
        )}
      </div>
    );
  }

  // =========================================================================
  // MODE 2 (OPT-IN): High-Stakes Cutover Mode — RTO / PNR / Signed Brief
  // =========================================================================
  const verdict = plainVerdict(plan);
  const topConflict = plan.issueConflicts[0] ?? plan.allConflicts[0] ?? null;
  const rollbackLabel = !plan.rollback
    ? 'Unavailable'
    : plan.rollback.structuralPnrCrossed
      ? 'Locked (No Rollback)'
      : plan.rollback.effectivePnrDeadline !== null
        ? `Minute ${plan.rollback.effectivePnrDeadline}`
        : 'Open';

  return (
    <div className="pz-ip-root">
      {error && <div className="pz-ip-error">{error}</div>}
      {notice && (
        <div className="pz-ip-notice">
          <span>{notice}</span>
          <button className="pz-close" onClick={() => setNotice(null)}>×</button>
        </div>
      )}

      {/* 1. Plain-English Ship / Hold Verdict */}
      <div className={`pz-ip-verdict ${verdict.tone}`}>
        <div className="pz-ip-verdict-top">
          <span className={`pz-ip-badge ${verdict.tone}`}>{verdict.badge}</span>
          <span className="pz-ip-plan-tag">
            {plan.planName} {plan.isLive ? `· LIVE T+${plan.evaluatedTimeMin}m` : ''}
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
      </div>

      {/* 2. Three Plain Numbers */}
      <div className="pz-ip-metrics">
        <div className="pz-ip-metric">
          <span className="pz-ip-metric-label">Total Window</span>
          <strong>
            {plan.makespanEnd ?? '—'}m <span className="pz-ip-cap">/ {plan.windowMinutes}m</span>
          </strong>
        </div>
        <div
          className={`pz-ip-metric ${
            plan.rtoMargin !== null && plan.rtoMargin < 0 ? 'metric-bad' : ''
          }`}
        >
          <span className="pz-ip-metric-label">Service Downtime</span>
          <strong>
            {plan.outageDuration ?? '—'}m <span className="pz-ip-cap">/ {plan.rtoMinutes}m</span>
          </strong>
        </div>
        <div className="pz-ip-metric">
          <span className="pz-ip-metric-label">Last Safe Rollback</span>
          <strong>{rollbackLabel}</strong>
        </div>
      </div>

      {/* 3. Inline 1-Click Bottleneck Fix (Only shown when someone is double-booked) */}
      {topConflict && (
        <div className="pz-ip-fix-card">
          <div className="pz-ip-fix-text">
            <strong>Fix Bottleneck:</strong> Move <code>{topConflict.delayedTaskKey}</code> off{' '}
            <strong>{topConflict.ownerName ?? topConflict.ownerId}</strong> to save{' '}
            <strong>{topConflict.taskWaitMinutes}m</strong>.
          </div>
          <div className="pz-ip-fix-controls">
            {plan.resourceMode === 'JIRA_ASSIGNEE' ? (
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
                {plan.availableRoles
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
              {busy === 'fix' ? 'Fixing...' : 'Reassign & Recalculate'}
            </button>
          </div>
        </div>
      )}

      {/* 4. This Ticket's Schedule Strip */}
      <div className="pz-ip-ticket-row">
        <div className="pz-ip-chips">
          <span className="pz-meta-chip">
            <strong>{data.ops.plannedMinutes}m</strong> planned
          </span>
          {plan.interval && (
            <span className="pz-meta-chip">
              Scheduled <strong>t={plan.interval.start}–{plan.interval.end}m</strong>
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

      {/* Collapsible Inline Timing Editor */}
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
                  <option key={p} value={p}>{p}</option>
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
              {busy === 'save-meta' ? 'Saving...' : 'Save'}
            </button>
          </div>
        </div>
      )}

      {/* Quick What-If Delay Result Banner */}
      {delayPreview && (
        <div className="pz-ip-sim-box">
          <div>
            <strong>If {issueKey} slips +{delayPreview.delayMin}m:</strong>{' '}
            Downtime becomes{' '}
            <strong>
              {delayPreview.outageDuration ?? '—'}m / {plan.rtoMinutes}m
            </strong>{' '}
            (
            {delayPreview.rtoMargin !== null && delayPreview.rtoMargin < 0
              ? `${Math.abs(delayPreview.rtoMargin)}m over limit`
              : `${delayPreview.rtoMargin ?? 0}m spare`}
            )
            {delayPreview.pnrDeadline !== null && (
              <> · Last safe rollback moves to <strong>minute {delayPreview.pnrDeadline}</strong></>
            )}
            .
          </div>
          <button className="pz-close" onClick={() => setDelayPreview(null)}>×</button>
        </div>
      )}

      {/* 5. Calm Action Footer */}
      <div className="pz-ip-actions">
        <button
          className="pz-btn pz-btn-sm"
          disabled={Boolean(busy)}
          onClick={() => void handleSimulateDelay(30)}
        >
          {busy === 'sim' ? 'Testing...' : 'What if this slips +30m?'}
        </button>
        <button
          className="pz-btn pz-btn-sm pz-btn-primary"
          disabled={Boolean(busy)}
          onClick={handlePostBrief}
        >
          {busy === 'brief' ? 'Posting...' : 'Post Signed Go/No-Go Brief'}
        </button>
      </div>
    </div>
  );
};
