import React from 'react';
import {
  JiraUserSummary,
  LoadedPlanBundle,
  PnrState,
  ResourceConflict,
} from '../types';

interface Props {
  bundle: LoadedPlanBundle;
  currentTimeMin: number;
  assignableUsers: JiraUserSummary[];
  busyAction: string | null;
  onResolveConflict: (
    conflict: ResourceConflict,
    newAccountId?: string,
    newRoleName?: string
  ) => void;
  onInspectResponderLoad: () => void;
}

const STATUS_META: Record<PnrState, { label: string; tone: string }> = {
  FEASIBLE: { label: 'CLEARED FOR CUTOVER', tone: 'success' },
  AT_RISK_RECOVERABLE: { label: 'AT RISK — ROLLBACK VIABLE', tone: 'warning' },
  PNR_BREACHED_TEMPORAL: { label: 'ABORT WINDOW EXPIRED', tone: 'danger' },
  PNR_CROSSED_STRUCTURAL: { label: 'IRREVERSIBLE — NO ROLLBACK', tone: 'danger' },
  PREFLIGHT_INVALID: { label: 'BLOCKED BY PREFLIGHT CHECK', tone: 'danger' },
  ROLLBACK_ACTIVE: { label: 'ROLLBACK IN PROGRESS', tone: 'purple' },
  COMPLETED_VERIFIED: { label: 'COMPLETED — RTO MET', tone: 'success' },
  COMPLETED_RTO_BREACHED: { label: 'COMPLETED — RTO EXCEEDED', tone: 'danger' },
};

export const FeasibilityBanner: React.FC<Props> = ({
  bundle,
  currentTimeMin,
  assignableUsers,
  busyAction,
  onResolveConflict,
  onInspectResponderLoad,
}) => {
  const { plan, evaluation, resourceMode } = bundle;
  const meta = STATUS_META[evaluation.status];
  const rcps = evaluation.rcps;
  const cpm = evaluation.cpm;
  const rb = evaluation.rollback;

  const getAlternateUser = (currentOwnerId: string): JiraUserSummary | undefined =>
    assignableUsers.find((u) => u.accountId !== currentOwnerId);

  const windowPct =
    rcps && plan.window_minutes > 0
      ? Math.min(100, Math.round((rcps.makespanEnd / plan.window_minutes) * 100))
      : 0;
  const rtoPct =
    rcps && plan.rto_minutes > 0
      ? Math.min(100, Math.round((rcps.outageDuration / plan.rto_minutes) * 100))
      : 0;

  let pnrPct = 0;
  let pnrFillClass = 'fill-success';
  if (rb) {
    if (rb.structuralPnrCrossed || (rb.abortDecisionMargin !== null && rb.abortDecisionMargin < 0)) {
      pnrPct = 100;
      pnrFillClass = 'fill-danger';
    } else if (rb.effectivePnrDeadline !== null) {
      if (rb.effectivePnrDeadline <= 0) {
        pnrPct = 100;
        pnrFillClass = 'fill-danger';
      } else {
        pnrPct = Math.max(
          4,
          Math.min(100, Math.round((currentTimeMin / rb.effectivePnrDeadline) * 100))
        );
        pnrFillClass = pnrPct >= 80 ? 'fill-warning' : 'fill-success';
      }
    }
  }

  return (
    <section className="pz-banner-wrap">
      <div className={`pz-verdict-bar tone-${meta.tone}`}>
        <div className="pz-verdict-top">
          <div className="pz-verdict-left">
            <span className={`pz-badge tone-${meta.tone}`}>{meta.label}</span>
            <span className="pz-plan-title-inline">{plan.name}</span>
          </div>
          <div className="pz-verdict-meta">
            <span className="pz-meta-chip">
              {resourceMode === 'JIRA_ASSIGNEE' ? 'Jira Assignees' : 'Role Capacity Mode'}
            </span>
            <span className="pz-meta-chip">Clock: t={currentTimeMin}m</span>
          </div>
        </div>
        <p className="pz-recommendation">{evaluation.recommendation}</p>
      </div>

      {/* Three Balanced Executive Pillars */}
      <div className="pz-kpi-grid">
        <div className={`pz-kpi-card ${rcps && !rcps.windowFeasible ? 'card-fail' : ''}`}>
          <div className="pz-kpi-head">
            <span className="pz-kpi-label">Maintenance Window</span>
            <span className="pz-algo-tag" title="Deterministic Serial-SGS RCPS Scheduler">
              CAPACITY
            </span>
          </div>
          <div className="pz-kpi-value">
            {rcps ? `${rcps.makespanEnd}m` : '—'}
            <span className="pz-kpi-sub"> / {plan.window_minutes}m cap</span>
          </div>
          <div className="pz-meter-track">
            <div
              className={`pz-meter-fill ${rcps && !rcps.windowFeasible ? 'fill-danger' : 'fill-primary'}`}
              style={{ width: `${windowPct}%` }}
            />
          </div>
          <div className="pz-kpi-foot">
            {rcps ? (
              <>
                Buffer:{' '}
                <strong className={rcps.windowMargin < 0 ? 'text-danger' : 'text-success'}>
                  {rcps.windowMargin >= 0 ? `+${rcps.windowMargin}m` : `${rcps.windowMargin}m`}
                </strong>
                {cpm && cpm.makespanEnd !== rcps.makespanEnd && (
                  <span className="pz-delta-tag">
                    +{rcps.makespanEnd - cpm.makespanEnd}m hidden contention
                  </span>
                )}
              </>
            ) : (
              'Resolve preflight errors to compute schedule'
            )}
          </div>
        </div>

        <div className={`pz-kpi-card ${rcps && !rcps.rtoFeasible ? 'card-fail' : ''}`}>
          <div className="pz-kpi-head">
            <span className="pz-kpi-label">Service Downtime vs. RTO</span>
            <span className="pz-algo-tag">SLA</span>
          </div>
          <div className="pz-kpi-value">
            {rcps ? `${rcps.outageDuration}m` : '—'}
            <span className="pz-kpi-sub"> / {plan.rto_minutes}m RTO</span>
          </div>
          <div className="pz-meter-track">
            <div
              className={`pz-meter-fill ${rcps && !rcps.rtoFeasible ? 'fill-danger' : 'fill-success'}`}
              style={{ width: `${rtoPct}%` }}
            />
          </div>
          <div className="pz-kpi-foot">
            {rcps ? (
              <>
                RTO Margin:{' '}
                <strong className={rcps.rtoMargin < 0 ? 'text-danger' : 'text-success'}>
                  {rcps.rtoMargin >= 0 ? `+${rcps.rtoMargin}m` : `${rcps.rtoMargin}m`}
                </strong>
                {rcps.outageStart !== null && rcps.serviceUp !== null && (
                  <span className="pz-muted">
                    {' '}
                    (t={rcps.outageStart}m → t={rcps.serviceUp}m)
                  </span>
                )}
              </>
            ) : (
              '—'
            )}
          </div>
        </div>

        <div
          className={`pz-kpi-card ${
            rb?.structuralPnrCrossed ||
            (rb?.abortDecisionMargin !== null && (rb?.abortDecisionMargin ?? 0) < 0)
              ? 'card-fail'
              : ''
          }`}
        >
          <div className="pz-kpi-head">
            <span className="pz-kpi-label">Point of No Return (Abort Deadline)</span>
            <span className="pz-algo-tag">DUAL PNR</span>
          </div>
          <div className="pz-kpi-value">
            {!rb
              ? '—'
              : rb.structuralPnrCrossed
                ? 'LOCKED'
                : rb.effectivePnrDeadline !== null
                  ? `t = ${rb.effectivePnrDeadline}m`
                  : 'N/A'}
            {rb && !rb.structuralPnrCrossed && rb.abortDecisionMargin !== null && (
              <span
                className={`pz-kpi-sub ${
                  rb.abortDecisionMargin < 0 ? 'text-danger' : 'text-success'
                }`}
              >
                {' '}
                (
                {rb.abortDecisionMargin >= 0
                  ? `${rb.abortDecisionMargin}m to decide`
                  : `${Math.abs(rb.abortDecisionMargin)}m past`}
                )
              </span>
            )}
          </div>
          <div className="pz-meter-track" title="Abort runway elapsed toward PNR deadline">
            <div className={`pz-meter-fill ${pnrFillClass}`} style={{ width: `${pnrPct}%` }} />
          </div>
          <div className="pz-kpi-foot">
            {!rb ? (
              '—'
            ) : rb.structuralPnrCrossed ? (
              <span className="text-danger">
                Irreversible active: <strong>{rb.irreversibleActiveKeys.join(', ')}</strong>
              </span>
            ) : (
              <>
                Rollback path: <strong>{rb.rollbackDuration}m</strong>{' '}
                <span className="pz-muted">
                  ({rb.activeRollbackKeys.length > 0
                    ? rb.activeRollbackKeys.join(' → ')
                    : 'Not yet triggered'})
                </span>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Actionable Bottleneck Alert */}
      {evaluation.resourceConflicts.length > 0 && (
        <div className="pz-conflict-box">
          <div className="pz-conflict-head">
            <span className="pz-conflict-title">
              Hidden Responder Bottleneck Detected (Invisible in Standard Jira Timelines)
            </span>
            <button
              type="button"
              className="pz-link-btn"
              onClick={onInspectResponderLoad}
            >
              Inspect Responder Swimlanes →
            </button>
          </div>
          {evaluation.resourceConflicts.map((c) => {
            const altUser =
              resourceMode === 'JIRA_ASSIGNEE' ? getAlternateUser(c.ownerId) : undefined;
            return (
              <div key={`${c.ownerId}-${c.delayedTaskKey}`} className="pz-conflict-row">
                <div className="pz-conflict-desc">
                  <strong>{c.ownerName ?? c.ownerId}</strong> is double-booked on{' '}
                  <code>{c.blockingTaskKey}</code> and <code>{c.delayedTaskKey}</code>.{' '}
                  <code>{c.delayedTaskKey}</code> stalls <strong>+{c.taskWaitMinutes}m</strong> (t=
                  {c.precedenceReadyAt}m → t={c.scheduledStartAt}m), adding{' '}
                  <strong>+{c.makespanImpactMinutes}m</strong> directly to production downtime.
                </div>
                <button
                  className="pz-btn pz-btn-primary"
                  disabled={Boolean(busyAction)}
                  onClick={() => {
                    if (resourceMode === 'JIRA_ASSIGNEE' && altUser) {
                      onResolveConflict(c, altUser.accountId, undefined);
                    } else {
                      onResolveConflict(c, undefined, 'Devon (Backup DBA)');
                    }
                  }}
                >
                  {busyAction === `reassign-${c.delayedTaskKey}`
                    ? 'Reassigning in Jira...'
                    : resourceMode === 'JIRA_ASSIGNEE' && altUser
                      ? `Reassign ${c.delayedTaskKey} → ${altUser.displayName}`
                      : `Reassign ${c.delayedTaskKey} → Devon (Backup DBA)`}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {/* Preflight Hygiene Errors */}
      {evaluation.hygieneIssues.length > 0 && (
        <div className="pz-hygiene-box">
          {evaluation.hygieneIssues.map((h, idx) => (
            <div key={idx} className={`pz-hygiene-item sev-${h.severity.toLowerCase()}`}>
              <strong>[{h.code}]</strong> {h.message}
            </div>
          ))}
        </div>
      )}
    </section>
  );
};
