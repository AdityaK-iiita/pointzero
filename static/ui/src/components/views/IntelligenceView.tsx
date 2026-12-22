import React, { useMemo } from 'react';
import { GuideTopicId } from '../../content/userGuides';
import {
  ControlRoomSection,
  OperationRecord,
} from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';

interface Props {
  operations: OperationRecord[];
  onOpenOperation: (operationId: string, section?: ControlRoomSection) => void;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

export const IntelligenceView: React.FC<Props> = ({
  operations,
  onOpenOperation,
  onOpenGuide,
}) => {
  // Strictly derived from real backend operations & cutover evaluations currently loaded.
  const observedBottlenecks = useMemo(() => {
    const items: Array<{
      id: string;
      opId: string;
      opCode: string;
      opName: string;
      detail: string;
    }> = [];
    for (const op of operations) {
      const conflicts = op.cutoverBundle?.evaluation.resourceConflicts ?? [];
      for (const c of conflicts) {
        items.push({
          id: `${op.id}-${c.delayedTaskKey}`,
          opId: op.id,
          opCode: op.code,
          opName: op.name,
          detail: `${c.ownerName ?? c.ownerId} assigned to ${c.blockingTaskKey} and ${c.delayedTaskKey} (+${c.taskWaitMinutes}m wait, +${c.makespanImpactMinutes}m makespan impact).`,
        });
      }
    }
    return items;
  }, [operations]);

  const durationRows = useMemo(() => {
    const rows: Array<{
      opId: string;
      opCode: string;
      taskKey: string;
      summary: string;
      planned: number;
      actual: number | null;
      slip: number;
    }> = [];
    for (const op of operations) {
      for (const t of op.tasks) {
        if (t.actualMinutes != null || (t.reportedSlipMinutes ?? 0) > 0) {
          rows.push({
            opId: op.id,
            opCode: op.code,
            taskKey: t.key,
            summary: t.summary,
            planned: t.plannedMinutes,
            actual: t.actualMinutes ?? null,
            slip: t.reportedSlipMinutes ?? 0,
          });
        }
      }
    }
    return rows;
  }, [operations]);

  const hasEnoughCrossOpHistory = operations.length >= 3 && durationRows.length >= 3;

  return (
    <div className="pz-page-stack">
      <div className="pz-page-header">
        <div>
          <h1 className="pz-display-h1">
            <span>Intelligence</span>
            <InfoGuideTrigger
              topicId="INTELLIGENCE"
              label="Intelligence"
              onOpenGuide={onOpenGuide}
            />
          </h1>
          <p className="pz-display-sub">
            Observed bottlenecks, execution variance, safety blockers, and recovery coverage across loaded operations.
          </p>
        </div>
      </div>

      <div className="pz-callout-info">
        <strong>Observed Data Scope:</strong> Analyzing{' '}
        <strong>{operations.length}</strong> operation{operations.length === 1 ? '' : 's'}.{' '}
        {!hasEnoughCrossOpHistory &&
          'Showing directly observed findings from current records without speculative trend extrapolation.'}
      </div>

      {/* 01 Observed Responder Bottlenecks */}
      <section className="pz-panel">
        <div className="pz-panel-head">
          <div>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="pz-sec-index">01</span>
              <span>Observed Responder Bottlenecks</span>
            </h4>
            <p className="pz-muted">
              Schedule contentions detected across cutover schedules where a single responder blocks parallel steps.
            </p>
          </div>
          <span className="pz-prov-tag observed">SYSTEM-VERIFIED</span>
        </div>

        {observedBottlenecks.length === 0 ? (
          <div className="pz-empty-card">
            No responder bottlenecks detected across currently loaded Cutover Plans.
          </div>
        ) : (
          <div className="pz-list-clean">
            {observedBottlenecks.map((b) => (
              <div key={b.id} className="pz-list-row">
                <div>
                  <span className="pz-mono-code">{b.opCode}</span> <strong>{b.opName}</strong>
                  <div className="pz-muted" style={{ fontSize: 12, marginTop: 2 }}>
                    {b.detail}
                  </div>
                </div>
                <button
                  type="button"
                  className="pz-btn pz-btn-sm"
                  onClick={() => onOpenOperation(b.opId, 'EXECUTION')}
                >
                  Inspect Execution →
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 02 Execution Performance (Planned vs Actuals) */}
      <section className="pz-panel">
        <div className="pz-panel-head">
          <div>
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="pz-sec-index">02</span>
              <span>Execution Performance (Actuals &amp; Slips)</span>
            </h4>
            <p className="pz-muted">
              Planned vs. actual durations and reported slips from completed or active steps.
            </p>
          </div>
          <span className="pz-tag pz-tag-info">OBSERVED FACTS</span>
        </div>

        {durationRows.length === 0 ? (
          <div className="pz-empty-card">
            Insufficient historical actuals: no completed tasks with actual timings or reported slips in the loaded records.
          </div>
        ) : (
          <table className="pz-eng-table">
            <thead>
              <tr>
                <th>Plan</th>
                <th>Jira Task</th>
                <th>Planned</th>
                <th>Actual / Slip</th>
                <th>Variance</th>
              </tr>
            </thead>
            <tbody>
              {durationRows.map((r) => {
                const effActual = r.actual ?? r.planned + r.slip;
                const diff = effActual - r.planned;
                return (
                  <tr key={`${r.opId}-${r.taskKey}`}>
                    <td>
                      <button
                        type="button"
                        className="pz-link-btn"
                        onClick={() => onOpenOperation(r.opId, 'EXECUTION')}
                      >
                        {r.opCode}
                      </button>
                    </td>
                    <td>
                      <code>{r.taskKey}</code> — {r.summary}
                    </td>
                    <td className="pz-mono-num">{r.planned}m</td>
                    <td className="pz-mono-num">
                      {r.actual != null ? `${r.actual}m actual` : `+${r.slip}m slip`}
                    </td>
                    <td>
                      <span className={diff > 0 ? 'text-danger' : 'text-success'}>
                        {diff > 0 ? `+${diff}m` : `${diff}m`}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      {/* 03 & 04 Observed Risk Patterns & Recovery Coverage */}
      <div className="pz-two-col-overview">
        <section className="pz-panel">
          <div className="pz-panel-head">
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="pz-sec-index">03</span>
              <span>Operational Risk Patterns</span>
            </h4>
            <span className="pz-tag pz-tag-info">OBSERVED</span>
          </div>
          {operations.length === 0 ? (
            <div className="pz-empty-card">
              Load or create Operations to analyze recurring safety, feasibility, and evidence uncertainty patterns.
            </div>
          ) : (
            <div className="pz-stack-sm">
              {operations
                .filter((op) => op.interventions.length > 0 || op.missingInformation.length > 0)
                .slice(0, 6)
                .map((op) => (
                  <div key={op.id} className="pz-panel-sub">
                    <div className="pz-panel-head">
                      <button
                        type="button"
                        className="pz-link-btn"
                        onClick={() => onOpenOperation(op.id, 'ASSESSMENT')}
                      >
                        <strong>{op.code}</strong> — {op.name}
                      </button>
                      <span className="pz-meta-chip">{op.assessmentMeta.overallStatus}</span>
                    </div>
                    <div className="pz-muted" style={{ fontSize: 12 }}>
                      {op.mostImportantConcern ?? op.missingInformation[0] ?? 'Operational attention advised.'}
                    </div>
                  </div>
                ))}
              {operations.every((op) => op.interventions.length === 0 && op.missingInformation.length === 0) && (
                <div className="pz-nominal-strip">
                  No unresolved operational risk patterns detected across {operations.length} loaded Operation(s).
                </div>
              )}
            </div>
          )}
        </section>

        <section className="pz-panel">
          <div className="pz-panel-head">
            <h4 style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span className="pz-sec-index">04</span>
              <span>Recovery Preparedness Across Operations</span>
            </h4>
            <span className="pz-tag pz-tag-info">OBSERVED</span>
          </div>
          {operations.length === 0 ? (
            <div className="pz-empty-card">
              Load or create Operations to inspect configured recovery paths and recoverability status.
            </div>
          ) : (
            <div className="pz-stack-sm">
              {operations.slice(0, 6).map((op) => {
                const recDim = op.assessmentMeta.dimensions.find(
                  (d) => d.dimension === 'RECOVERABILITY'
                );
                return (
                  <div key={op.id} className="pz-panel-sub">
                    <div className="pz-panel-head">
                      <button
                        type="button"
                        className="pz-link-btn"
                        onClick={() => onOpenOperation(op.id, 'RECOVERY')}
                      >
                        <strong>{op.code}</strong> — {op.name}
                      </button>
                      <span className="pz-meta-chip">{recDim?.status ?? 'UNKNOWN'}</span>
                    </div>
                    <div className="pz-muted" style={{ fontSize: 12 }}>
                      {op.recoveryPosition.options.length} recovery path(s) · {op.recoveryPosition.viabilitySummary}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
