import React from 'react';
import {
  ControlRoomSection,
  OperationRecord,
} from '../../types';
import {
  JiraIssueChip,
  JiraProjectBadge,
  JiraStatusLozenge,
  UserAvatarChip,
} from './JiraPrimitives';
import { PointZeroLogo } from './PointZeroLogo';
import {
  AuthorizationBadge,
  HealthBadge,
  LifecycleBadge,
} from './StatusBadge';

interface Props {
  issueKey: string | null;
  operation: OperationRecord | null;
  onClose: () => void;
  onOpenInJira: (issueKey: string) => void;
  onNavigateToOperation: (operationId: string, section: ControlRoomSection) => void;
}

export const IssueContextDrawer: React.FC<Props> = ({
  issueKey,
  operation,
  onClose,
  onOpenInJira,
  onNavigateToOperation,
}) => {
  if (!issueKey) return null;

  const taskIndex = operation?.linkedJiraKeys.indexOf(issueKey) ?? -1;
  const task =
    operation?.tasks.find((t) => t.key === issueKey || t.jiraIssueKey === issueKey) ??
    (taskIndex >= 0 ? operation?.tasks[taskIndex] : undefined);
  const isLinkedToOperation = Boolean(
    operation && (task || operation.linkedJiraKeys.includes(issueKey))
  );
  const stage =
    operation?.stages.find((s) => s.taskKeys.includes(issueKey)) ??
    (task ? operation?.stages.find((s) => s.taskKeys.includes(task.key)) : undefined);
  const relatedInterventions =
    operation?.interventions.filter(
      (i) =>
        !i.resolved &&
        (i.affectedEntities.tasks.some((tk) => tk === issueKey || tk === task?.key) ||
          i.observedFacts.some((f) => f.includes(issueKey)))
    ) ?? [];
  const relatedConditions =
    operation?.conditions.filter(
      (c) => !stage || c.affectedStages.some((st) => st.includes(`Stage ${stage.order}`))
    ) ?? [];

  const isGuardrailBlocked =
    operation?.authorization.status === 'INVALIDATED_BY_CHANGE' ||
    operation?.authorization.status === 'REVOKED' ||
    operation?.authorization.status === 'REJECTED';

  return (
    <div className="pz-drawer-backdrop" onClick={onClose}>
      <aside
        className="pz-drawer"
        aria-label="Jira Issue Operational Context"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="pz-drawer-head">
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 4 }}>
              <PointZeroLogo variant="light" size="xs" />
              <span className="pz-eyebrow">JIRA ISSUE CONTEXT</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
              <JiraIssueChip
                issueKey={issueKey}
                jiraStatus={task?.jiraStatus ?? 'TODO'}
                onClick={() => onOpenInJira(issueKey)}
              />
              {operation && <JiraProjectBadge projectKey={operation.jiraProjectKey} />}
            </div>
          </div>
          <button type="button" className="pz-close" onClick={onClose} aria-label="Close">
            ×
          </button>
        </div>

        <div className="pz-drawer-body">
          {!operation || !isLinkedToOperation ? (
            <div className="pz-empty-card">
              <strong>{issueKey}</strong> is not currently linked to an active Operation.
            </div>
          ) : (
            <>
              {/* Associated Operation */}
              <div className="pz-panel-sub">
                <div className="pz-muted-label">Associated Operation</div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 4 }}>
                  <div>
                    <span className="pz-mono-code">{operation.code}</span>{' '}
                    <strong>{operation.name}</strong>
                  </div>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                  <LifecycleBadge lifecycle={operation.lifecycle} />
                  <HealthBadge health={operation.health.overall} label="Health" />
                  <AuthorizationBadge status={operation.authorization.status} />
                </div>
              </div>

              {/* Operational Significance */}
              <div className="pz-panel-sub">
                <div className="pz-muted-label">Operational Significance of {issueKey}</div>
                <div style={{ fontWeight: 600, marginTop: 4 }}>
                  {task ? task.summary : `Linked engineering issue for ${operation.name}`}
                </div>
                {task && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 8, alignItems: 'center' }}>
                    <UserAvatarChip name={task.assignee} roleLabel={task.team} />
                    <span className="pz-meta-chip">{task.stageName}</span>
                    <span className="pz-meta-chip">{task.plannedMinutes}m planned</span>
                    <span
                      className={`pz-pill ${
                        task.reversibility === 'IRREVERSIBLE'
                          ? 'pz-pill-danger'
                          : task.reversibility === 'COMPENSATABLE'
                            ? 'pz-pill-warning'
                            : 'pz-pill-success'
                      }`}
                    >
                      {task.reversibility}
                    </span>
                  </div>
                )}
                <div className="pz-epistemic-banner" style={{ marginTop: 10 }}>
                  <strong>Jira vs. PointZero:</strong> Jira status is{' '}
                  <JiraStatusLozenge status={task?.jiraStatus ?? 'TODO'} />. Completing this Jira
                  issue does not satisfy operational safety or authorize the next stage.
                </div>
              </div>

              {/* Current Restrictions & Blockers */}
              {(isGuardrailBlocked || task?.blockerNote || relatedInterventions.length > 0) && (
                <div className="pz-assess-block-box">
                  <strong>Operational Restrictions &amp; Blockers</strong>
                  <ul style={{ margin: '6px 0 0 16px' }}>
                    {isGuardrailBlocked && (
                      <li>
                        <strong>Authorization Gate:</strong> Operational progression blocked until{' '}
                        {operation.approver} re-evaluates and re-authorizes v{operation.stateVersion}.
                      </li>
                    )}
                    {task?.blockerNote && <li>{task.blockerNote}</li>}
                    {relatedInterventions.map((i) => (
                      <li key={i.id}>{i.title}</li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Relevant Prerequisites & Dependencies */}
              <div className="pz-panel-sub">
                <div className="pz-muted-label">Dependencies &amp; Prerequisites</div>
                <div style={{ fontSize: 12, marginTop: 4 }}>
                  <strong>Predecessors:</strong>{' '}
                  {task && task.predecessors.length > 0 ? task.predecessors.join(', ') : 'None'}
                </div>
                {relatedConditions.length > 0 && (
                  <ul className="pz-clean-ul" style={{ marginTop: 6 }}>
                    {relatedConditions.map((c) => (
                      <li key={c.id}>
                        <code>{c.id}</code>: {c.title} (<strong>{c.status}</strong>)
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Direct Route to Operation Workspace */}
              <div className="pz-btn-group" style={{ marginTop: 4 }}>
                <button
                  type="button"
                  className="pz-btn pz-btn-sm"
                  onClick={() => onOpenInJira(issueKey)}
                >
                  Open {issueKey} in Jira ↗
                </button>
                <button
                  type="button"
                  className="pz-btn pz-btn-sm pz-btn-primary"
                  onClick={() => {
                    onNavigateToOperation(
                      operation.id,
                      relatedInterventions.length > 0 ? 'EXECUTION' : 'OVERVIEW'
                    );
                    onClose();
                  }}
                >
                  Open in {operation.code} Control Room →
                </button>
              </div>
            </>
          )}
        </div>
      </aside>
    </div>
  );
};
