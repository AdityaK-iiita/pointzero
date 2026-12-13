import React, { useState } from 'react';
import {
  CutoverTask,
  JiraUserSummary,
  ReversibilityClass,
  TaskPhase,
} from '../types';

interface Props {
  open: boolean;
  planSlug: string;
  resourceMode: 'JIRA_ASSIGNEE' | 'ROLE_FALLBACK';
  existingTasks: CutoverTask[];
  assignableUsers: JiraUserSummary[];
  busy: boolean;
  onCancel: () => void;
  onSubmit: (values: {
    summary: string;
    phase: TaskPhase;
    plannedMinutes: number;
    reversibility: ReversibilityClass;
    consumesRto: boolean;
    assigneeAccountId: string | null;
    resourceRole: string;
    predecessorKeys: string[];
  }) => void;
}

const PHASES: TaskPhase[] = [
  'PREFLIGHT',
  'CUTOVER',
  'VALIDATE',
  'GO_LIVE',
  'POST_LIVE',
  'ROLLBACK',
];
const REVERSIBILITIES: ReversibilityClass[] = [
  'REVERSIBLE',
  'COMPENSATABLE',
  'IRREVERSIBLE',
];

export const AddTaskModal: React.FC<Props> = ({
  open,
  planSlug,
  resourceMode,
  existingTasks,
  assignableUsers,
  busy,
  onCancel,
  onSubmit,
}) => {
  const [summary, setSummary] = useState('');
  const [phase, setPhase] = useState<TaskPhase>('CUTOVER');
  const [plannedMinutes, setPlannedMinutes] = useState(20);
  const [reversibility, setReversibility] = useState<ReversibilityClass>('REVERSIBLE');
  const [consumesRto, setConsumesRto] = useState(true);
  const [assigneeAccountId, setAssigneeAccountId] = useState<string>(
    assignableUsers[0]?.accountId ?? ''
  );
  const [resourceRole, setResourceRole] = useState('Alex (DBA)');
  const [predecessorKeys, setPredecessorKeys] = useState<string[]>([]);

  if (!open) return null;

  const togglePred = (key: string) => {
    setPredecessorKeys((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (summary.trim().length < 3 || busy) return;
    onSubmit({
      summary: summary.trim(),
      phase,
      plannedMinutes,
      reversibility,
      consumesRto,
      assigneeAccountId: assigneeAccountId || null,
      resourceRole,
      predecessorKeys,
    });
    setSummary('');
    setPredecessorKeys([]);
  };

  return (
    <div className="pz-modal-backdrop" role="dialog" aria-modal="true">
      <form className="pz-modal" onSubmit={handleSubmit}>
        <div className="pz-modal-head primary">
          <h3>Add Real Jira Task to {planSlug}</h3>
        </div>

        <div className="pz-modal-body">
          <label className="pz-modal-field">
            Jira Issue Summary
            <input
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              placeholder="e.g., Verify Read-Replica Replication Lag"
              autoFocus
            />
          </label>

          <div className="pz-form-row-2">
            <label className="pz-modal-field">
              Phase
              <select
                value={phase}
                onChange={(e) => setPhase(e.target.value as TaskPhase)}
              >
                {PHASES.map((p) => (
                  <option key={p} value={p}>{p}</option>
                ))}
              </select>
            </label>

            <label className="pz-modal-field">
              Planned Minutes
              <input
                type="number"
                min={1}
                max={1440}
                value={plannedMinutes}
                onChange={(e) =>
                  setPlannedMinutes(Math.max(1, Number(e.target.value) || 1))
                }
              />
            </label>
          </div>

          <div className="pz-form-row-2">
            <label className="pz-modal-field">
              Reversibility Class
              <select
                value={reversibility}
                onChange={(e) => setReversibility(e.target.value as ReversibilityClass)}
              >
                {REVERSIBILITIES.map((r) => (
                  <option key={r} value={r}>{r}</option>
                ))}
              </select>
            </label>

            {resourceMode === 'JIRA_ASSIGNEE' && assignableUsers.length > 0 ? (
              <label className="pz-modal-field">
                Jira Assignee
                <select
                  value={assigneeAccountId}
                  onChange={(e) => setAssigneeAccountId(e.target.value)}
                >
                  <option value="">Unassigned</option>
                  {assignableUsers.map((u) => (
                    <option key={u.accountId} value={u.accountId}>
                      {u.displayName}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <label className="pz-modal-field">
                Responder Role
                <input
                  value={resourceRole}
                  onChange={(e) => setResourceRole(e.target.value)}
                  placeholder="e.g., Devon (Backup DBA)"
                />
              </label>
            )}
          </div>

          <label className="pz-checkbox-inline">
            <input
              type="checkbox"
              checked={consumesRto}
              onChange={(e) => setConsumesRto(e.target.checked)}
            />
            Consumes Production RTO (Service Offline during this step)
          </label>

          {existingTasks.length > 0 && (
            <div className="pz-modal-field">
              <span>Blocked By (creates real Jira <code>Blocks</code> links)</span>
              <div className="pz-pred-picker">
                {existingTasks.map((t) => (
                  <label key={t.key} className="pz-pred-chip">
                    <input
                      type="checkbox"
                      checked={predecessorKeys.includes(t.key)}
                      onChange={() => togglePred(t.key)}
                    />
                    <strong>{t.key}</strong> {t.summary.slice(0, 32)}
                  </label>
                ))}
              </div>
            </div>
          )}
        </div>

        <div className="pz-modal-foot">
          <button type="button" className="pz-btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button
            type="submit"
            className="pz-btn pz-btn-primary"
            disabled={busy || summary.trim().length < 3}
          >
            {busy ? 'Creating in Jira...' : 'Create Jira Issue & Link'}
          </button>
        </div>
      </form>
    </div>
  );
};