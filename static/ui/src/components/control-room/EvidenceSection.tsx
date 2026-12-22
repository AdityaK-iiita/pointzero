import React, { useState } from 'react';
import { GuideTopicId } from '../../content/userGuides';
import {
  AuditReportResponse,
  CoreAuditReportResponse,
  EvidenceRecord,
  OperationRecord,
} from '../../types';
import { AuditEvidenceView } from '../AuditEvidenceView';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';
import { ProvenanceBadge } from '../shell/StatusBadge';

interface Props {
  operation: OperationRecord;
  auditReport: AuditReportResponse | null;
  coreAuditReport?: CoreAuditReportResponse | null;
  busyAction: string | null;
  onRefreshVerify: () => void;
  onRefreshCoreVerify?: () => void;
  onRefreshCoreHistory?: () => void;
  onPostToJira: (issueKey: string) => Promise<void>;
  onOpenIssue: (issueKey: string) => void;
  onCopyMarkdown: (md: string) => void;
  onDownloadMarkdown: (md: string) => void;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

const CATEGORIES: Array<{
  id: 'ALL' | EvidenceRecord['category'];
  label: string;
}> = [
  { id: 'ALL', label: 'All Records' },
  { id: 'CONFIGURATION_HISTORY', label: '1. Configuration History' },
  { id: 'ASSESSMENT_EVIDENCE', label: '2. Assessment Evidence' },
  { id: 'DECISION_RECORD', label: '3. Decision / Transition Records' },
  { id: 'EXECUTION_HISTORY', label: '4. Execution History' },
];

export const EvidenceSection: React.FC<Props> = ({
  operation,
  auditReport,
  coreAuditReport,
  busyAction,
  onRefreshVerify,
  onRefreshCoreVerify,
  onRefreshCoreHistory,
  onPostToJira,
  onOpenIssue,
  onCopyMarkdown,
  onDownloadMarkdown,
  onOpenGuide,
}) => {
  const [cat, setCat] = useState<'ALL' | EvidenceRecord['category']>('ALL');

  const filtered =
    cat === 'ALL'
      ? operation.evidence
      : operation.evidence.filter((e) => e.category === cat);

  const effectiveAudit = auditReport ?? operation.cutoverAudit ?? null;
  const coreVerification =
    coreAuditReport?.verification ?? operation.coreBundle?.ledgerVerification ?? null;
  const isCoreOp = operation.sourceKind === 'CORE_BACKEND';
  const observedCount = operation.evidence.filter(
    (e) => e.provenance === 'SYSTEM_OBSERVED'
  ).length;
  const humanCount = operation.evidence.filter(
    (e) => e.provenance === 'HUMAN_REPORTED'
  ).length;
  const inferredCount = operation.evidence.filter(
    (e) => e.provenance === 'INFERRED'
  ).length;

  return (
    <div className="pz-page-stack">
      <div className="pz-kpi-strip-4">
        <div className="pz-kpi-strip-cell">
          <span className="pz-sev-cell-lbl">Total Records</span>
          <span className="pz-kpi-strip-num">
            {String(operation.evidence.length).padStart(2, '0')}
          </span>
        </div>
        <div className="pz-kpi-strip-cell">
          <span className="pz-sev-cell-lbl">System-Verified</span>
          <span className="pz-kpi-strip-num">{String(observedCount).padStart(2, '0')}</span>
        </div>
        <div className="pz-kpi-strip-cell">
          <span className="pz-sev-cell-lbl">Human-Reported</span>
          <span className="pz-kpi-strip-num">{String(humanCount).padStart(2, '0')}</span>
        </div>
        <div className="pz-kpi-strip-cell">
          <span className="pz-sev-cell-lbl">Inferred</span>
          <span className="pz-kpi-strip-num">{String(inferredCount).padStart(2, '0')}</span>
        </div>
      </div>

      <section className="pz-panel">
        <div className="pz-panel-head">
          <div>
            <h4 className="pz-title-with-info">
              <span className="pz-sec-index">01</span>
              <span>
                {isCoreOp
                  ? 'Operation Transition & Aggregate History'
                  : 'Backend Execution & Audit Records'}
              </span>
              <InfoGuideTrigger
                topicId="EVIDENCE"
                label="Evidence"
                onOpenGuide={onOpenGuide}
              />
            </h4>
            <p className="pz-muted">
              Rendered verbatim from authoritative Forge SQL records. Provenance separates
              system-verified records from human-reported updates and inferred items.
            </p>
          </div>
          {isCoreOp && onRefreshCoreHistory && (
            <button
              type="button"
              className="pz-btn pz-btn-sm"
              disabled={Boolean(busyAction)}
              onClick={onRefreshCoreHistory}
            >
              {busyAction === 'load-core-history' ? 'Refreshing…' : 'Refresh History'}
            </button>
          )}
        </div>

        <div className="pz-chip-bar" style={{ marginBottom: 14 }}>
          {CATEGORIES.map((c) => (
            <button
              key={c.id}
              type="button"
              className={`pz-chip-btn ${cat === c.id ? 'is-active' : ''}`}
              onClick={() => setCat(c.id)}
            >
              {c.label} (
              {c.id === 'ALL'
                ? operation.evidence.length
                : operation.evidence.filter((e) => e.category === c.id).length}
              )
            </button>
          ))}
        </div>

        {filtered.length === 0 ? (
          <div className="pz-empty-card">
            No persisted records returned for this category.
          </div>
        ) : (
          <div className="pz-evidence-list">
            {filtered.map((ev) => (
              <div key={ev.id} className="pz-evidence-item">
                <div className="pz-ev-top">
                  <div className="pz-ev-badges">
                    <span className="pz-meta-chip">{ev.category.replace('_', ' ')}</span>
                    <ProvenanceBadge provenance={ev.provenance} />
                    <span className="pz-version-chip">v{ev.operationVersion}</span>
                  </div>
                  <span className="pz-mono-num" style={{ fontSize: 11.5 }}>
                    {new Date(ev.timestamp).toLocaleString()}
                  </span>
                </div>
                <h5>{ev.title}</h5>
                <p className="pz-muted">{ev.detail}</p>
                <div className="pz-ev-foot">
                  <span>
                    Source: <strong>{ev.source}</strong>
                  </span>
                  <span>
                    Actor: <strong>{ev.actor}</strong>
                  </span>
                  <span>
                    Entity: <code>{ev.linkedEntity}</code>
                  </span>
                  {ev.hashSnippet && (
                    <span>
                      Hash: <code>{ev.hashSnippet}…</code>
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {isCoreOp && (
        <section className="pz-panel">
          <div className="pz-panel-head">
            <div>
              <h4>Tamper-Evident Assurance Ledger (SHA-256)</h4>
              <p className="pz-muted">
                Every creation, configuration, safety rule, observation, decision, authorization, and recovery event is hash-chained.
              </p>
            </div>
            <div className="pz-btn-group">
              {onRefreshCoreVerify && (
                <button
                  type="button"
                  className="pz-btn pz-btn-sm pz-btn-primary"
                  disabled={Boolean(busyAction)}
                  onClick={onRefreshCoreVerify}
                >
                  {busyAction === 'export-core' ? 'Verifying Chain…' : 'Verify Chain & Generate Report'}
                </button>
              )}
              {coreAuditReport && (
                <>
                  <button
                    type="button"
                    className="pz-btn pz-btn-sm"
                    onClick={() => onCopyMarkdown(coreAuditReport.markdown)}
                  >
                    Copy Markdown
                  </button>
                  <button
                    type="button"
                    className="pz-btn pz-btn-sm"
                    onClick={() => onDownloadMarkdown(coreAuditReport.markdown)}
                  >
                    Download .md
                  </button>
                </>
              )}
            </div>
          </div>

          {coreVerification ? (
            <div className="pz-kv-strip">
              <span>
                Integrity:{' '}
                <strong className={coreVerification.valid ? 'text-success' : 'text-danger'}>
                  {coreVerification.valid ? 'VERIFIED' : 'INTEGRITY ALERT'}
                </strong>{' '}
                ({coreVerification.verifiedCount}/{coreVerification.totalEvents} events)
              </span>
              <span>
                Chain Head: <code>{coreVerification.chainHead.slice(0, 18)}…</code>
              </span>
            </div>
          ) : (
            <div className="pz-empty-card">
              Click <strong>Verify Chain &amp; Generate Report</strong> to compute full cryptographic verification.
            </div>
          )}
        </section>
      )}

      {operation.cutoverBundle && (
        <AuditEvidenceView
          planSlug={operation.cutoverBundle.plan.plan_slug}
          tasks={operation.cutoverBundle.tasks}
          report={effectiveAudit}
          busyAction={busyAction}
          onRefreshVerify={onRefreshVerify}
          onPostToJira={onPostToJira}
          onOpenIssue={onOpenIssue}
          onCopyMarkdown={onCopyMarkdown}
          onDownloadMarkdown={onDownloadMarkdown}
        />
      )}
    </div>
  );
};
