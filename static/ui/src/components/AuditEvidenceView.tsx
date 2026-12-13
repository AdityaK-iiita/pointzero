import React, { useEffect, useState } from 'react';
import { AuditReportResponse, CutoverTask } from '../types';

interface Props {
  planSlug: string;
  tasks: CutoverTask[];
  report: AuditReportResponse | null;
  busyAction: string | null;
  onRefreshVerify: () => void;
  onPostToJira: (issueKey: string) => Promise<void>;
  onOpenIssue: (issueKey: string) => void;
  onCopyMarkdown: (md: string) => void;
  onDownloadMarkdown: (md: string) => void;
}

export const AuditEvidenceView: React.FC<Props> = ({
  planSlug,
  tasks,
  report,
  busyAction,
  onRefreshVerify,
  onPostToJira,
  onOpenIssue,
  onCopyMarkdown,
  onDownloadMarkdown,
}) => {
  const [targetIssueKey, setTargetIssueKey] = useState<string>('');
  const [lastPostedKey, setLastPostedKey] = useState<string | null>(null);
  const [showRawMd, setShowRawMd] = useState<boolean>(false);

  // Default to the GO_LIVE or first forward task so 1-click posting works immediately
  useEffect(() => {
    if (!targetIssueKey && tasks.length > 0) {
      const preferred =
        tasks.find((t) => t.phase === 'GO_LIVE') ??
        tasks.find((t) => t.phase === 'CUTOVER') ??
        tasks[0];
      setTargetIssueKey(preferred.key);
    }
  }, [tasks, targetIssueKey]);

  if (!report) {
    return (
      <div className="pz-audit-wrap">
        <p className="pz-muted">Verifying cryptographic SHA-256 execution ledger…</p>
      </div>
    );
  }

  const { verification, markdown } = report;
  const orderedNewestFirst = [...verification.events].reverse();

  const handlePublish = async () => {
    if (!targetIssueKey) return;
    await onPostToJira(targetIssueKey);
    setLastPostedKey(targetIssueKey);
  };

  return (
    <div className="pz-audit-stack">
      {/* 1. Cryptographic Integrity Hero Card */}
      <div
        className={`pz-verify-card ${
          verification.valid ? 'verify-ok' : 'verify-fail'
        }`}
      >
        <div className="pz-verify-top">
          <div>
            <div className="pz-verify-badge-row">
              <span
                className={`pz-badge ${
                  verification.valid ? 'tone-success' : 'tone-danger'
                }`}
              >
                {verification.valid
                  ? `SHA-256 CHAIN VERIFIED (${verification.verifiedCount}/${verification.totalEvents} INTACT)`
                  : `INTEGRITY MISMATCH AT ${verification.brokenAtEventId}`}
              </span>
              <span className="pz-meta-chip">Plan: {planSlug}</span>
            </div>
            <div className="pz-hash-head">
              Chain Head: <code>{verification.chainHead}</code>
            </div>
          </div>

          <div className="pz-btn-group">
            <button
              className="pz-btn"
              disabled={Boolean(busyAction)}
              onClick={onRefreshVerify}
            >
              {busyAction === 'export' ? 'Verifying...' : 'Re-Verify Chain'}
            </button>
            <button
              className="pz-btn"
              onClick={() => onCopyMarkdown(markdown)}
            >
              Copy Markdown
            </button>
            <button
              className="pz-btn pz-btn-primary"
              onClick={() => onDownloadMarkdown(markdown)}
            >
              Download .md
            </button>
          </div>
        </div>
      </div>

      {/* 2. Close the Loop Inside Jira: Publish Signed Brief to Issue Comment */}
      <div className="pz-publish-card">
        <div className="pz-publish-info">
          <h4>Publish Signed Go/No-Go or Abort Brief to Jira</h4>
          <p className="pz-muted">
            Posts a native Atlassian status panel with live Window, RTO, Dual PNR, and verified SHA-256 hash directly into the selected Jira ticket's comments.
          </p>
        </div>

        <div className="pz-publish-controls">
          <select
            value={targetIssueKey}
            onChange={(e) => setTargetIssueKey(e.target.value)}
            aria-label="Target Jira Issue"
          >
            {tasks.map((t) => (
              <option key={t.key} value={t.key}>
                {t.key} — {t.summary.slice(0, 42)}
              </option>
            ))}
          </select>

          <button
            className="pz-btn pz-btn-primary"
            disabled={!targetIssueKey || Boolean(busyAction)}
            onClick={handlePublish}
          >
            {busyAction === 'post-jira'
              ? 'Posting to Jira...'
              : 'Post Signed Brief to Jira Comment'}
          </button>

          {lastPostedKey && (
            <button
              type="button"
              className="pz-link-btn"
              onClick={() => onOpenIssue(lastPostedKey)}
            >
              View Comment on {lastPostedKey} ↗
            </button>
          )}
        </div>
      </div>

      {/* 3. Visual Hash-Linked Event Ledger */}
      <div className="pz-ledger-card">
        <div className="pz-ledger-head">
          <h3>Tamper-Evident Execution Ledger ({verification.totalEvents} Events)</h3>
          <button
            type="button"
            className="pz-link-btn"
            onClick={() => setShowRawMd((v) => !v)}
          >
            {showRawMd ? 'Show Visual Hash Ledger' : 'Inspect Raw Markdown'}
          </button>
        </div>

        {showRawMd ? (
          <pre className="pz-audit-pre">{markdown}</pre>
        ) : orderedNewestFirst.length === 0 ? (
          <p className="pz-muted">No execution events recorded yet.</p>
        ) : (
          <div className="pz-ledger-list">
            {orderedNewestFirst.map((ev) => {
              let prettyPayload = ev.payload_json;
              try {
                const parsed = JSON.parse(ev.payload_json);
                prettyPayload = Object.entries(parsed)
                  .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`)
                  .join(' · ');
              } catch {
                // keep raw string
              }

              return (
                <div
                  key={ev.id}
                  className={`pz-ledger-item ${ev.valid ? '' : 'ledger-broken'}`}
                >
                  <div className="pz-ledger-row-top">
                    <div className="pz-ledger-left">
                      <span className={`pz-check-pill ${ev.valid ? 'ok' : 'fail'}`}>
                        {ev.valid ? '✓ VERIFIED' : '✕ BROKEN'}
                      </span>
                      <strong className="pz-event-type">{ev.event_type}</strong>
                      {ev.issue_key && (
                        <button
                          type="button"
                          className="pz-link-btn"
                          onClick={() => onOpenIssue(ev.issue_key!)}
                        >
                          {ev.issue_key} ↗
                        </button>
                      )}
                      <span className="pz-meta-chip">t={ev.sim_minute_offset}m</span>
                    </div>
                    <span className="pz-muted" style={{ fontSize: 11 }}>
                      {new Date(ev.created_at_ms).toLocaleTimeString()}
                    </span>
                  </div>

                  {prettyPayload && (
                    <div className="pz-ledger-payload">{prettyPayload}</div>
                  )}

                  <div className="pz-hash-link-row">
                    <span>
                      prev: <code>{ev.prev_hash === 'GENESIS' ? 'GENESIS' : ev.prev_hash.slice(0, 14)}</code>
                    </span>
                    <span className="pz-muted">→</span>
                    <span>
                      hash: <code>{ev.entry_hash.slice(0, 18)}…</code>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
};