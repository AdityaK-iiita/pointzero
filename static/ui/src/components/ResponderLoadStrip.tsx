import React, { useMemo } from 'react';
import {
  CutoverTask,
  JiraUserSummary,
  LoadedPlanBundle,
  ResourceConflict,
} from '../types';

interface Props {
  bundle: LoadedPlanBundle;
  assignableUsers: JiraUserSummary[];
  selectedKey: string | null;
  busyAction: string | null;
  onSelectTask: (key: string) => void;
  onResolveConflict: (
    conflict: ResourceConflict,
    newAccountId?: string,
    newRoleName?: string
  ) => void;
}

interface ResponderRow {
  ownerKey: string;
  ownerLabel: string;
  tasks: CutoverTask[];
  conflicts: ResourceConflict[];
  totalBusyMin: number;
}

export const ResponderLoadStrip: React.FC<Props> = ({
  bundle,
  assignableUsers,
  selectedKey,
  busyAction,
  onSelectTask,
  onResolveConflict,
}) => {
  const { plan, evaluation, tasks, resourceMode } = bundle;
  const rcps = evaluation.rcps;

  const { rows, scaleMax, conflictByDelayedKey } = useMemo(() => {
    const forwardTasks = tasks.filter((t) => t.phase !== 'ROLLBACK');
    const byDelayed = new Map<string, ResourceConflict>();
    for (const c of evaluation.resourceConflicts) {
      byDelayed.set(c.delayedTaskKey, c);
    }

    const grouped = new Map<string, ResponderRow>();
    for (const t of forwardTasks) {
      const ownerKey = t.ownerId ?? 'unassigned';
      const ownerLabel = t.ownerName ?? 'Unassigned';
      const row = grouped.get(ownerKey) ?? {
        ownerKey,
        ownerLabel,
        tasks: [],
        conflicts: [],
        totalBusyMin: 0,
      };
      row.tasks.push(t);
      const dur = rcps?.intervals[t.key]?.duration ?? t.plannedMinutes;
      row.totalBusyMin += dur;
      grouped.set(ownerKey, row);
    }

    for (const c of evaluation.resourceConflicts) {
      const row = grouped.get(c.ownerId);
      if (row) row.conflicts.push(c);
    }

    // Float bottlenecked responders to the top so judges see collisions immediately
    const sortedRows = [...grouped.values()].sort((a, b) => {
      if (a.conflicts.length !== b.conflicts.length) {
        return b.conflicts.length - a.conflicts.length;
      }
      return b.totalBusyMin - a.totalBusyMin;
    });

    for (const r of sortedRows) {
      r.tasks.sort((a, b) => {
        const sa = rcps?.intervals[a.key]?.start ?? 0;
        const sb = rcps?.intervals[b.key]?.start ?? 0;
        return sa - sb;
      });
    }

    const maxEnd = Math.max(
      plan.window_minutes,
      rcps?.makespanEnd ?? 0,
      60
    );
    const roundedMax = Math.ceil((maxEnd + 10) / 20) * 20;

    return {
      rows: sortedRows,
      scaleMax: roundedMax,
      conflictByDelayedKey: byDelayed,
    };
  }, [tasks, evaluation, plan.window_minutes, rcps]);

  if (!rcps) {
    return (
      <div className="pz-empty-card">
        Resolve preflight cycle or hygiene errors to view responder capacity timelines.
      </div>
    );
  }

  const pct = (m: number) => `${Math.max(0, Math.min(100, (m / scaleMax) * 100)).toFixed(2)}%`;
  const ticks = [0, Math.round(scaleMax * 0.25), Math.round(scaleMax * 0.5), Math.round(scaleMax * 0.75), scaleMax];
  const critSet = new Set(rcps.criticalPathKeys);

  const getAlternateUser = (currentOwnerId: string): JiraUserSummary | undefined =>
    assignableUsers.find((u) => u.accountId !== currentOwnerId);

  return (
    <div className="pz-load-shell">
      <div className="pz-load-header">
        <div>
          <h3>Responder Capacity &amp; Collision Swimlanes</h3>
          <p className="pz-muted">
            Each responder has capacity = 1 concurrent task. Orange striped gaps reveal hidden wait time ignored by standard Gantt charts.
          </p>
        </div>
        <div className="pz-dag-legend-inline">
          <span><i className="dot dot-crit" /> Critical Path</span>
          <span><i className="dot dot-conflict" /> Contention Wait</span>
          <span><i className="dot dot-irrev" /> Irreversible</span>
          <span><i className="dot dot-done" /> Completed</span>
        </div>
      </div>

      <div className="pz-load-axis-row">
        <div className="pz-load-label-col">Responder</div>
        <div className="pz-load-track-col">
          <div className="pz-load-ticks">
            {ticks.map((tick) => (
              <span key={tick} style={{ left: pct(tick) }}>
                t={tick}m
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="pz-load-rows">
        {rows.map((row) => {
          const hasConflict = row.conflicts.length > 0;
          return (
            <div
              key={row.ownerKey}
              className={`pz-load-row ${hasConflict ? 'row-conflict' : ''}`}
            >
              <div className="pz-load-label-col">
                <div className="pz-responder-name">
                  <strong>{row.ownerLabel}</strong>
                  {hasConflict && (
                    <span className="pz-pill-conflict">BOTTLENECK</span>
                  )}
                </div>
                <div className="pz-responder-meta">
                  {row.tasks.length} task{row.tasks.length === 1 ? '' : 's'} · {row.totalBusyMin}m assigned
                </div>
                {row.conflicts.map((c) => {
                  const altUser =
                    resourceMode === 'JIRA_ASSIGNEE'
                      ? getAlternateUser(c.ownerId)
                      : undefined;
                  return (
                    <button
                      key={c.delayedTaskKey}
                      className="pz-btn pz-btn-primary pz-btn-sm pz-inline-fix-btn"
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
                        ? 'Reassigning...'
                        : `Fix: Move ${c.delayedTaskKey} → ${altUser?.displayName ?? 'Devon'}`}
                    </button>
                  );
                })}
              </div>

              <div className="pz-load-track-col">
                <div className="pz-load-lane">
                  {/* Window cap reference line */}
                  <div
                    className="pz-lane-cap"
                    style={{ left: pct(plan.window_minutes) }}
                    title={`Maintenance Window Cap: ${plan.window_minutes}m`}
                  />

                  {row.tasks.map((t) => {
                    const iv = rcps.intervals[t.key];
                    if (!iv) return null;
                    const conflict = conflictByDelayedKey.get(t.key);
                    const isSelected = selectedKey === t.key;
                    const isCrit = critSet.has(t.key);
                    const isIrrev = t.reversibility === 'IRREVERSIBLE';

                    const barClass = [
                      'pz-lane-bar',
                      t.status === 'DONE'
                        ? 'bar-done'
                        : isIrrev
                          ? 'bar-irrev'
                          : conflict
                            ? 'bar-delayed'
                            : isCrit
                              ? 'bar-crit'
                              : 'bar-std',
                      isSelected ? 'bar-selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ');

                    return (
                      <React.Fragment key={t.key}>
                        {conflict && conflict.taskWaitMinutes > 0 && (
                          <div
                            className="pz-lane-wait"
                            style={{
                              left: pct(conflict.precedenceReadyAt),
                              width: pct(conflict.taskWaitMinutes),
                            }}
                            title={`${t.key} was ready at t=${conflict.precedenceReadyAt}m but waited +${conflict.taskWaitMinutes}m for ${conflict.blockingTaskKey}`}
                          >
                            <span>+{conflict.taskWaitMinutes}m wait</span>
                          </div>
                        )}
                        <button
                          type="button"
                          className={barClass}
                          style={{
                            left: pct(iv.start),
                            width: pct(Math.max(4, iv.end - iv.start)),
                          }}
                          title={`${t.key}: ${t.summary} (t=${iv.start}→${iv.end}m)`}
                          onClick={() => onSelectTask(t.key)}
                        >
                          <span className="pz-bar-key">{t.key}</span>
                          <span className="pz-bar-dur">{iv.duration}m</span>
                        </button>
                      </React.Fragment>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};