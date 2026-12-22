import React, { useEffect, useState } from 'react';
import { GuideTopicId } from '../../content/userGuides';
import { pointzeroApi } from '../../services/pointzeroApi';
import {
  ApproverAuditEvent,
  AuthorityOperationStatusResponse,
  AuthorityStatusResponse,
  BackendApprover,
  JiraUserSummary,
} from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';

interface Props {
  forgeAvailable: boolean;
  selectedProject: string;
  assignableUsers?: JiraUserSummary[];
  onToast: (msg: string) => void;
  onAuthorityUpdated?: () => void;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

type AdminSection = 'AUTHORITY' | 'POLICIES' | 'INTEGRATIONS' | 'ORG_SETTINGS';

interface TrackedAuthorityOp {
  operationId: string;
  kind: 'GRANT' | 'REVOCATION' | 'LEGACY_MIGRATION';
  targetAccountId: string;
  reason: string;
  status: 'QUEUED' | 'APPLIED' | 'REJECTED';
  failureReason: string | null;
  updatedAtMs: number;
}

export const AdministrationView: React.FC<Props> = ({
  forgeAvailable,
  selectedProject,
  assignableUsers = [],
  onToast,
  onAuthorityUpdated,
  onOpenGuide,
}) => {
  const [section, setSection] = useState<AdminSection>('AUTHORITY');

  // Real Backend Operational Authority State
  const [authorityStatus, setAuthorityStatus] = useState<AuthorityStatusResponse | null>(null);
  const [approvers, setApprovers] = useState<BackendApprover[]>([]);
  const [auditEvents, setAuditEvents] = useState<ApproverAuditEvent[]>([]);
  const [currentActorId, setCurrentActorId] = useState<string>('');
  const [authLoading, setAuthLoading] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [grantTarget, setGrantTarget] = useState('');
  const [grantReason, setGrantReason] = useState('');
  const [revokeTarget, setRevokeTarget] = useState('');
  const [revokeReason, setRevokeReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [trackedOps, setTrackedOps] = useState<TrackedAuthorityOp[]>([]);
  const [manualOpId, setManualOpId] = useState('');
  const [manualOpResult, setManualOpResult] =
    useState<AuthorityOperationStatusResponse | null>(null);

  const loadApprovers = async () => {
    if (!forgeAvailable) {
      setAuthError('Atlassian Forge host is required to load installation approvers.');
      return;
    }

    setAuthLoading(true);
    setAuthError(null);
    try {
      const status = await pointzeroApi.getAuthorityStatus();
      setAuthorityStatus(status);
      setCurrentActorId(status.currentActorAccountId);

      if (status.isApprover) {
        const res = await pointzeroApi.listOperationalApprovers();
        setApprovers(res.approvers);
        setAuditEvents(res.auditEvents ?? []);
        setRevokeTarget((cur) =>
          res.approvers.some(
            (a) => a.accountId === cur && a.accountId !== res.currentActorAccountId
          )
            ? cur
            : res.approvers.find((a) => a.accountId !== res.currentActorAccountId)
                ?.accountId ?? ''
        );
      } else {
        setApprovers([]);
        setAuditEvents([]);
      }
    } catch (err) {
      setApprovers([]);
      setAuditEvents([]);
      setAuthError(
        err instanceof Error ? err.message : 'Could not load operational approver status.'
      );
    } finally {
      setAuthLoading(false);
    }
  };

  useEffect(() => {
    if (section === 'AUTHORITY') {
      void loadApprovers();
    }
  }, [section, forgeAvailable]);

  const updateTrackedOp = (
    operationId: string,
    patch: Partial<TrackedAuthorityOp>
  ) => {
    setTrackedOps((prev) =>
      prev.map((op) => (op.operationId === operationId ? { ...op, ...patch } : op))
    );
  };

  const pollAuthorityOp = async (operationId: string) => {
    for (let i = 0; i < 30; i++) {
      await new Promise((r) => window.setTimeout(r, 2000));
      const status = await pointzeroApi.getAuthorityOperationStatus(operationId);
      updateTrackedOp(operationId, {
        status: status.status,
        failureReason: status.failureReason,
        updatedAtMs: status.updatedAtMs,
      });
      if (status.status === 'APPLIED') return status;
      if (status.status === 'REJECTED') {
        throw new Error(status.failureReason ?? 'Authority operation rejected by backend.');
      }
    }
    throw new Error('Authority operation is still QUEUED; use Status Check below to poll.');
  };

  const handleMigrateLegacy = async () => {
    if (
      !window.confirm(
        'Migrate your existing PointZero legacy operational approver grant to this Forge installation? This submits an auditable backend authority operation.'
      )
    ) {
      return;
    }
    setSubmitting(true);
    setAuthError(null);
    try {
      const res = await pointzeroApi.migrateLegacyOperationalApprover();
      setTrackedOps((prev) => [
        {
          operationId: res.operationId,
          kind: 'LEGACY_MIGRATION',
          targetAccountId: currentActorId || 'current-actor',
          reason: 'Migrate the legacy global approver grant to this installation.',
          status: res.status,
          failureReason: null,
          updatedAtMs: Date.now(),
        },
        ...prev.filter((x) => x.operationId !== res.operationId),
      ]);

      if (res.status === 'QUEUED') {
        onToast('Legacy approver migration queued; polling backend worker status…');
        await pollAuthorityOp(res.operationId);
      } else if (res.status === 'REJECTED') {
        throw new Error('Legacy approver migration was rejected by backend policy.');
      }
      onToast('Operational approver migration applied.');
      await loadApprovers();
      onAuthorityUpdated?.();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Migration failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGrant = async () => {
    const cleanTarget = grantTarget.trim();
    const cleanReason = grantReason.trim();
    if (!cleanTarget || !cleanReason) {
      setAuthError('Target Atlassian Account ID and grant justification are required.');
      return;
    }
    setSubmitting(true);
    setAuthError(null);
    try {
      const operationId = `grant-${crypto.randomUUID()}`;
      const res = await pointzeroApi.grantOperationalApprover({
        operationId,
        accountId: cleanTarget,
        reason: cleanReason,
      });

      setTrackedOps((prev) => [
        {
          operationId: res.operationId,
          kind: 'GRANT',
          targetAccountId: cleanTarget,
          reason: cleanReason,
          status: res.status,
          failureReason: null,
          updatedAtMs: Date.now(),
        },
        ...prev,
      ]);

      if (res.status === 'QUEUED') {
        onToast(`Grant ${res.operationId} queued; polling status…`);
        await pollAuthorityOp(res.operationId);
      } else if (res.status === 'REJECTED') {
        throw new Error('Grant rejected by backend authority policy.');
      }
      setGrantTarget('');
      setGrantReason('');
      onToast(`Granted operational approver authority to ${cleanTarget}.`);
      await loadApprovers();
      onAuthorityUpdated?.();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Grant failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async () => {
    const cleanReason = revokeReason.trim();
    if (!revokeTarget || cleanReason.length < 1) {
      setAuthError('Select an eligible approver and provide an audit reason.');
      return;
    }
    if (
      !window.confirm(
        `Revoke operational approver authority for ${revokeTarget}? This request is queued/audited by the backend and cannot revoke the final active approver.`
      )
    ) {
      return;
    }
    setSubmitting(true);
    setAuthError(null);
    try {
      const operationId = `revoke-${crypto.randomUUID()}`;
      const res = await pointzeroApi.revokeOperationalApprover({
        operationId,
        accountId: revokeTarget,
        reason: cleanReason,
      });

      setTrackedOps((prev) => [
        {
          operationId: res.operationId,
          kind: 'REVOCATION',
          targetAccountId: revokeTarget,
          reason: cleanReason,
          status: res.status,
          failureReason: null,
          updatedAtMs: Date.now(),
        },
        ...prev,
      ]);

      if (res.status === 'QUEUED') {
        onToast(`Revocation ${res.operationId} queued; polling status…`);
        await pollAuthorityOp(res.operationId);
      } else if (res.status === 'REJECTED') {
        throw new Error('Revocation rejected by backend.');
      }
      setRevokeReason('');
      onToast('Operational approver access revoked.');
      await loadApprovers();
      onAuthorityUpdated?.();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Revocation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCheckManualOp = async () => {
    if (!manualOpId.trim()) return;
    setAuthError(null);
    try {
      const status = await pointzeroApi.getAuthorityOperationStatus(manualOpId.trim());
      setManualOpResult(status);
    } catch (err) {
      setManualOpResult(null);
      setAuthError(err instanceof Error ? err.message : 'Could not fetch authority operation status.');
    }
  };

  const eligibleForRevocation = approvers.filter((a) => a.accountId !== currentActorId);
  const canBootstrap = Boolean(
    authorityStatus && authorityStatus.approverCount === 0 && authorityStatus.isGlobalAdmin
  );
  const canManageApprovers = Boolean(authorityStatus?.isApprover || canBootstrap);

  return (
    <div className="pz-page-stack">
      <div className="pz-page-header">
        <div>
          <h1 className="pz-display-h1">
            <span>Administration</span>
            <InfoGuideTrigger
              topicId="ADMINISTRATION"
              label="Administration"
              onOpenGuide={onOpenGuide}
            />
          </h1>
          <p className="pz-display-sub">
            Manage Operational Approvers, governance guardrails, and Jira connections for this site.
          </p>
        </div>
      </div>

      <div className="pz-kpi-strip-4">
        <div className="pz-kpi-strip-cell">
          <span className="pz-sev-cell-lbl">Active Approvers</span>
          <span className="pz-kpi-strip-num">{String(approvers.length).padStart(2, '0')}</span>
        </div>
        <div className="pz-kpi-strip-cell">
          <span className="pz-sev-cell-lbl">Queued Requests</span>
          <span className="pz-kpi-strip-num">{String(trackedOps.length).padStart(2, '0')}</span>
        </div>
        <div className="pz-kpi-strip-cell">
          <span className="pz-sev-cell-lbl">Active Project</span>
          <span className="pz-kpi-strip-num" style={{ fontSize: 16 }}>
            {selectedProject || 'SITE-WIDE'}
          </span>
        </div>
        <div className="pz-kpi-strip-cell">
          <span className="pz-sev-cell-lbl">Jira Connection</span>
          <span className="pz-kpi-strip-num" style={{ fontSize: 15 }}>
            {forgeAvailable ? 'CONNECTED' : 'OFFLINE'}
          </span>
        </div>
      </div>

      <div className="pz-subnav">
        <button
          type="button"
          className={`pz-subnav-btn ${section === 'AUTHORITY' ? 'is-active' : ''}`}
          onClick={() => setSection('AUTHORITY')}
        >
          1. Operational Approvers
        </button>
        <button
          type="button"
          className={`pz-subnav-btn ${section === 'POLICIES' ? 'is-active' : ''}`}
          onClick={() => setSection('POLICIES')}
        >
          2. Safety Policies
        </button>
        <button
          type="button"
          className={`pz-subnav-btn ${section === 'INTEGRATIONS' ? 'is-active' : ''}`}
          onClick={() => setSection('INTEGRATIONS')}
        >
          3. Jira &amp; Rovo Integrations
        </button>
        <button
          type="button"
          className={`pz-subnav-btn ${section === 'ORG_SETTINGS' ? 'is-active' : ''}`}
          onClick={() => setSection('ORG_SETTINGS')}
        >
          4. Organization Defaults
        </button>
      </div>

      {section === 'AUTHORITY' && (
        <div className="pz-stack-md">
          <div className="pz-admin-grid">
            <div className="pz-panel">
              <div className="pz-panel-head">
                <div>
                  <h4>Installation Operational Approvers</h4>
                  <p className="pz-muted">
                    Installation-scoped active approver registry and audit controls.
                  </p>
                </div>
                <div className="pz-btn-group">
                  <button
                    type="button"
                    className="pz-btn pz-btn-sm"
                    disabled={!forgeAvailable || authLoading || submitting}
                    onClick={() => void loadApprovers()}
                  >
                    Refresh
                  </button>
                  <button
                    type="button"
                    className="pz-btn pz-btn-sm"
                    disabled={!forgeAvailable || submitting}
                    onClick={() => void handleMigrateLegacy()}
                  >
                    Migrate Legacy Approver
                  </button>
                </div>
              </div>

              {authError && (
                <div className="pz-error-banner" role="alert">
                  <span>{authError}</span>
                </div>
              )}

              {authLoading ? (
                <p className="pz-muted">Loading installation approvers from Forge backend…</p>
              ) : (
                <>
                  <div className="pz-kv-strip">
                    <span>
                      Current Actor: <code>{currentActorId || 'Not verified'}</code>
                    </span>
                    <span>
                      Active Approvers: <strong>{authorityStatus?.approverCount ?? approvers.length}</strong>
                    </span>
                  </div>

                  <table className="pz-eng-table" style={{ marginTop: 10 }}>
                    <thead>
                      <tr>
                        <th>Account ID</th>
                        <th>Granted By</th>
                        <th>Granted At</th>
                      </tr>
                    </thead>
                    <tbody>
                      {approvers.length === 0 ? (
                        <tr>
                          <td colSpan={3} className="pz-muted">
                            {authError
                              ? 'Unable to list approvers (backend authorization required).'
                              : 'No installation approvers returned.'}
                          </td>
                        </tr>
                      ) : (
                        approvers.map((ap) => (
                          <tr key={ap.accountId}>
                            <td>
                              <code>{ap.accountId}</code>
                              {ap.accountId === currentActorId && (
                                <span className="pz-tag pz-tag-info" style={{ marginLeft: 8 }}>
                                  YOU
                                </span>
                              )}
                            </td>
                            <td>{ap.grantedBy}</td>
                            <td>{new Date(ap.grantedAtMs).toLocaleString()}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </>
              )}
            </div>

            <div className="pz-panel">
              <div className="pz-panel-head">
                <h4>
                  {canBootstrap
                    ? 'Bootstrap First Operational Approver'
                    : 'Grant & Revoke Operational Authority'}
                </h4>
              </div>
              <div className="pz-stack-sm">
                {canBootstrap ? (
                  <div className="pz-callout-info">
                    <strong>Installation Bootstrap Available:</strong> No operational approvers exist yet on this Jira site. As a Jira Administrator, you can designate the first installation Operational Approver below.
                  </div>
                ) : authorityStatus?.isApprover ? (
                  <div className="pz-callout-info">
                    <strong>Approver Authority Active:</strong> You may grant additional independent Operational Approvers or submit auditable revocations below.
                  </div>
                ) : (
                  <div className="pz-warning-strip">
                    <strong>Read-Only View:</strong> You are not currently an active Operational Approver on this installation. Ask an active approver (or Jira Administrator during initial setup) to grant access.
                  </div>
                )}

                {canManageApprovers && (
                  <div className="pz-panel-sub">
                    <div className="pz-muted-label" style={{ marginBottom: 6 }}>
                      {canBootstrap
                        ? 'Bootstrap Operational Approver'
                        : 'Grant Operational Approver'}
                    </div>
                    <div className="pz-stack-sm">
                      {assignableUsers.length > 0 && (
                        <select
                          aria-label="Select Jira user to grant approver role"
                          value={
                            assignableUsers.some((u) => u.accountId === grantTarget)
                              ? grantTarget
                              : ''
                          }
                          disabled={!forgeAvailable || submitting}
                          onChange={(e) => {
                            if (e.target.value) setGrantTarget(e.target.value);
                          }}
                        >
                          <option value="">Pick Jira team member (or paste Account ID below)…</option>
                          {assignableUsers.map((u) => (
                            <option key={u.accountId} value={u.accountId}>
                              {u.displayName} ({u.accountId})
                              {u.accountId === currentActorId ? ' — You' : ''}
                            </option>
                          ))}
                        </select>
                      )}
                      <div className="pz-composer-row">
                        <input
                          type="text"
                          placeholder="Atlassian Account ID (e.g. 5b10ac8d82e05b22cc7d4ef5)…"
                          value={grantTarget}
                          onChange={(e) => setGrantTarget(e.target.value)}
                          style={{ flex: 1 }}
                          disabled={!forgeAvailable || submitting}
                        />
                        {currentActorId && (
                          <button
                            type="button"
                            className="pz-btn pz-btn-sm"
                            onClick={() => setGrantTarget(currentActorId)}
                          >
                            Use My ID
                          </button>
                        )}
                      </div>
                      <input
                        type="text"
                        placeholder="Mandatory governance justification…"
                        value={grantReason}
                        onChange={(e) => setGrantReason(e.target.value)}
                        disabled={!forgeAvailable || submitting}
                      />
                      <button
                        type="button"
                        className="pz-btn pz-btn-primary pz-btn-sm"
                        disabled={
                          !forgeAvailable ||
                          submitting ||
                          !grantTarget.trim() ||
                          !grantReason.trim()
                        }
                        onClick={() => void handleGrant()}
                      >
                        {submitting
                          ? 'Submitting Grant…'
                          : canBootstrap
                            ? 'Bootstrap First Approver'
                            : 'Grant Operational Approver'}
                      </button>
                    </div>
                  </div>
                )}

                <label className="pz-field">
                  <span>Approver to Revoke</span>
                  <select
                    value={revokeTarget}
                    onChange={(e) => setRevokeTarget(e.target.value)}
                    disabled={!forgeAvailable || submitting || eligibleForRevocation.length === 0}
                  >
                    {eligibleForRevocation.length === 0 ? (
                      <option value="">No other eligible approver</option>
                    ) : (
                      eligibleForRevocation.map((a) => (
                        <option key={a.accountId} value={a.accountId}>
                          {a.accountId}
                        </option>
                      ))
                    )}
                  </select>
                </label>

                <label className="pz-field">
                  <span>Mandatory Audit Reason (1–1000 chars)</span>
                  <textarea
                    rows={3}
                    maxLength={1000}
                    value={revokeReason}
                    onChange={(e) => setRevokeReason(e.target.value)}
                    placeholder="Document justification for revoking installation approver authority…"
                    disabled={!forgeAvailable || submitting}
                  />
                </label>

                <button
                  type="button"
                  className="pz-btn pz-btn-danger"
                  disabled={
                    !forgeAvailable ||
                    submitting ||
                    !revokeTarget ||
                    !revokeReason.trim() ||
                    eligibleForRevocation.length === 0
                  }
                  onClick={() => void handleRevoke()}
                >
                  {submitting ? 'Submitting Authority Operation…' : 'Submit Revocation Request'}
                </button>

                <div className="pz-panel-sub" style={{ marginTop: 8 }}>
                  <div className="pz-muted-label">
                    Track Authority Request Status
                  </div>
                  <div className="pz-composer-row">
                    <input
                      type="text"
                      placeholder="Authority operation ID…"
                      value={manualOpId}
                      onChange={(e) => setManualOpId(e.target.value)}
                      style={{ flex: 1 }}
                    />
                    <button
                      type="button"
                      className="pz-btn pz-btn-sm"
                      disabled={!forgeAvailable || !manualOpId.trim()}
                      onClick={() => void handleCheckManualOp()}
                    >
                      Check Status
                    </button>
                  </div>
                  {manualOpResult && (
                    <div style={{ marginTop: 8, fontSize: 12 }}>
                      <code>{manualOpResult.operationId}</code> →{' '}
                      <strong>{manualOpResult.status}</strong>
                      {manualOpResult.failureReason && ` (${manualOpResult.failureReason})`}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>

          {auditEvents.length > 0 && (
            <div className="pz-panel">
              <div className="pz-panel-head">
                <h4>Installation Authority Audit Ledger ({auditEvents.length})</h4>
              </div>
              <table className="pz-eng-table">
                <thead>
                  <tr>
                    <th>Event Type</th>
                    <th>Target Account</th>
                    <th>Requested By</th>
                    <th>Reason</th>
                    <th>Timestamp</th>
                  </tr>
                </thead>
                <tbody>
                  {auditEvents.map((ev) => (
                    <tr key={ev.eventId}>
                      <td>
                        <span className="pz-meta-chip">{ev.eventType}</span>
                      </td>
                      <td>
                        <code>{ev.targetAccountId}</code>
                      </td>
                      <td>
                        <code>{ev.actorAccountId}</code>
                      </td>
                      <td>{ev.reason}</td>
                      <td>{new Date(ev.createdAtMs).toLocaleString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {trackedOps.length > 0 && (
            <div className="pz-panel">
              <div className="pz-panel-head">
                <h4>Submitted Authority Operations (This Session)</h4>
              </div>
              <table className="pz-eng-table">
                <thead>
                  <tr>
                    <th>Operation ID</th>
                    <th>Kind</th>
                    <th>Target Account</th>
                    <th>Status</th>
                    <th>Reason / Backend Outcome</th>
                    <th>Updated</th>
                  </tr>
                </thead>
                <tbody>
                  {trackedOps.map((op) => (
                    <tr key={op.operationId}>
                      <td>
                        <code>{op.operationId}</code>
                      </td>
                      <td>{op.kind}</td>
                      <td>
                        <code>{op.targetAccountId}</code>
                      </td>
                      <td>
                        <span
                          className={`pz-pill ${
                            op.status === 'APPLIED'
                              ? 'pz-pill-success'
                              : op.status === 'REJECTED'
                                ? 'pz-pill-danger'
                                : 'pz-pill-warning'
                          }`}
                        >
                          {op.status}
                        </span>
                      </td>
                      <td>{op.failureReason ?? op.reason}</td>
                      <td>{new Date(op.updatedAtMs).toLocaleTimeString()}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {section === 'POLICIES' && (
        <div className="pz-panel">
          <div className="pz-panel-head">
            <h4>Server-Enforced Safety &amp; Governance Policies</h4>
            <span className="pz-tag pz-tag-info">ACTIVE · ALWAYS ENFORCED</span>
          </div>
          <div className="pz-policy-list">
            <div className="pz-policy-row">
              <div>
                <strong>Site-Scoped Operational Approver Guard</strong>
                <p className="pz-muted">
                  Only designated Operational Approvers on this Jira site can modify operation plans, promote lifecycle stages, sign off on readiness, or grant/revoke approver authority.
                </p>
              </div>
              <span className="pz-pill pz-pill-success">ENFORCED</span>
            </div>
            <div className="pz-policy-row">
              <div>
                <strong>Strict Separation of Duties (SoD)</strong>
                <p className="pz-muted">
                  The engineer who creates an Operation, configures its tasks/recovery, or edits safety requirements cannot self-authorize execution.
                </p>
              </div>
              <span className="pz-pill pz-pill-success">ENFORCED</span>
            </div>
            <div className="pz-policy-row">
              <div>
                <strong>Optimistic Concurrency &amp; Stale-Sign-Off Protection</strong>
                <p className="pz-muted">
                  Every save checks current version numbers to prevent overwriting teammate edits, and missing or failing observations automatically revoke active approvals.
                </p>
              </div>
              <span className="pz-pill pz-pill-success">ENFORCED</span>
            </div>
            <div className="pz-policy-row">
              <div>
                <strong>Jira Project Permission Enforcement</strong>
                <p className="pz-muted">
                  Creating, importing, or updating Jira issues requires native Jira project edit permissions for the acting user.
                </p>
              </div>
              <span className="pz-pill pz-pill-success">ENFORCED</span>
            </div>
          </div>
        </div>
      )}

      {section === 'INTEGRATIONS' && (
        <div className="pz-panel">
          <div className="pz-panel-head">
            <h4>Connected Systems &amp; Signal Sources</h4>
          </div>
          <div className="pz-policy-list">
            <div className="pz-policy-row">
              <div>
                <strong>Atlassian Jira Cloud (Forge Native · Zero External Egress)</strong>
                <p className="pz-muted">
                  All operational data, issue links, and audit trails stay strictly inside Atlassian Forge storage for your Jira site ({selectedProject || 'All projects'}).
                </p>
              </div>
              <span className={`pz-pill ${forgeAvailable ? 'pz-pill-success' : 'pz-pill-danger'}`}>
                {forgeAvailable ? 'CONNECTED' : 'UNAVAILABLE'}
              </span>
            </div>
            <div className="pz-policy-row">
              <div>
                <strong>Atlassian Rovo Agent &amp; MCP Tools</strong>
                <p className="pz-muted">
                  Read-only operational advisor (<code>pz-cutover-commander</code>) and MCP dependency tools explain assessments and risks without overriding deterministic decisions or approvals.
                </p>
              </div>
              <span className="pz-pill pz-pill-info">READY IN ROVO</span>
            </div>
            <div className="pz-policy-row">
              <div>
                <strong>External CI/CD &amp; Lab Telemetry Webhooks</strong>
                <p className="pz-muted">
                  Field and lab evidence can be recorded directly in Assessment or Execution; direct external CI/HIL connectors are not enabled in this zero-egress build.
                </p>
              </div>
              <span className="pz-pill pz-pill-neutral">MANUAL / JIRA SIGNALS</span>
            </div>
          </div>
        </div>
      )}

      {section === 'ORG_SETTINGS' && (
        <div className="pz-panel">
          <div className="pz-panel-head">
            <h4>Organization Operational Defaults</h4>
            <span className="pz-pill pz-pill-warning">NOT YET SUPPORTED BY BACKEND</span>
          </div>
          <div className="pz-empty-card">
            Installation-wide policy defaults are configured per Operation or Cutover Plan at creation time.
          </div>
        </div>
      )}
    </div>
  );
};
