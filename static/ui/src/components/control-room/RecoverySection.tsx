import React from 'react';
import { GuideTopicId } from '../../content/userGuides';
import { OperationRecord } from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';
import { PnrTimelineBar } from '../PnrTimelineBar';
import { AssessmentBadge } from '../shell/StatusBadge';

interface Props {
  operation: OperationRecord;
  currentTimeMin: number;
  busyAction: string | null;
  onTriggerAbortRollback?: () => void;
  onExecuteCoreRecoveryPath?: (
    recoveryPathId: string,
    expectedStateVersion: number,
    reason: string
  ) => Promise<void>;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

export const RecoverySection: React.FC<Props> = ({
  operation,
  currentTimeMin,
  busyAction,
  onTriggerAbortRollback,
  onExecuteCoreRecoveryPath,
  onOpenGuide,
}) => {
  const [recoveryReason, setRecoveryReason] = React.useState<Record<string, string>>({});
  const { recoveryPosition, cutoverBundle } = operation;
  const rb = cutoverBundle?.evaluation.rollback;
  const isCoreOp = operation.sourceKind === 'CORE_BACKEND';
  const canEnterRecovering =
    operation.lifecycle === 'IN_PROGRESS' || operation.lifecycle === 'PAUSED';

  return (
    <div className="pz-page-stack">
      <section className="pz-recovery-hero">
        <div>
          <div className="pz-eyebrow pz-title-with-info">
            <span>
              {isCoreOp ? `CORE OPERATION v${operation.stateVersion}` : 'RECOVERY WORKSPACE · DUAL PNR ROLLBACK'}
            </span>
            <InfoGuideTrigger
              topicId="RECOVERY"
              label="Recovery"
              onOpenGuide={onOpenGuide}
            />
          </div>
          <h3>{recoveryPosition.currentPosition}</h3>
          <p>{recoveryPosition.viabilitySummary}</p>
        </div>
        <div className="pz-pnr-box">
          <div className="pz-muted-label">Point-of-No-Return Status (Backend Computed)</div>
          <p>{recoveryPosition.pnrAwareness}</p>
          {recoveryPosition.narrowingWindowWarning && (
            <div className="pz-warning-strip">
              <strong>Narrowing Window Alert:</strong>{' '}
              {recoveryPosition.narrowingWindowWarning}
            </div>
          )}
        </div>
      </section>

      {cutoverBundle && (
        <PnrTimelineBar
          bundle={cutoverBundle}
          currentTimeMin={currentTimeMin}
          isSimulating={false}
        />
      )}

      {isCoreOp ? (
        <section className="pz-section-block">
          <div className="pz-section-head">
            <div>
              <h4>Configured Recovery Paths</h4>
              <p className="pz-muted">
                Persisted recovery procedures, prerequisites, and timing boundaries evaluated deterministically against operation state.
              </p>
            </div>
          </div>

          {recoveryPosition.options.length === 0 ? (
            <div className="pz-empty-card">
              No recovery paths configured in this Core Operation's aggregate. Add paths in Configuration &gt; Recovery Design.
            </div>
          ) : (
            <div className="pz-recovery-grid">
              {recoveryPosition.options.map((opt) => (
                <article key={opt.id} className="pz-recovery-card">
                  <div className="pz-rec-head">
                    <div>
                      <span className="pz-mono-code">{opt.id}</span>
                      <span className="pz-pill pz-pill-purple">{opt.reversibilityClass}</span>
                    </div>
                    <span className="pz-meta-chip">
                      Est {opt.estimatedDurationMin}m / Max {opt.maxAllowedDurationMin}m
                    </span>
                  </div>
                  <h4>{opt.name}</h4>
                  <p className="pz-muted">{opt.pnrCondition}</p>

                  {opt.prerequisites.length > 0 && (
                    <div className="pz-rec-sub">
                      <div className="pz-muted-label">Recovery Prerequisites</div>
                      {opt.prerequisites.map((pre) => (
                        <div key={pre.id} className="pz-pre-row">
                          <div>
                            <strong>{pre.label}</strong>
                            <div className="pz-muted" style={{ fontSize: 11.5 }}>
                              {pre.evidenceNote}
                            </div>
                          </div>
                          <AssessmentBadge status={pre.status} />
                        </div>
                      ))}
                    </div>
                  )}

                  {opt.consequences.length > 0 && (
                    <div>
                      <div className="pz-muted-label">Acceptable State Criteria</div>
                      <ul className="pz-clean-ul">
                        {opt.consequences.map((c, idx) => (
                          <li key={idx}>{c}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {onExecuteCoreRecoveryPath && (
                    <div className="pz-stack-sm" style={{ marginTop: 10 }}>
                      {!canEnterRecovering ? (
                        <div className="pz-muted" style={{ fontSize: 12 }}>
                          Recovery execution activates when Operation is{' '}
                          <code>IN_PROGRESS</code> or <code>PAUSED</code> (currently{' '}
                          <code>{operation.lifecycle}</code>).
                        </div>
                      ) : (
                        <div className="pz-composer-row">
                          <input
                            type="text"
                            placeholder="Recovery activation reason (required)…"
                            value={recoveryReason[opt.id] ?? ''}
                            onChange={(e) =>
                              setRecoveryReason((prev) => ({
                                ...prev,
                                [opt.id]: e.target.value,
                              }))
                            }
                            style={{ flex: 1 }}
                          />
                          <button
                            type="button"
                            className="pz-btn pz-btn-danger pz-btn-sm"
                            disabled={
                              Boolean(busyAction) ||
                              opt.viability === 'UNAVAILABLE' ||
                              !(recoveryReason[opt.id] ?? '').trim()
                            }
                            onClick={async () => {
                              const reason = (recoveryReason[opt.id] ?? '').trim();
                              if (!reason) return;
                              await onExecuteCoreRecoveryPath(
                                opt.id,
                                operation.stateVersion,
                                reason
                              );
                              setRecoveryReason((prev) => ({ ...prev, [opt.id]: '' }));
                            }}
                          >
                            {busyAction === `recover-core-${opt.id}`
                              ? 'Activating…'
                              : 'Activate Recovery Path'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                </article>
              ))}
            </div>
          )}
        </section>
      ) : (
        <section className="pz-panel">
          <div className="pz-panel-head">
            <div>
              <h4>Abort &amp; Rollback Guardrail Control</h4>
              <p className="pz-muted">
                Switches schedule status to <code>ROLLBACK_ACTIVE</code> and logs a tamper-evident audit event. Requires explicit confirmation phrase and reason.
              </p>
            </div>
          </div>

          {!rb ? (
            <div className="pz-empty-card">
              Rollback analysis unavailable until preflight cycle or hygiene errors are resolved.
            </div>
          ) : (
            <div className="pz-stack-sm">
              <div className="pz-kv-strip">
                <span>
                  Structural PNR Crossed:{' '}
                  <strong>{rb.structuralPnrCrossed ? 'YES (LOCKED)' : 'NO'}</strong>
                </span>
                <span>
                  Active Rollback Scope:{' '}
                  <code>{rb.activeRollbackKeys.join(' → ') || 'None triggered yet'}</code>
                </span>
                <span>
                  Rollback Duration: <strong>{rb.rollbackDuration}m</strong>
                </span>
                <span>
                  Effective Temporal PNR:{' '}
                  <strong>
                    {rb.effectivePnrDeadline !== null ? `t=${rb.effectivePnrDeadline}m` : 'N/A'}
                  </strong>
                </span>
              </div>

              {onTriggerAbortRollback && (
                <div>
                  <button
                    type="button"
                    className="pz-btn pz-btn-danger"
                    disabled={Boolean(busyAction) || rb.structuralPnrCrossed}
                    onClick={onTriggerAbortRollback}
                  >
                    {rb.structuralPnrCrossed
                      ? 'Structural PNR Crossed — Rollback Locked'
                      : 'Trigger Guarded Abort & Rollback…'}
                  </button>
                </div>
              )}
            </div>
          )}
        </section>
      )}
    </div>
  );
};
