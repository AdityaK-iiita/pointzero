import React from 'react';
import { GuideTopicId } from '../../content/userGuides';
import {
  ControlRoomSection,
  OperationRecord,
} from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';
import { InterventionCard } from '../shell/InterventionCard';
import {
  JiraBreadcrumbs,
  JiraIssueChip,
  JiraProjectBadge,
} from '../shell/JiraPrimitives';
import {
  HealthBadge,
  LifecycleBadge,
} from '../shell/StatusBadge';

interface Props {
  operations: OperationRecord[];
  forgeAvailable: boolean;
  isVerifiedApprover: boolean | null;
  approverCount: number | null;
  isGlobalAdmin: boolean;
  loading: boolean;
  errorMsg: string | null;
  selectedProject: string;
  onOpenOperation: (operationId: string, section?: ControlRoomSection) => void;
  onOpenIssueInJira: (issueKey: string) => void;
  onInspectIssueContext: (operationId: string, issueKey: string) => void;
  onGoToOperations: () => void;
  onGoToAdministration: () => void;
  onStartCreateWizard: () => void;
  onSeedDemoPlan?: () => void;
  onSeedFlagshipScenario?: () => void;
  onRefresh: () => void;
  onOpenGuide: (topicId: GuideTopicId) => void;
  busyAction?: string | null;
}

export const CommandCenterView: React.FC<Props> = ({
  operations,
  forgeAvailable,
  isVerifiedApprover,
  approverCount,
  isGlobalAdmin,
  loading,
  errorMsg,
  selectedProject,
  onOpenOperation,
  onOpenIssueInJira,
  onInspectIssueContext,
  onGoToOperations,
  onGoToAdministration,
  onStartCreateWizard,
  onSeedDemoPlan,
  onSeedFlagshipScenario,
  onRefresh,
  onOpenGuide,
  busyAction,
}) => {
  const coreOperations = operations.filter((o) => o.sourceKind === 'CORE_BACKEND');
  const cutoverPlans = operations.filter((o) => o.sourceKind === 'JIRA_PLAN');

  const allInterventions = operations
    .flatMap((op) =>
      op.interventions.map((i) => ({
        opId: op.id,
        intervention: i,
      }))
    )
    .sort((a, b) => {
      const rank = { CRITICAL: 0, HIGH: 1, MODERATE: 2, ADVISORY: 3 };
      return rank[a.intervention.severity] - rank[b.intervention.severity];
    });

  const criticalCount = allInterventions.filter(
    (x) => x.intervention.severity === 'CRITICAL'
  ).length;
  const highCount = allInterventions.filter(
    (x) => x.intervention.severity === 'HIGH'
  ).length;
  const watchCount = allInterventions.filter(
    (x) =>
      x.intervention.severity === 'MODERATE' || x.intervention.severity === 'ADVISORY'
  ).length;

  const activeItems = operations.filter(
    (op) =>
      op.lifecycle !== 'COMPLETED' &&
      op.lifecycle !== 'FAILED' &&
      op.lifecycle !== 'CANCELLED'
  );

  const archivedItems = operations.filter(
    (op) =>
      op.lifecycle === 'COMPLETED' ||
      op.lifecycle === 'FAILED' ||
      op.lifecycle === 'CANCELLED'
  );

  const recentSorted = [...operations].sort((a, b) =>
    b.updatedAt.localeCompare(a.updatedAt)
  );

  return (
    <div className="pz-page-stack">
      <section className="pz-cc-hero-row">
        <div>
          <h1 className="pz-display-h1">
            <span>Command Center</span>
            <InfoGuideTrigger
              topicId="COMMAND_CENTER"
              label="Command Center"
              onOpenGuide={onOpenGuide}
            />
          </h1>
          <p className="pz-display-sub">
            Operational assurance for high-stakes engineering changes in {selectedProject || 'Jira'} ·{' '}
            <strong>{operations.length}</strong> operation{operations.length === 1 ? '' : 's'}
            {isVerifiedApprover === true && ' · Approver Ready'}
          </p>
        </div>

        <div className="pz-sev-summary-box" aria-label="Intervention severity counts">
          <div className="pz-sev-cell">
            <span className="pz-sev-cell-lbl">Critical</span>
            <span className={`pz-sev-cell-val ${criticalCount > 0 ? 'is-critical' : ''}`}>
              {String(criticalCount).padStart(2, '0')}
            </span>
          </div>
          <div className="pz-sev-cell">
            <span className="pz-sev-cell-lbl">High</span>
            <span className={`pz-sev-cell-val ${highCount > 0 ? 'is-high' : ''}`}>
              {String(highCount).padStart(2, '0')}
            </span>
          </div>
          <div className="pz-sev-cell">
            <span className="pz-sev-cell-lbl">Watch</span>
            <span className="pz-sev-cell-val">
              {String(watchCount).padStart(2, '0')}
            </span>
          </div>
          <div className="pz-sev-cell">
            <button type="button" className="pz-link-btn" onClick={onGoToOperations}>
              All operations →
            </button>
          </div>
        </div>
      </section>

      {forgeAvailable && approverCount === 0 && (
        <div
          className="pz-callout-info"
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div>
            <strong>First-Time Setup: Designate an Operational Approver</strong>
            <div className="pz-muted" style={{ fontSize: 12.5, marginTop: 2 }}>
              {isGlobalAdmin
                ? 'No Operational Approver exists on this Jira site yet. Assign yourself or a lead in Administration to unlock sign-offs and execution controls.'
                : 'No Operational Approver exists on this Jira site yet. Ask a Jira Administrator to designate an Operational Approver in Administration.'}
            </div>
          </div>
          <button
            type="button"
            className="pz-btn pz-btn-primary pz-btn-sm"
            onClick={onGoToAdministration}
          >
            Open Authority Setup →
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="pz-error-banner" role="alert">
          <span>{errorMsg}</span>
        </div>
      )}

      {!forgeAvailable ? (
        <div className="pz-empty-hero">
          <div className="pz-empty-badge">JIRA HOST REQUIRED</div>
          <h2>Open PointZero Inside Atlassian Jira</h2>
          <p>
            PointZero connects directly to your Jira projects, issues, and site permissions without external servers.
          </p>
        </div>
      ) : loading && operations.length === 0 ? (
        <div className="pz-empty-card">Loading operations for {selectedProject || 'your Jira site'}…</div>
      ) : operations.length === 0 ? (
        <div className="pz-empty-hero">
          <div className="pz-empty-badge">ASSESS · DECIDE · EXECUTE · RECOVER</div>
          <h2>Start Coordinating High-Stakes Changes in {selectedProject || 'Jira'}</h2>
          <p>
            Jira tracks individual tasks. PointZero verifies whether an entire engineering operation is <strong>feasible</strong>, <strong>safe</strong>, and <strong>recoverable</strong> before and during execution.
          </p>
          <div className="pz-empty-actions">
            <button
              type="button"
              className="pz-btn pz-btn-primary pz-btn-lg"
              onClick={onStartCreateWizard}
            >
              + Create New Operation
            </button>
            {onSeedFlagshipScenario && (
              <button
                type="button"
                className="pz-btn pz-btn-lg"
                disabled={Boolean(busyAction)}
                onClick={onSeedFlagshipScenario}
                title="Creates a realistic 3-stage firmware rollout example with safety claims and recovery path"
              >
                {busyAction === 'seed-flagship'
                  ? 'Creating Sample Operation…'
                  : 'Load Sample Operation'}
              </button>
            )}
            {onSeedDemoPlan && selectedProject && (
              <button
                type="button"
                className="pz-btn pz-btn-lg"
                disabled={Boolean(busyAction)}
                onClick={onSeedDemoPlan}
              >
                {busyAction === 'seeding'
                  ? 'Loading Sample Schedule…'
                  : 'Load Sample Cutover Schedule'}
              </button>
            )}
          </div>
          <div style={{ marginTop: 14 }}>
            <button
              type="button"
              className="pz-link-btn"
              disabled={loading}
              onClick={onRefresh}
            >
              Refresh from Jira
            </button>
          </div>
        </div>
      ) : (
        <>
          {/* 01 Priority interventions */}
          <section className="pz-section-block">
            <div className="pz-num-section-head">
              <div className="pz-num-section-left">
                <span className="pz-sec-index">01</span>
                <h2 className="pz-num-section-title">Needs Your Attention</h2>
              </div>
              <p className="pz-num-section-desc">
                Active blockers, missing evidence, schedule risks, and required sign-offs.
              </p>
            </div>

            {allInterventions.length === 0 ? (
              <div className="pz-nominal-strip">
                All loaded operations are clear — no blockers or schedule conflicts detected.
              </div>
            ) : (
              <div className="pz-stack-md">
                {allInterventions.map(({ intervention }) => (
                  <InterventionCard
                    key={intervention.id}
                    intervention={intervention}
                    roleLens="OPS_LEAD"
                    onOpenOperation={onOpenOperation}
                  />
                ))}
              </div>
            )}
          </section>

          {/* 02 Active operations */}
          <section className="pz-section-block">
            <div className="pz-num-section-head">
              <div className="pz-num-section-left">
                <span className="pz-sec-index">02</span>
                <h2 className="pz-num-section-title">Active &amp; Upcoming Operations ({activeItems.length})</h2>
              </div>
              <div className="pz-btn-group">
                {onSeedFlagshipScenario && coreOperations.length === 0 && (
                  <button
                    type="button"
                    className="pz-btn pz-btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={onSeedFlagshipScenario}
                  >
                    {busyAction === 'seed-flagship' ? 'Loading Sample…' : '+ Load Sample Operation'}
                  </button>
                )}
                <button
                  type="button"
                  className="pz-btn pz-btn-sm"
                  disabled={loading}
                  onClick={onRefresh}
                >
                  {loading ? 'Refreshing…' : 'Refresh'}
                </button>
                <button type="button" className="pz-btn pz-btn-sm" onClick={onGoToOperations}>
                  All operations ↗
                </button>
              </div>
            </div>

            {activeItems.length === 0 ? (
              <div className="pz-empty-card">
                No active operations right now. Create a new operation or review completed history below.
              </div>
            ) : (
              <div className="pz-table-container">
                <table className="pz-eng-table">
                  <thead>
                    <tr>
                      <th>Operation</th>
                      <th>Jira Issues</th>
                      <th>Stage</th>
                      <th>Health</th>
                      <th>Progress</th>
                      <th>Status Summary</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {activeItems.map((op) => {
                      const completedTasks = op.tasks.filter(
                        (t) => t.status === 'COMPLETED'
                      ).length;
                      return (
                        <tr
                          key={op.id}
                          className="pz-table-row-clickable"
                          onClick={() => onOpenOperation(op.id, 'OVERVIEW')}
                        >
                          <td>
                            <div className="pz-op-code-row">
                              <span className="pz-tag pz-tag-info">
                                {op.sourceKind === 'CORE_BACKEND' ? 'ASSURANCE' : 'CUTOVER'}
                              </span>
                              <span className="pz-mono-code">{op.code}</span>
                            </div>
                            <strong className="pz-op-name-link">{op.name}</strong>
                          </td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <div className="pz-td-jira-cell">
                              <JiraProjectBadge projectKey={op.jiraProjectKey} />
                              {op.linkedJiraKeys.length > 0 && (
                                <div className="pz-td-issue-chips">
                                  {op.linkedJiraKeys.slice(0, 3).map((jk) => {
                                    const t = op.tasks.find((tk) => tk.key === jk);
                                    return (
                                      <JiraIssueChip
                                        key={jk}
                                        issueKey={jk}
                                        jiraStatus={t?.jiraStatus}
                                        compact
                                        onClick={() => onOpenIssueInJira(jk)}
                                        onInspectContext={() => onInspectIssueContext(op.id, jk)}
                                      />
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </td>
                          <td>
                            <LifecycleBadge lifecycle={op.lifecycle} />
                          </td>
                          <td>
                            <HealthBadge health={op.health.overall} />
                          </td>
                          <td>
                            <span className="pz-mono-num">
                              {completedTasks}/{op.tasks.length} steps
                            </span>
                          </td>
                          <td>
                            <span className="pz-muted" style={{ fontSize: 12.5 }}>
                              {op.mostImportantConcern || op.readinessSummary}
                            </span>
                          </td>
                          <td onClick={(e) => e.stopPropagation()}>
                            <button
                              type="button"
                              className="pz-btn pz-btn-sm pz-btn-primary"
                              onClick={() => onOpenOperation(op.id, 'OVERVIEW')}
                            >
                              Open →
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* 03 Summary & Recent Activity */}
          <section className="pz-section-block">
            <div className="pz-num-section-head">
              <div className="pz-num-section-left">
                <span className="pz-sec-index">03</span>
                <h2 className="pz-num-section-title">Workspace Summary</h2>
              </div>
            </div>

            <div className="pz-overview-3col">
              <div className="pz-panel">
                <div className="pz-panel-head">
                  <h4>Recent Updates</h4>
                </div>
                <div className="pz-stack-xs">
                  {recentSorted.slice(0, 4).map((op) => (
                    <div key={op.id} className="pz-list-row">
                      <div>
                        <span className="pz-mono-code">{op.code}</span>{' '}
                        <strong
                          style={{ fontSize: 12.5, cursor: 'pointer' }}
                          onClick={() => onOpenOperation(op.id, 'OVERVIEW')}
                        >
                          {op.name}
                        </strong>
                        <div className="pz-muted" style={{ fontSize: 11 }}>
                          Revision v{op.stateVersion} ·{' '}
                          {new Date(op.updatedAt).toLocaleString([], {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </div>
                      <LifecycleBadge lifecycle={op.lifecycle} />
                    </div>
                  ))}
                </div>
              </div>

              <div className="pz-panel">
                <div className="pz-panel-head">
                  <h4>Jira Scope</h4>
                </div>
                <div className="pz-stack-xs" style={{ fontSize: 12.5 }}>
                  <div>
                    <span className="pz-muted-label">Assurance Operations:</span>{' '}
                    <strong>{coreOperations.length}</strong>
                  </div>
                  <div>
                    <span className="pz-muted-label">Cutover Schedules:</span>{' '}
                    <strong>{cutoverPlans.length}</strong>
                  </div>
                  <div>
                    <span className="pz-muted-label">Linked Jira Issues:</span>{' '}
                    <strong>
                      {operations.reduce((sum, op) => sum + op.linkedJiraKeys.length, 0)}
                    </strong>
                  </div>
                  <p className="pz-muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                    Active project: {selectedProject || 'All projects'}
                  </p>
                </div>
              </div>

              <div className="pz-panel">
                <div className="pz-panel-head">
                  <h4>Completed &amp; Archived</h4>
                </div>
                {archivedItems.length === 0 ? (
                  <p className="pz-muted" style={{ fontSize: 12.5 }}>
                    No completed, failed, or cancelled operations yet.
                  </p>
                ) : (
                  <div className="pz-stack-xs">
                    {archivedItems.slice(0, 4).map((op) => (
                      <div key={op.id} className="pz-list-row">
                        <div>
                          <span className="pz-mono-code">{op.code}</span>{' '}
                          <strong style={{ fontSize: 12.5 }}>{op.name}</strong>
                        </div>
                        <button
                          type="button"
                          className="pz-btn pz-btn-sm"
                          onClick={() => onOpenOperation(op.id, 'EVIDENCE')}
                        >
                          Audit
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
