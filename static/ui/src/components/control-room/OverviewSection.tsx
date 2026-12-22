import React from 'react';
import { GuideTopicId } from '../../content/userGuides';
import {
  ControlRoomSection,
  OperationLifecycle,
  OperationRecord,
} from '../../types';
import { InfoGuideTrigger } from '../help/InfoGuideTrigger';
import {
  FeasibilityIcon,
  RecoverabilityIcon,
  SafetyIcon,
} from '../shell/BrandElements';
import { InterventionCard } from '../shell/InterventionCard';
import {
  JiraIssueChip,
  JiraProjectBadge,
  UserAvatarChip,
} from '../shell/JiraPrimitives';
import {
  AssessmentBadge,
  HealthBadge,
  LifecycleBadge,
} from '../shell/StatusBadge';

interface Props {
  operation: OperationRecord;
  actorAccountId?: string | null;
  isVerifiedApprover?: boolean | null;
  approverCount?: number | null;
  busyAction?: string | null;
  onNavigateSection: (sec: ControlRoomSection) => void;
  onOpenAdministration?: () => void;
  onOpenIssueInJira: (issueKey: string) => void;
  onInspectIssueContext: (issueKey: string) => void;
  onEvaluateCoreOperation?: () => Promise<void>;
  onTransitionCoreLifecycle?: (
    targetLifecycle: OperationLifecycle,
    expectedStateVersion: number,
    reason: string
  ) => Promise<void>;
  onAuthorizeCoreOperation?: (explanation: string) => Promise<void>;
  onRevokeCoreAuthorization?: (authorizationId: string, reason: string) => Promise<void>;
  onOpenGuide: (topicId: GuideTopicId) => void;
}

export const OverviewSection: React.FC<Props> = ({
  operation,
  actorAccountId,
  isVerifiedApprover,
  approverCount,
  busyAction,
  onNavigateSection,
  onOpenAdministration,
  onOpenIssueInJira,
  onInspectIssueContext,
  onEvaluateCoreOperation,
  onTransitionCoreLifecycle,
  onAuthorizeCoreOperation,
  onRevokeCoreAuthorization,
  onOpenGuide,
}) => {
  const [authExplanation, setAuthExplanation] = React.useState('');
  const [revokeReason, setRevokeReason] = React.useState('');
  const [stepActionError, setStepActionError] = React.useState<string | null>(null);
  const openInterventions = operation.interventions.filter((i) => !i.resolved);
  const completedTasks = operation.tasks.filter((t) => t.status === 'COMPLETED').length;
  const blockedTasks = operation.tasks.filter((t) => t.status === 'BLOCKED').length;

  const isCoreOp = operation.sourceKind === 'CORE_BACKEND';
  const coreBundle = operation.coreBundle;
  const latestDecision = coreBundle?.latestDecision ?? null;
  const latestAuth = coreBundle?.latestAuthorization ?? null;
  const sodBlockedReasons: string[] = [];
  if (actorAccountId && coreBundle?.meta?.createdBy === actorAccountId) {
    sodBlockedReasons.push('You created this operation');
  }
  if (actorAccountId && coreBundle?.meta?.lastConfiguredBy === actorAccountId) {
    sodBlockedReasons.push('You last configured tasks or recovery');
  }
  if (actorAccountId && coreBundle?.safetyConfig?.updatedBy === actorAccountId) {
    sodBlockedReasons.push('You last updated safety requirements');
  }

  const runQuickTransition = async (
    target: OperationLifecycle,
    defaultReason: string
  ) => {
    if (!onTransitionCoreLifecycle) return;
    setStepActionError(null);
    try {
      await onTransitionCoreLifecycle(target, operation.stateVersion, defaultReason);
    } catch (e) {
      setStepActionError(e instanceof Error ? e.message : 'Unable to advance lifecycle stage.');
    }
  };

  const feasibilityDim = operation.assessmentMeta.dimensions.find(
    (d) => d.dimension === 'FEASIBILITY'
  );
  const safetyDim = operation.assessmentMeta.dimensions.find(
    (d) => d.dimension === 'SAFETY'
  );
  const recoverabilityDim = operation.assessmentMeta.dimensions.find(
    (d) => d.dimension === 'RECOVERABILITY'
  );

  // Guided step callout for first-time clarity
  let nextStepBanner: {
    badge: string;
    title: string;
    description: string;
    ctaLabel?: string;
    ctaDisabled?: boolean;
    onCta?: () => void;
    secondaryLabel?: string;
    onSecondary?: () => void;
    tone?: 'info' | 'warn' | 'ok';
  } | null = null;

  if (isCoreOp) {
    if (approverCount === 0 && onOpenAdministration) {
      nextStepBanner = {
        badge: 'SITE SETUP NEEDED',
        title: 'Designate an Operational Approver before advancing or signing off',
        description:
          'No Operational Approver exists on this Jira site yet. Assign one in Administration so approvals and execution transitions are authorized.',
        ctaLabel: 'Set Up Approver →',
        onCta: onOpenAdministration,
        tone: 'warn',
      };
    } else if (operation.lifecycle === 'DRAFT') {
      nextStepBanner = {
        badge: 'STEP 1 OF 4 · DRAFT',
        title: 'Review tasks & safety boundaries, then promote to Planned',
        description:
          operation.tasks.length === 0
            ? 'Add at least one operational task in Configuration before moving forward.'
            : 'Configuration looks structured. Mark this operation as Planned to run readiness assessment.',
        ctaLabel: operation.tasks.length === 0 ? 'Configure Tasks →' : 'Mark as Planned →',
        ctaDisabled: Boolean(busyAction),
        onCta: () =>
          operation.tasks.length === 0
            ? onNavigateSection('CONFIGURATION')
            : void runQuickTransition('PLANNED', 'Initial configuration complete; ready for readiness assessment.'),
        secondaryLabel: 'Inspect Configuration',
        onSecondary: () => onNavigateSection('CONFIGURATION'),
        tone: 'info',
      };
    } else if (operation.lifecycle === 'PLANNED') {
      if (!operation.assessmentMeta.validForCurrentVersion && onEvaluateCoreOperation) {
        nextStepBanner = {
          badge: 'STEP 2 OF 4 · ASSESS',
          title: 'Run Readiness Assessment',
          description:
            'Evaluate Feasibility, Safety, and Recoverability together before promoting to Ready.',
          ctaLabel: busyAction === 'evaluate-core' ? 'Assessing…' : 'Run Assessment →',
          ctaDisabled: Boolean(busyAction),
          onCta: () => void onEvaluateCoreOperation(),
          secondaryLabel: 'Open Assessment Tab',
          onSecondary: () => onNavigateSection('ASSESSMENT'),
          tone: 'info',
        };
      } else if (latestDecision?.outcome === 'PERMIT') {
        nextStepBanner = {
          badge: 'STEP 2 COMPLETE · PERMIT',
          title: 'All three pillars passed — mark Ready for Approver sign-off',
          description:
            'Promote this operation to Ready so an independent Operational Approver can authorize execution.',
          ctaLabel: busyAction === 'transition-core' ? 'Promoting…' : 'Mark Ready for Sign-Off →',
          ctaDisabled: Boolean(busyAction),
          onCta: () =>
            void runQuickTransition(
              'READY',
              'Feasibility, Safety, and Recoverability verified; promoting to Ready.'
            ),
          secondaryLabel: 'View Assessment',
          onSecondary: () => onNavigateSection('ASSESSMENT'),
          tone: 'ok',
        };
      } else {
        nextStepBanner = {
          badge: `ACTION REQUIRED · ${latestDecision?.outcome ?? 'UNASSESSED'}`,
          title: 'Resolve readiness blockers or missing evidence',
          description:
            latestDecision?.explanation ||
            'Safety blockers or missing evidence prevent promoting this operation to Ready.',
          ctaLabel: 'Resolve in Assessment →',
          onCta: () => onNavigateSection('ASSESSMENT'),
          secondaryLabel: 'Edit Configuration',
          onSecondary: () => onNavigateSection('CONFIGURATION'),
          tone: 'warn',
        };
      }
    } else if (operation.lifecycle === 'READY') {
      if (operation.authorization.status === 'AUTHORIZED_ACTIVE') {
        nextStepBanner = {
          badge: 'STEP 4 OF 4 · CLEARED FOR EXECUTION',
          title: 'Signed & Authorized — ready to begin live execution',
          description:
            'Independent approval is active. Start execution when the operational window begins.',
          ctaLabel: busyAction === 'transition-core' ? 'Starting…' : 'Start Live Execution →',
          ctaDisabled: Boolean(busyAction),
          onCta: () =>
            void runQuickTransition('IN_PROGRESS', 'Authorized and cleared to start execution.'),
          secondaryLabel: 'Open Execution Tab',
          onSecondary: () => onNavigateSection('EXECUTION'),
          tone: 'ok',
        };
      } else {
        nextStepBanner = {
          badge: 'STEP 3 OF 4 · APPROVAL',
          title:
            latestDecision?.outcome === 'PERMIT'
              ? 'Ready for independent Operational Approver sign-off'
              : 'Re-verify assessment before authorizing execution',
          description:
            latestDecision?.outcome === 'PERMIT'
              ? 'All checks pass. Enter an approval rationale in the Authorization card on the right to unlock execution.'
              : 'An active PERMIT assessment is required before sign-off. Open Assessment to review findings.',
          ctaLabel:
            latestDecision?.outcome === 'PERMIT' ? 'Open Assessment Details' : 'Resolve in Assessment →',
          onCta: () => onNavigateSection('ASSESSMENT'),
          tone: latestDecision?.outcome === 'PERMIT' ? 'info' : 'warn',
        };
      }
    } else if (operation.lifecycle === 'IN_PROGRESS') {
      const restrictedByAssurance =
        (latestDecision && latestDecision.outcome !== 'PERMIT') ||
        operation.authorization.status === 'REVOKED' ||
        operation.authorization.status === 'INVALIDATED_BY_CHANGE';
      if (restrictedByAssurance) {
        nextStepBanner = {
          badge: `EXECUTION RESTRICTED · ${latestDecision?.outcome ?? 'HOLD'}`,
          title: 'Assurance Hold: Forward execution restricted and approval invalidated',
          description:
            latestDecision?.explanation ||
            'Unvalidated or changed field evidence undermined approved safety assumptions. Resolve uncertainty in Assessment or activate Recovery.',
          ctaLabel: 'Inspect Assessment →',
          onCta: () => onNavigateSection('ASSESSMENT'),
          secondaryLabel: 'Recovery Options',
          onSecondary: () => onNavigateSection('RECOVERY'),
          tone: 'warn',
        };
      } else {
        nextStepBanner = {
          badge: 'LIVE EXECUTION',
          title: 'Monitor stage progress and report unexpected field findings',
          description:
            'Advance tasks in Execution or report any unverified hardware/field condition immediately to trigger safety guardrails.',
          ctaLabel: 'Open Execution Control →',
          onCta: () => onNavigateSection('EXECUTION'),
          secondaryLabel: 'Recovery Options',
          onSecondary: () => onNavigateSection('RECOVERY'),
          tone: operation.health.overall === 'CRITICAL' ? 'warn' : 'ok',
        };
      }
    } else if (operation.lifecycle === 'PAUSED' || operation.lifecycle === 'RECOVERING') {
      nextStepBanner = {
        badge: operation.lifecycle === 'RECOVERING' ? 'RECOVERY ACTIVE' : 'EXECUTION PAUSED',
        title: 'Verify updated evidence or complete recovery',
        description:
          'Re-assess changed conditions in Assessment or execute an approved recovery path in Recovery.',
        ctaLabel: 'Inspect Assessment →',
        onCta: () => onNavigateSection('ASSESSMENT'),
        secondaryLabel: 'Open Recovery',
        onSecondary: () => onNavigateSection('RECOVERY'),
        tone: 'warn',
      };
    }
  }

  return (
    <div className="pz-page-stack">
      {nextStepBanner && (
        <div
          className={
            nextStepBanner.tone === 'warn'
              ? 'pz-warning-strip'
              : nextStepBanner.tone === 'ok'
                ? 'pz-nominal-strip'
                : 'pz-callout-info'
          }
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
          }}
        >
          <div style={{ flex: 1, minWidth: 260 }}>
            <div style={{ fontSize: 10.5, fontWeight: 800, letterSpacing: '0.06em', opacity: 0.8 }}>
              {nextStepBanner.badge}
            </div>
            <strong style={{ display: 'block', marginTop: 2 }}>{nextStepBanner.title}</strong>
            <div style={{ fontSize: 12.5, opacity: 0.9, marginTop: 2 }}>
              {nextStepBanner.description}
            </div>
          </div>
          <div className="pz-btn-group">
            {nextStepBanner.secondaryLabel && nextStepBanner.onSecondary && (
              <button
                type="button"
                className="pz-btn pz-btn-sm"
                onClick={nextStepBanner.onSecondary}
              >
                {nextStepBanner.secondaryLabel}
              </button>
            )}
            {nextStepBanner.ctaLabel && nextStepBanner.onCta && (
              <button
                type="button"
                className="pz-btn pz-btn-primary pz-btn-sm"
                disabled={nextStepBanner.ctaDisabled}
                onClick={nextStepBanner.onCta}
              >
                {nextStepBanner.ctaLabel}
              </button>
            )}
          </div>
        </div>
      )}

      {stepActionError && (
        <div className="pz-error-banner" role="alert">
          <span>{stepActionError}</span>
          <button type="button" className="pz-close" onClick={() => setStepActionError(null)}>
            ×
          </button>
        </div>
      )}

      <section className="pz-overview-hero">
        <div className="pz-overview-hero-main">
          <div className="pz-eyebrow pz-title-with-info">
            <span>
              {operation.sourceKind === 'CORE_BACKEND'
                ? `ASSURANCE SUMMARY · REVISION v${operation.stateVersion}`
                : `CUTOVER SCHEDULE · ${operation.jiraProjectKey}`}
            </span>
            <InfoGuideTrigger
              topicId="OVERVIEW"
              label="Operation Overview"
              onOpenGuide={onOpenGuide}
            />
          </div>
          <h3>{operation.readinessSummary}</h3>
          <p className="pz-muted">{operation.objective}</p>
        </div>

        <div className="pz-lifecycle-vs-health">
          <div className="pz-lvh-box">
            <span className="pz-muted-label">Lifecycle State</span>
            <LifecycleBadge lifecycle={operation.lifecycle} />
            <small>Authoritative backend lifecycle</small>
          </div>
          <div className="pz-lvh-box">
            <span className="pz-muted-label">Operational Health</span>
            <HealthBadge health={operation.health.overall} />
            <small>Derived only from backend evaluations</small>
          </div>
        </div>
      </section>

      {/* Three Assessment Pillars */}
      <section className="pz-three-pillars">
        <div
          className="pz-pillar-card"
          onClick={() => onNavigateSection('ASSESSMENT')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && onNavigateSection('ASSESSMENT')}
        >
          <div className="pz-pillar-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <FeasibilityIcon size={15} />
              Feasibility
            </span>
            <AssessmentBadge status={feasibilityDim?.status ?? 'UNKNOWN'} />
          </div>
          <p className="pz-pillar-text">
            {feasibilityDim?.determinationHeadline ?? 'Not yet assessed by backend.'}
          </p>
          <span className="pz-pillar-foot">Health: {operation.health.feasibility}</span>
        </div>

        <div
          className="pz-pillar-card"
          onClick={() => onNavigateSection('ASSESSMENT')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && onNavigateSection('ASSESSMENT')}
        >
          <div className="pz-pillar-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <SafetyIcon size={15} />
              Safety
            </span>
            <AssessmentBadge status={safetyDim?.status ?? 'UNKNOWN'} />
          </div>
          <p className="pz-pillar-text">
            {safetyDim?.determinationHeadline ?? 'Safety assessment pending evaluation.'}
          </p>
          <span className="pz-pillar-foot">Health: {operation.health.safety}</span>
        </div>

        <div
          className="pz-pillar-card"
          onClick={() => onNavigateSection('RECOVERY')}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => e.key === 'Enter' && onNavigateSection('RECOVERY')}
        >
          <div className="pz-pillar-head">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <RecoverabilityIcon size={15} />
              Recoverability
            </span>
            <AssessmentBadge status={recoverabilityDim?.status ?? 'UNKNOWN'} />
          </div>
          <p className="pz-pillar-text">
            {recoverabilityDim?.determinationHeadline ?? operation.recoveryPosition.viabilitySummary}
          </p>
          <span className="pz-pillar-foot">Health: {operation.health.recoverability}</span>
        </div>
      </section>

      <div className="pz-cr-two-col">
        <div className="pz-stack-md">
          <section className="pz-panel">
            <div className="pz-panel-head">
              <h4>Identity, Jira Scope &amp; Definition</h4>
              <button
                type="button"
                className="pz-link-btn"
                onClick={() => onNavigateSection('CONFIGURATION')}
              >
                Inspect Configuration →
              </button>
            </div>
            <dl className="pz-dl-grid">
              <dt>Operation ID</dt>
              <dd>
                <code>{operation.id}</code>
              </dd>
              <dt>Mode</dt>
              <dd>
                {operation.sourceKind === 'CORE_BACKEND'
                  ? 'Assurance Operation (Stage-Gated)'
                  : 'Jira Cutover Schedule (Time-Boxed)'}
              </dd>
              <dt>Jira Project</dt>
              <dd>
                <JiraProjectBadge projectKey={operation.jiraProjectKey} />
              </dd>
              <dt>Linked Jira Issues</dt>
              <dd>
                {operation.linkedJiraKeys.length === 0 ? (
                  <span className="pz-muted">None linked</span>
                ) : (
                  <div className="pz-td-issue-chips">
                    {operation.linkedJiraKeys.slice(0, 6).map((jk) => {
                      const t = operation.tasks.find((tk) => tk.key === jk);
                      return (
                        <JiraIssueChip
                          key={jk}
                          issueKey={jk}
                          jiraStatus={t?.jiraStatus}
                          compact
                          onClick={() => onOpenIssueInJira(jk)}
                          onInspectContext={() => onInspectIssueContext(jk)}
                        />
                      );
                    })}
                    {operation.linkedJiraKeys.length > 6 && (
                      <span className="pz-muted" style={{ fontSize: 11.5 }}>
                        +{operation.linkedJiraKeys.length - 6} more
                      </span>
                    )}
                  </div>
                )}
              </dd>
              <dt>Owner</dt>
              <dd>
                <UserAvatarChip name={operation.owner} roleLabel={operation.ownerTeam} />
              </dd>
              <dt>Expected Outcome</dt>
              <dd>{operation.expectedOutcome}</dd>
              <dt>Success Criteria</dt>
              <dd>{operation.successCriteria.join('; ') || '—'}</dd>
              <dt>Scope Included</dt>
              <dd>{operation.scopeIncluded.join('; ') || '—'}</dd>
              <dt>Scope Excluded</dt>
              <dd>{operation.scopeExcluded.join('; ') || 'None specified'}</dd>
            </dl>
          </section>

          <section className="pz-section-block">
            <div className="pz-num-section-head">
              <div className="pz-num-section-left">
                <span className="pz-sec-index">01</span>
                <h4 className="pz-num-section-title">Backend-reported interventions ({openInterventions.length})</h4>
              </div>
            </div>
            {openInterventions.length === 0 ? (
              <div className="pz-nominal-strip">No active interventions reported by backend evaluation.</div>
            ) : (
              <div className="pz-stack-md">
                {openInterventions.map((intv) => (
                  <InterventionCard
                    key={intv.id}
                    intervention={intv}
                    roleLens="OPS_LEAD"
                    onOpenOperation={(_, sec) => onNavigateSection(sec ?? 'EXECUTION')}
                    compact
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="pz-stack-md">
          <section className="pz-panel">
            <div className="pz-panel-head">
              <h4>Authorization &amp; Readiness</h4>
              <button
                type="button"
                className="pz-link-btn"
                onClick={() => onNavigateSection('EXECUTION')}
              >
                Execution →
              </button>
            </div>

            <div className="pz-stack-sm">
              <div className="pz-auth-box">
                <div className="pz-auth-box-top">
                  <strong>
                    {operation.sourceKind === 'CORE_BACKEND'
                      ? `Authorization: ${operation.authorization.status.replace(/_/g, ' ')}`
                      : 'Backend Authorization Model'}
                  </strong>
                  <span
                    className={`pz-pill ${
                      operation.authorization.status === 'AUTHORIZED_ACTIVE'
                        ? 'pz-pill-ok'
                        : operation.authorization.status === 'REVOKED' ||
                            operation.authorization.status === 'INVALIDATED_BY_CHANGE'
                          ? 'pz-pill-danger'
                          : 'pz-pill-neutral'
                    }`}
                  >
                    {latestDecision ? `DECISION: ${latestDecision.outcome}` : 'SERVER-ENFORCED'}
                  </span>
                </div>

                {operation.authorization.approverName && (
                  <p style={{ margin: '6px 0 4px', fontSize: 12.5 }}>
                    <strong>Signed by:</strong> <code>{operation.authorization.approverName}</code>
                    {operation.authorization.authorizedAt && (
                      <span className="pz-muted">
                        {' '}
                        at {new Date(operation.authorization.authorizedAt).toLocaleString()}
                      </span>
                    )}
                  </p>
                )}

                {operation.authorization.invalidationReason && (
                  <div className="pz-warning-strip" style={{ marginTop: 6 }}>
                    <strong>Invalidated / Revoked:</strong> {operation.authorization.invalidationReason}
                  </div>
                )}

                <p className="pz-muted" style={{ margin: '6px 0 4px' }}>
                  {operation.authorization.separationOfDutiesNote}
                </p>

                {operation.sourceKind === 'CORE_BACKEND' &&
                  operation.authorization.status !== 'AUTHORIZED_ACTIVE' &&
                  onAuthorizeCoreOperation && (
                    <div className="pz-stack-sm" style={{ marginTop: 10 }}>
                      {latestDecision?.outcome !== 'PERMIT' ? (
                        <div className="pz-muted" style={{ fontSize: 12 }}>
                          Authorization requires a current <code>PERMIT</code> assessment decision.{' '}
                          <button
                            type="button"
                            className="pz-link-btn"
                            onClick={() => onNavigateSection('ASSESSMENT')}
                          >
                            Open Assessment →
                          </button>
                        </div>
                      ) : sodBlockedReasons.length > 0 ? (
                        <div className="pz-warning-strip">
                          <strong>Separation of Duties:</strong> {sodBlockedReasons.join('; ')}. PointZero enforces independent two-person verification — sign in with a second designated Operational Approver account (configured under <strong>Administration → Operational Approvers</strong>) to sign off.
                        </div>
                      ) : isVerifiedApprover === false ? (
                        <div className="pz-warning-strip">
                          <strong>Approver Required:</strong> Your account is not an active installation Operational Approver. Designate an independent approver under <strong>Administration → Operational Approvers</strong> before authorization.
                        </div>
                      ) : (
                        <div className="pz-stack-sm">
                          <input
                            type="text"
                            placeholder="Independent approval rationale (e.g. Verified HIL matrix & rollback readiness)…"
                            value={authExplanation}
                            onChange={(e) => setAuthExplanation(e.target.value)}
                          />
                          <button
                            type="button"
                            className="pz-btn pz-btn-primary pz-btn-sm"
                            disabled={Boolean(busyAction) || !authExplanation.trim()}
                            onClick={async () => {
                              await onAuthorizeCoreOperation(authExplanation.trim());
                              setAuthExplanation('');
                            }}
                          >
                            {busyAction === 'authorize-core'
                              ? 'Authorizing…'
                              : 'Authorize Operation'}
                          </button>
                        </div>
                      )}
                    </div>
                  )}

                {operation.sourceKind === 'CORE_BACKEND' &&
                  operation.authorization.status === 'AUTHORIZED_ACTIVE' &&
                  latestAuth &&
                  onRevokeCoreAuthorization && (
                    <div className="pz-stack-sm" style={{ marginTop: 10 }}>
                      <input
                        type="text"
                        placeholder="Revocation reason (required)…"
                        value={revokeReason}
                        onChange={(e) => setRevokeReason(e.target.value)}
                      />
                      <button
                        type="button"
                        className="pz-btn pz-btn-danger pz-btn-sm"
                        disabled={Boolean(busyAction) || !revokeReason.trim()}
                        onClick={async () => {
                          await onRevokeCoreAuthorization(latestAuth.id, revokeReason.trim());
                          setRevokeReason('');
                        }}
                      >
                        {busyAction === 'revoke-core-auth'
                          ? 'Revoking…'
                          : 'Revoke Authorization'}
                      </button>
                    </div>
                  )}
              </div>

              {operation.tasks.length > 0 && (
                <div className="pz-progress-box">
                  <div className="pz-progress-row">
                    <span>Task Progress (Not Operational Readiness)</span>
                    <strong>
                      {completedTasks}/{operation.tasks.length} completed
                      {blockedTasks > 0 ? ` · ${blockedTasks} blocked` : ''}
                    </strong>
                  </div>
                  <div className="pz-meter-track">
                    <div
                      className="pz-meter-fill fill-primary"
                      style={{
                        width: `${Math.round((completedTasks / operation.tasks.length) * 100)}%`,
                      }}
                    />
                  </div>
                </div>
              )}

              {operation.missingInformation.length > 0 && (
                <div className="pz-warning-strip">
                  <strong>Missing Configuration / Backend Coverage:</strong>
                  <ul style={{ margin: '6px 0 0 18px' }}>
                    {operation.missingInformation.map((m, i) => (
                      <li key={i}>{m}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
          </section>
        </aside>
      </div>
    </div>
  );
};
