import React, { useState } from 'react';
import {
  CutoverTask,
  LoadedPlanBundle,
  ReversibilityClass,
  TaskPhase,
} from '../types';

interface Props {
  bundle: LoadedPlanBundle;
  busyAction: string | null;
  onOpenIssue: (issueKey: string) => void;
  onTransition: (issueKey: string, target: 'TODO' | 'IN_PROGRESS' | 'DONE') => void;
  onUpdateMeta: (
    issueKey: string,
    patch: {
      phase?: TaskPhase;
      plannedMinutes?: number;
      reversibility?: ReversibilityClass;
      consumesRto?: boolean;
    }
  ) => void;
  onOpenImport: () => void;
  onOpenAddTask: () => void;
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

const DurationCell: React.FC<{
  task: CutoverTask;
  disabled: boolean;
  onCommit: (minutes: number) => void;
}> = ({ task, disabled, onCommit }) => {
  const [draft, setDraft] = useState(String(task.plannedMinutes));

  React.useEffect(() => {
    setDraft(String(task.plannedMinutes));
  }, [task.plannedMinutes]);

  const commit = () => {
    const parsed = Math.max(1, Math.round(Number(draft) || task.plannedMinutes));
    setDraft(String(parsed));
    if (parsed !== task.plannedMinutes) {
      onCommit(parsed);
    }
  };

  return (
    <div className="pz-inline-dur">
      <input
        type="number"
        min={1}
        max={1440}
        className="pz-inline-num"
        disabled={disabled}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.currentTarget.blur();
          }
        }}
      />
      <span className="pz-muted">m</span>
      {task.reportedSlipMin ? (
        <span className="pz-slip-tag">+{task.reportedSlipMin}m</span>
      ) : null}
    </div>
  );
};

export const RunbookMatrix: React.FC<Props> = ({
  bundle,
  busyAction,
  onOpenIssue,
  onTransition,
  onUpdateMeta,
  onOpenImport,
  onOpenAddTask,
}) => {
  return (
    <div className="pz-table-wrap">
      <div className="pz-matrix-toolbar">
        <div>
          <strong>Live Runbook Editor</strong>{' '}
          <span className="pz-muted">
            Edit phase, reversibility, planned minutes, or RTO inline — writes directly to Jira issue properties and recalculates RCPS immediately.
          </span>
        </div>
        <div className="pz-btn-group">
          <button
            className="pz-btn pz-btn-sm"
            disabled={Boolean(busyAction)}
            onClick={onOpenImport}
          >
            ↓ Import Existing Jira Issues
          </button>
          <button
            className="pz-btn pz-btn-sm pz-btn-primary"
            disabled={Boolean(busyAction)}
            onClick={onOpenAddTask}
          >
            + New Jira Task
          </button>
        </div>
      </div>

      <table className="pz-table">
        <thead>
          <tr>
            <th>Jira Key</th>
            <th>Summary</th>
            <th>Phase</th>
            <th>Owner</th>
            <th>Reversibility</th>
            <th>Planned</th>
            <th>RTO</th>
            <th>Scheduled</th>
            <th>Status</th>
            <th>Action</th>
          </tr>
        </thead>
        <tbody>
          {bundle.tasks.map((t) => {
            const iv =
              t.phase === 'ROLLBACK'
                ? bundle.evaluation.rollback?.rollbackIntervals[t.key]
                : bundle.evaluation.rcps?.intervals[t.key];
            const rowBusy = Boolean(busyAction);

            return (
              <tr key={t.key} className={busyAction === `meta-${t.key}` ? 'row-saving' : ''}>
                <td>
                  <button
                    type="button"
                    className="pz-link-btn"
                    onClick={() => onOpenIssue(t.key)}
                  >
                    <strong>{t.key}</strong> ↗
                  </button>
                </td>
                <td className="pz-matrix-summary">{t.summary}</td>
                <td>
                  <select
                    className="pz-inline-select"
                    disabled={rowBusy}
                    value={t.phase}
                    onChange={(e) =>
                      onUpdateMeta(t.key, { phase: e.target.value as TaskPhase })
                    }
                  >
                    {PHASES.map((p) => (
                      <option key={p} value={p}>{p}</option>
                    ))}
                  </select>
                </td>
                <td>{t.ownerName ?? 'Unassigned'}</td>
                <td>
                  <select
                    className={`pz-inline-select ${
                      t.reversibility === 'IRREVERSIBLE' ? 'select-irrev' : ''
                    }`}
                    disabled={rowBusy}
                    value={t.reversibility}
                    onChange={(e) =>
                      onUpdateMeta(t.key, {
                        reversibility: e.target.value as ReversibilityClass,
                      })
                    }
                  >
                    {REVERSIBILITIES.map((r) => (
                      <option key={r} value={r}>{r}</option>
                    ))}
                  </select>
                </td>
                <td>
                  <DurationCell
                    task={t}
                    disabled={rowBusy}
                    onCommit={(plannedMinutes) =>
                      onUpdateMeta(t.key, { plannedMinutes })
                    }
                  />
                </td>
                <td style={{ textAlign: 'center' }}>
                  <input
                    type="checkbox"
                    disabled={rowBusy || t.phase === 'ROLLBACK'}
                    checked={t.consumesRto}
                    title="Service offline during this step (counts toward RTO)"
                    onChange={(e) =>
                      onUpdateMeta(t.key, { consumesRto: e.target.checked })
                    }
                  />
                </td>
                <td>{iv ? `t=${iv.start}→${iv.end}m` : '—'}</td>
                <td><code>{t.status}</code></td>
                <td>
                  <div className="pz-btn-group">
                    <button
                      className="pz-btn pz-btn-sm"
                      disabled={rowBusy}
                      onClick={() => onTransition(t.key, 'IN_PROGRESS')}
                    >
                      Start
                    </button>
                    <button
                      className="pz-btn pz-btn-sm pz-btn-success"
                      disabled={rowBusy}
                      onClick={() => onTransition(t.key, 'DONE')}
                    >
                      Done
                    </button>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};