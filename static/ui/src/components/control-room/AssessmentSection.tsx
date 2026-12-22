import React, { useState } from 'react';
import { GuideTopicId } from '../../content/userGuides';
import {
  BackendEvidenceReference,
  BackendEvidenceSourceType,
  BackendObservationValue,
  LoadedPlanBundle,
  OperationRecord,
} from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';
import { PnrTimelineBar } from '../PnrTimelineBar';
import { WhatIfSimulator } from '../WhatIfSimulator';
import {
  FeasibilityIcon,
  RecoverabilityIcon,
  SafetyIcon,
} from '../shell/BrandElements';
import { AssessmentBadge } from '../shell/StatusBadge';

interface Props {
  operation: OperationRecord;
  simBundle: LoadedPlanBundle | null;
  simTaskKey: string;
  simDelayMin: number;
  currentTimeMin: number;
  busyAction: string | null;
  onSelectSimTask: (key: string) => void;
  onSimulateSlip: (key: string, delayMin: number) => void;
  onCommitSlip: (key: string, delayMin: number) => void;
  onClearSim: () => void;
  onEvaluateCoreOperation?: () => Promise<void>;
  onRecordCoreObservation?: (payload: {
    sourceType: BackendEvidenceSourceType;
    sourceName: string;
    reference: BackendEvidenceReference;
    subject: string;
    value: BackendObservationValue;
    supersedesObservationId?: string | null;
  }) => Promise<boolean>;
  onRefreshBackend: () => void;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

export const AssessmentSection: React.FC<Props> = ({
  operation,
  simBundle,
  simTaskKey,
  simDelayMin,
  currentTimeMin,
  busyAction,
  onSelectSimTask,
  onSimulateSlip,
  onCommitSlip,
  onClearSim,
  onEvaluateCoreOperation,
  onRecordCoreObservation,
  onRefreshBackend,
  onOpenGuide,
}) => {
  const [expandedDims, setExpandedDims] = useState<Record<string, boolean>>({});
  const toggleExpand = (dim: string) =>
    setExpandedDims((prev) => ({ ...prev, [dim]: !prev[dim] }));

  const coreClaims = operation.coreBundle?.safetyConfig?.claims ?? [];
  const coreObservations = operation.coreBundle?.observations ?? [];

  const getLatestActiveObsIdFor = (
    subject: string,
    refType: BackendEvidenceReference['entityType'],
    refId: string
  ): string => {
    const superseded = new Set(
      coreObservations
        .map((o) => o.observation.supersedesObservationId)
        .filter((x): x is string => Boolean(x))
    );
    const match = coreObservations.find(
      (o) =>
        !superseded.has(o.id) &&
        o.observation.subject === subject &&
        o.observation.reference.entityType === refType &&
        o.observation.reference.entityId === refId
    );
    return match?.id ?? '';
  };

  const firstClaim = coreClaims[0];
  const [obsSubject, setObsSubject] = useState(firstClaim?.subject ?? '');
  const [obsKind, setObsKind] = useState<'BOOLEAN_TRUE' | 'BOOLEAN_FALSE' | 'UNKNOWN' | 'STRING'>(
    'UNKNOWN'
  );
  const [obsDetail, setObsDetail] = useState('');
  const [obsSourceType, setObsSourceType] = useState<BackendEvidenceSourceType>('HUMAN');
  const [obsSourceName, setObsSourceName] = useState('Field Operations Engineer');
  const [obsRefType, setObsRefType] = useState<BackendEvidenceReference['entityType']>(
    firstClaim?.reference.entityType ?? 'OPERATION'
  );
  const [obsRefId, setObsRefId] = useState(firstClaim?.reference.entityId ?? operation.id);
  const [obsSupersedes, setObsSupersedes] = useState(() =>
    firstClaim
      ? getLatestActiveObsIdFor(
          firstClaim.subject,
          firstClaim.reference.entityType,
          firstClaim.reference.entityId
        )
      : ''
  );

  React.useEffect(() => {
    const c = coreClaims[0];
    const nextSubject = c?.subject ?? '';
    const nextType = c?.reference.entityType ?? 'OPERATION';
    const nextId = c?.reference.entityId ?? operation.id;
    setObsSubject(nextSubject);
    setObsRefType(nextType);
    setObsRefId(nextId);
    setObsSupersedes(c ? getLatestActiveObsIdFor(nextSubject, nextType, nextId) : '');
  }, [operation.id]);

  const handleSelectClaimSubject = (subjectVal: string) => {
    setObsSubject(subjectVal);
    const matched = coreClaims.find((c) => c.subject === subjectVal);
    if (matched) {
      setObsRefType(matched.reference.entityType);
      setObsRefId(matched.reference.entityId);
      setObsSupersedes(
        getLatestActiveObsIdFor(
          matched.subject,
          matched.reference.entityType,
          matched.reference.entityId
        )
      );
    }
  };

  const { assessmentMeta } = operation;
  const activeBundle = simBundle ?? operation.cutoverBundle;
  const isCoreOp = operation.sourceKind === 'CORE_BACKEND';
  const latestDecision = operation.coreBundle?.latestDecision ?? null;

  const handleSubmitObservation = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onRecordCoreObservation || !obsSubject.trim()) return;
    let value: BackendObservationValue;
    if (obsKind === 'BOOLEAN_TRUE') value = { type: 'BOOLEAN', value: true };
    else if (obsKind === 'BOOLEAN_FALSE') value = { type: 'BOOLEAN', value: false };
    else if (obsKind === 'STRING') value = { type: 'STRING', value: obsDetail.trim() || 'Observed' };
    else {
      value = {
        type: 'UNKNOWN',
        reason: obsDetail.trim() || 'Validation evidence missing or unverified for current target',
      };
    }

    const ok = await onRecordCoreObservation({
      sourceType: obsSourceType,
      sourceName: obsSourceName.trim() || 'Field Engineer',
      reference: {
        entityType: obsRefType,
        entityId: obsRefId.trim() || operation.id,
      },
      subject: obsSubject.trim(),
      value,
      supersedesObservationId: obsSupersedes.trim() || null,
    });
    if (ok) {
      setObsDetail('');
      setObsSupersedes('');
    }
  };

  return (
    <div className="pz-page-stack">
      <section
        className={`pz-determination-banner status-${assessmentMeta.overallStatus.toLowerCase()}`}
      >
        <div className="pz-det-top">
          <div className="pz-det-left">
            <div className="pz-eyebrow pz-title-with-info">
              <span>
                {isCoreOp
                  ? 'DETERMINISTIC ASSURANCE ASSESSMENT'
                  : 'AUTHORITATIVE CUTOVER EVALUATION'}
              </span>
              <InfoGuideTrigger
                topicId="ASSESSMENT"
                label="Assessment"
                onOpenGuide={onOpenGuide}
              />
            </div>
            <div className="pz-det-badges">
              <AssessmentBadge status={assessmentMeta.overallStatus} />
              {latestDecision && (
                <span className="pz-meta-chip">Decision: {latestDecision.outcome}</span>
              )}
              <span className="pz-meta-chip">State Version: v{operation.stateVersion}</span>
              {isCoreOp && (
                <span className="pz-meta-chip">
                  {assessmentMeta.validForCurrentVersion ? 'Current' : 'Re-evaluation Needed'}
                </span>
              )}
              <span className="pz-meta-chip">
                Evaluated:{' '}
                {new Date(assessmentMeta.lastAssessedAt).toLocaleString([], {
                  month: 'short',
                  day: 'numeric',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </span>
            </div>
          </div>

          <button
            type="button"
            className="pz-btn pz-btn-primary pz-btn-sm"
            disabled={Boolean(busyAction)}
            onClick={() => {
              if (isCoreOp && onEvaluateCoreOperation) {
                void onEvaluateCoreOperation();
              } else {
                onRefreshBackend();
              }
            }}
          >
            {busyAction === 'loading' || busyAction === 'evaluate-core'
              ? 'Evaluating…'
              : isCoreOp
                ? 'Evaluate Operation'
                : 'Re-Evaluate from Backend'}
          </button>
        </div>

        <h3 className="pz-det-headline">{assessmentMeta.overallDetermination}</h3>
      </section>

      {isCoreOp && assessmentMeta.reassessmentRequired && (
        <div className="pz-warning-strip">
          <strong>Re-evaluation Required:</strong> Tasks, recovery configuration, safety rules, or lifecycle state changed after the last recorded assessment. Run <strong>Evaluate Operation</strong> to update Feasibility, Safety, Recoverability, and Decision.
        </div>
      )}

      {/* Three Independent Assessment Panels */}
      <section className="pz-assessment-grid">
        {assessmentMeta.dimensions.map((dim) => {
          const isOpen = Boolean(expandedDims[dim.dimension]);
          const question =
            dim.dimension === 'FEASIBILITY'
              ? 'Can this Operation be completed with available resources, schedule, and dependencies?'
              : dim.dimension === 'SAFETY'
                ? 'Can this Operation be executed within acceptable operational conditions and risk boundaries?'
                : 'Can this Operation be stopped, reversed, or recovered if something goes wrong?';

          return (
            <article
              key={dim.dimension}
              className={`pz-assess-panel status-${dim.status.toLowerCase()}`}
            >
              <div className="pz-assess-head">
                <div>
                  <span
                    className="pz-eyebrow"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    {dim.dimension === 'FEASIBILITY' && <FeasibilityIcon size={14} />}
                    {dim.dimension === 'SAFETY' && <SafetyIcon size={14} />}
                    {dim.dimension === 'RECOVERABILITY' && <RecoverabilityIcon size={14} />}
                    {dim.dimension}
                  </span>
                  <h4>{question}</h4>
                </div>
                <AssessmentBadge status={dim.status} />
              </div>

              <p className="pz-assess-headline">{dim.determinationHeadline}</p>

              {dim.uncertainties.length > 0 && (
                <div className="pz-warning-strip" style={{ marginBottom: 8 }}>
                  <strong>Evidence Uncertainty</strong>
                  <ul style={{ margin: '4px 0 0 18px' }}>
                    {dim.uncertainties.map((u) => (
                      <li key={u.id}>
                        <strong>{u.whatIsUnknown}</strong> — {u.howToReduce}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {dim.blockingConditions.length > 0 && (
                <div className="pz-assess-block-box">
                  <strong>Blocking Conditions</strong>
                  <ul>
                    {dim.blockingConditions.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </div>
              )}

              {dim.keyReasoning.length > 0 && (
                <div className="pz-assess-section">
                  <div className="pz-muted-label">Backend Reasoning &amp; Findings</div>
                  <ul className="pz-clean-ul">
                    {dim.keyReasoning.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </div>
              )}

              {dim.requiredActions.length > 0 && (
                <div className="pz-assess-section">
                  <div className="pz-muted-label">Required Actions</div>
                  <ul className="pz-clean-ul">
                    {dim.requiredActions.map((a, i) => (
                      <li key={i}>
                        <strong>{a}</strong>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <button
                type="button"
                className="pz-link-btn"
                onClick={() => toggleExpand(dim.dimension)}
              >
                {isOpen ? 'Hide details ▲' : 'Inspect details ▼'}
              </button>

              {isOpen && (
                <div className="pz-assess-expanded">
                  <div>
                    <div className="pz-muted-label">Assumptions / Mode</div>
                    {dim.assumptions.length === 0 ? (
                      <p className="pz-muted">None returned.</p>
                    ) : (
                      <ul className="pz-clean-ul">
                        {dim.assumptions.map((as, i) => (
                          <li key={i}>{as}</li>
                        ))}
                      </ul>
                    )}
                  </div>
                  <div>
                    <div className="pz-muted-label">Engine Note</div>
                    <p className="pz-muted">{dim.detailedReasoning}</p>
                  </div>
                </div>
              )}
            </article>
          );
        })}
      </section>

      {isCoreOp && (
        <div className="pz-cr-two-col">
          <section className="pz-panel">
            <div className="pz-panel-head">
              <h4>Claims &amp; Operational Observations ({coreObservations.length})</h4>
            </div>
            {coreClaims.length === 0 && coreObservations.length === 0 ? (
              <p className="pz-muted">
                No claims or observations recorded yet. Configure safety claims in Configuration &rsaquo; Operational Conditions or record an observation here.
              </p>
            ) : (
              <div className="pz-stack-sm">
                {coreClaims.map((claim) => {
                  const matchingObs = coreObservations.filter(
                    (o) => o.observation.subject === claim.subject
                  );
                  return (
                    <div key={claim.id} className="pz-panel-sub">
                      <div className="pz-panel-head">
                        <strong>{claim.statement}</strong>
                        <span className="pz-meta-chip">Subject: {claim.subject}</span>
                      </div>
                      {matchingObs.length === 0 ? (
                        <div className="pz-muted" style={{ fontSize: 12, marginTop: 4 }}>
                          No observations recorded for this subject yet.
                        </div>
                      ) : (
                        <ul className="pz-clean-ul" style={{ marginTop: 6 }}>
                          {matchingObs.map((rec) => (
                            <li key={rec.id} style={{ fontSize: 12 }}>
                              <code>{rec.id.slice(0, 14)}</code> · <strong>{rec.source.name}</strong> ({rec.source.type}):{' '}
                              {rec.observation.value.type === 'BOOLEAN'
                                ? rec.observation.value.value
                                  ? 'VERIFIED (true)'
                                  : 'FAILED (false)'
                                : rec.observation.value.type === 'UNKNOWN'
                                  ? `UNKNOWN — ${rec.observation.value.reason}`
                                  : rec.observation.value.type === 'NUMBER'
                                    ? `${rec.observation.value.value}`
                                    : rec.observation.value.value}
                              {rec.observation.supersedesObservationId && (
                                <span className="pz-muted">
                                  {' '}
                                  (supersedes {rec.observation.supersedesObservationId})
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {onRecordCoreObservation && (
            <section className="pz-panel">
              <div className="pz-panel-head">
                <h4>Record Field Observation or Signal</h4>
              </div>
              <p className="pz-muted" style={{ marginTop: 0 }}>
                Record verified validation evidence or flag unvalidated conditions (<code>UNKNOWN</code>). Recording an <code>UNKNOWN</code> observation immediately re-evaluates to <code>DEFER</code> and revokes active authorization without fabricating incompatibility.
              </p>
              <form className="pz-stack-sm" onSubmit={(e) => void handleSubmitObservation(e)}>
                <div className="pz-form-grid-2">
                  <label className="pz-field">
                    <span>Claim / Subject</span>
                    <input
                      type="text"
                      list={`claim-subjects-${operation.id}`}
                      placeholder="e.g. controller_hw_revision_validated"
                      value={obsSubject}
                      onChange={(e) => handleSelectClaimSubject(e.target.value)}
                      required
                    />
                    <datalist id={`claim-subjects-${operation.id}`}>
                      {coreClaims.map((c) => (
                        <option key={c.id} value={c.subject} />
                      ))}
                    </datalist>
                  </label>
                  <label className="pz-field">
                    <span>Observation Finding Type</span>
                    <select
                      value={obsKind}
                      onChange={(e) =>
                        setObsKind(
                          e.target.value as
                            | 'BOOLEAN_TRUE'
                            | 'BOOLEAN_FALSE'
                            | 'UNKNOWN'
                            | 'STRING'
                        )
                      }
                    >
                      <option value="UNKNOWN">UNKNOWN — Missing / Unvalidated Evidence</option>
                      <option value="BOOLEAN_TRUE">VERIFIED (BOOLEAN true)</option>
                      <option value="BOOLEAN_FALSE">FAILED (BOOLEAN false)</option>
                      <option value="STRING">STRING Observation</option>
                    </select>
                  </label>
                </div>

                {(obsKind === 'UNKNOWN' || obsKind === 'STRING') && (
                  <label className="pz-field">
                    <span>
                      {obsKind === 'UNKNOWN'
                        ? 'Observed Uncertainty Reason (recorded verbatim)'
                        : 'Observed String Value'}
                    </span>
                    <input
                      type="text"
                      placeholder={
                        obsKind === 'UNKNOWN'
                          ? 'e.g. Controller Group 2 has hardware revision Rev-C not covered by validated compatibility matrix'
                          : 'Observed value…'
                      }
                      value={obsDetail}
                      onChange={(e) => setObsDetail(e.target.value)}
                      required
                    />
                  </label>
                )}

                <div className="pz-form-grid-2">
                  <label className="pz-field">
                    <span>Source Provenance</span>
                    <select
                      value={obsSourceType}
                      onChange={(e) =>
                        setObsSourceType(e.target.value as BackendEvidenceSourceType)
                      }
                    >
                      <option value="HUMAN">Human Report</option>
                      <option value="CI_CD">CI/CD Pipeline</option>
                      <option value="MONITORING">Telemetry / Monitoring</option>
                      <option value="EXTERNAL_SYSTEM">External Lab System</option>
                    </select>
                  </label>
                  <label className="pz-field">
                    <span>Source / Observer Name</span>
                    <input
                      type="text"
                      value={obsSourceName}
                      onChange={(e) => setObsSourceName(e.target.value)}
                    />
                  </label>
                </div>

                <div className="pz-form-grid-2">
                  <label className="pz-field">
                    <span>Target Entity</span>
                    <select
                      value={obsRefType}
                      onChange={(e) => {
                        const nextType = e.target.value as BackendEvidenceReference['entityType'];
                        setObsRefType(nextType);
                        if (nextType === 'OPERATION') setObsRefId(operation.id);
                        else if (nextType === 'TASK') setObsRefId(operation.tasks[0]?.key ?? '');
                        else if (nextType === 'RECOVERY_PATH')
                          setObsRefId(operation.recoveryPosition.options[0]?.id ?? '');
                      }}
                    >
                      <option value="OPERATION">Operation</option>
                      <option value="TASK">Task / Stage</option>
                      <option value="RECOVERY_PATH">Recovery Path</option>
                    </select>
                  </label>
                  <label className="pz-field">
                    <span>Target Entity ID</span>
                    {obsRefType === 'TASK' ? (
                      <select
                        value={obsRefId}
                        onChange={(e) => setObsRefId(e.target.value)}
                      >
                        {operation.tasks.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.summary} ({t.key})
                          </option>
                        ))}
                      </select>
                    ) : obsRefType === 'RECOVERY_PATH' ? (
                      <select
                        value={obsRefId}
                        onChange={(e) => setObsRefId(e.target.value)}
                      >
                        {operation.recoveryPosition.options.map((rp) => (
                          <option key={rp.id} value={rp.id}>
                            {rp.name} ({rp.id})
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input type="text" value={operation.id} readOnly />
                    )}
                  </label>
                </div>

                <label className="pz-field">
                  <span>Supersedes Observation (auto-links latest active evidence if omitted)</span>
                  <select
                    value={obsSupersedes}
                    onChange={(e) => setObsSupersedes(e.target.value)}
                  >
                    <option value="">Auto-supersede latest matching active observation</option>
                    {coreObservations
                      .filter((o) => !obsSubject || o.observation.subject === obsSubject)
                      .map((o) => (
                        <option key={o.id} value={o.id}>
                          {o.id.slice(0, 16)} ({o.observation.subject} · {o.source.name})
                        </option>
                      ))}
                  </select>
                </label>

                <button
                  type="submit"
                  className="pz-btn pz-btn-primary pz-btn-sm"
                  disabled={Boolean(busyAction) || !obsSubject.trim()}
                >
                  {busyAction === 'record-observation'
                    ? 'Recording & Re-Evaluating…'
                    : 'Record Observation & Re-Evaluate'}
                </button>
              </form>
            </section>
          )}
        </div>
      )}

      {/* Preserved What-If Slip Simulator & Dual PNR Horizon for Cutover Plans */}
      {operation.cutoverBundle && activeBundle && (
        <section className="pz-stack-md">
          <PnrTimelineBar
            bundle={activeBundle}
            currentTimeMin={currentTimeMin}
            isSimulating={Boolean(simBundle)}
          />
          <WhatIfSimulator
            tasks={operation.cutoverBundle.tasks}
            baseline={operation.cutoverBundle}
            simulated={simBundle}
            simTaskKey={simTaskKey}
            simDelayMin={simDelayMin}
            busy={Boolean(busyAction)}
            onSelectTask={onSelectSimTask}
            onSimulate={onSimulateSlip}
            onCommitSlip={onCommitSlip}
            onClear={onClearSim}
          />
        </section>
      )}
    </div>
  );
};
