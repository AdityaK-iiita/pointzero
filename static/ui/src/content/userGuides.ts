export type GuideTopicId =
  | 'COMMAND_CENTER'
  | 'OPERATIONS'
  | 'OVERVIEW'
  | 'CONFIGURATION'
  | 'ASSESSMENT'
  | 'EXECUTION'
  | 'RECOVERY'
  | 'EVIDENCE'
  | 'INTELLIGENCE'
  | 'ADMINISTRATION';

export type GuideVisualId =
  | 'command-center-zones'
  | 'intervention-anatomy'
  | 'operations-table'
  | 'overview-lifecycle-health'
  | 'config-workflow'
  | 'assessment-panels'
  | 'whatif-simulator'
  | 'execution-separation'
  | 'recovery-pnr'
  | 'evidence-ledger'
  | 'intelligence-trace'
  | 'admin-authority';

export interface GuideCard {
  id: string;
  title: string;
  visualId?: GuideVisualId;
  visualCaption?: string;
  explanation: string;
  actionHint?: string;
}

export interface GuideTopic {
  id: GuideTopicId;
  contextLabel: string;
  title: string;
  cards: GuideCard[];
}

export const USER_GUIDES: Record<GuideTopicId, GuideTopic> = {
  COMMAND_CENTER: {
    id: 'COMMAND_CENTER',
    contextLabel: 'Command Center',
    title: 'Command Center',
    cards: [
      {
        id: 'cc-1',
        title: 'Start with priority interventions',
        visualId: 'command-center-zones',
        visualCaption: 'Priority interventions appear above active and draft operations.',
        explanation:
          'Priority interventions surface schedule conflicts, responder contention, and dependency blockers detected by the backend.',
        actionHint: 'Inspect open interventions before starting or advancing an operation.',
      },
      {
        id: 'cc-2',
        title: 'Separate observed facts from next steps',
        visualId: 'intervention-anatomy',
        visualCaption: 'Each card distinguishes observed facts, impact, and required action.',
        explanation:
          'Intervention cards show what changed, how it affects your recovery window, and which task needs attention.',
        actionHint: 'Click an intervention action to jump straight to the affected workspace.',
      },
      {
        id: 'cc-3',
        title: 'Open active operations',
        explanation:
          'Active operations list lifecycle, operational health, and linked Jira issues in one view while draft and completed records stay separated below.',
        actionHint: 'Select Open on any row to enter its 6-section Control Room.',
      },
    ],
  },

  OPERATIONS: {
    id: 'OPERATIONS',
    contextLabel: 'Operations',
    title: 'Operations Registry',
    cards: [
      {
        id: 'ops-1',
        title: 'Operations coordinate Jira work',
        visualId: 'operations-table',
        visualCaption: 'Each row tracks version, Jira scope, lifecycle, and health together.',
        explanation:
          'A Jira issue tracks a single engineering task. A PointZero Operation or Cutover Plan coordinates sequence, recovery paths, and readiness across issues.',
        actionHint: 'Completing Jira issues alone does not mark an Operation ready or safe.',
      },
      {
        id: 'ops-2',
        title: 'Filter for risks before a window',
        explanation:
          'Filter by record type, lifecycle, health, or Attention required, and sort columns to surface critical or blocked work quickly.',
        actionHint: 'Use Jira issue chips to open issues in Jira or preview context here.',
      },
      {
        id: 'ops-3',
        title: 'Find by ID or create a new operation',
        explanation:
          'Use Find by ID in the filter bar if a teammate shared an Operation ID, or click + New Operation to set up a new staged operation or cutover schedule.',
        actionHint: 'Click any table row to open its Control Room.',
      },
    ],
  },

  OVERVIEW: {
    id: 'OVERVIEW',
    contextLabel: 'Control Room · Overview',
    title: 'Operation Overview',
    cards: [
      {
        id: 'ov-1',
        title: 'Read lifecycle and health separately',
        visualId: 'overview-lifecycle-health',
        visualCaption: 'Lifecycle state and operational health are tracked independently.',
        explanation:
          'Lifecycle shows where the change sits in its workflow. Health reflects backend Feasibility, Safety, and Recoverability checks.',
        actionHint: 'An operation can be In Progress while showing Critical health.',
      },
      {
        id: 'ov-2',
        title: 'Review the three readiness pillars',
        explanation:
          'Feasibility, Safety, and Recoverability cards summarize current findings and call out any missing configuration or backend coverage.',
        actionHint: 'Click any pillar card to jump to Assessment or Recovery details.',
      },
      {
        id: 'ov-3',
        title: 'Check authorization and scope',
        explanation:
          'Review linked Jira issues, scope boundaries, and missing items before advancing execution. Task completion tracks Jira progress only.',
        actionHint: 'Use Inspect Configuration to adjust tasks or Open Execution to run steps.',
      },
    ],
  },

  CONFIGURATION: {
    id: 'CONFIGURATION',
    contextLabel: 'Control Room · Configuration',
    title: 'Operation Configuration',
    cards: [
      {
        id: 'cfg-1',
        title: 'Move through the five subsections',
        visualId: 'config-workflow',
        visualCaption: 'Subsections organize definition, Jira work, plan, conditions, and recovery.',
        explanation:
          'Use subsections 1–5 to define the change, link Jira issues, sequence tasks, review conditions, and configure recovery paths.',
        actionHint: 'Use Previous and Next at the bottom to step through sections cleanly.',
      },
      {
        id: 'cfg-2',
        title: 'Edit schedules and dependencies safely',
        explanation:
          'For Cutover Plans, update maintenance window caps, import or add Jira tasks, and adjust phase, duration, and reversibility inline.',
        actionHint: 'Changes recalculate schedule feasibility immediately.',
      },
      {
        id: 'cfg-3',
        title: 'Save versioned changes safely',
        explanation:
          'Saves check the current configuration version to prevent overwriting a teammate’s updates and automatically flag reassessment when requirements change.',
        actionHint: 'If a save fails or conflicts, your unsaved draft stays intact.',
      },
    ],
  },

  ASSESSMENT: {
    id: 'ASSESSMENT',
    contextLabel: 'Control Room · Assessment',
    title: 'Readiness Assessment',
    cards: [
      {
        id: 'as-1',
        title: 'Review all three assessment dimensions',
        visualId: 'assessment-panels',
        visualCaption: 'Feasibility, Safety, and Recoverability are evaluated independently.',
        explanation:
          'Feasibility checks schedule and responder capacity, Safety enforces hard operational boundaries, and Recoverability checks rollback viability.',
        actionHint: 'Safety cannot be overridden by favorable schedule feasibility.',
      },
      {
        id: 'as-2',
        title: 'Inspect blockers and record field evidence',
        explanation:
          'Expand details on any dimension card to see blocking conditions, missing evidence, and required actions, or log a new observation directly.',
        actionHint: 'Marking evidence as Unknown immediately flips the decision to Defer instead of guessing.',
      },
      {
        id: 'as-3',
        title: 'Preview delays with What-If simulation',
        visualId: 'whatif-simulator',
        visualCaption: 'Test task delays without modifying live Jira issues.',
        explanation:
          'On Cutover Plans, simulate a +15m, +30m, or +45m task delay to see its impact on maintenance window, RTO, and rollback deadlines.',
        actionHint: 'Jira remains unchanged unless you explicitly commit a slip.',
      },
    ],
  },

  EXECUTION: {
    id: 'EXECUTION',
    contextLabel: 'Control Room · Execution',
    title: 'Execution Control Room',
    cards: [
      {
        id: 'ex-1',
        title: 'Track Jira tasks alongside operational guardrails',
        visualId: 'execution-separation',
        visualCaption: 'Jira task status is shown alongside PointZero readiness guardrails.',
        explanation:
          'Start and complete Jira tasks by phase, log live slip variances, and monitor responder load without conflating Jira status with operational clearance.',
        actionHint: 'Verify predecessor tasks are Done before starting downstream work.',
      },
      {
        id: 'ex-2',
        title: 'Acknowledge PNR and ordering guardrails',
        explanation:
          'Starting an irreversible task or running a step out of sequence opens a guardrail prompt requiring confirmation and a logged reason.',
        actionHint: 'Provide a clear operational reason so the decision stays auditable.',
      },
      {
        id: 'ex-3',
        title: 'Resolve responder contention and control transitions',
        explanation:
          'Use Responder Load Swimlanes to reassign double-booked tasks, or transition Core Operation lifecycle stages with a required audit reason.',
        actionHint: 'Watch the Point-of-No-Return margin while execution is live.',
      },
    ],
  },

  RECOVERY: {
    id: 'RECOVERY',
    contextLabel: 'Control Room · Recovery',
    title: 'Recovery & Point of No Return',
    cards: [
      {
        id: 'rec-1',
        title: 'Track Temporal and Structural PNR',
        visualId: 'recovery-pnr',
        visualCaption: 'Recovery options narrow as time elapses or irreversible steps start.',
        explanation:
          'Temporal PNR shows the last minute to abort within RTO. Structural PNR marks irreversible steps after which rollback is locked.',
        actionHint: 'Monitor abort margin before entering high-risk execution phases.',
      },
      {
        id: 'rec-2',
        title: 'Verify recovery paths and prerequisites',
        explanation:
          'Review configured recovery paths, trigger conditions, maximum durations, and prerequisite check statuses before execution begins.',
        actionHint: 'Missing prerequisites should be resolved in Configuration.',
      },
      {
        id: 'rec-3',
        title: 'Use guarded abort when rollback is needed',
        explanation:
          'Triggering Abort & Rollback requires an explicit confirmation phrase and reason, then switches the plan to rollback and logs the event.',
        actionHint: 'Once Structural PNR is crossed, teams must roll forward instead.',
      },
    ],
  },

  EVIDENCE: {
    id: 'EVIDENCE',
    contextLabel: 'Control Room · Evidence',
    title: 'Evidence & Audit Trail',
    cards: [
      {
        id: 'ev-1',
        title: 'Filter records by provenance and category',
        visualId: 'evidence-ledger',
        visualCaption: 'Records distinguish system-verified events from human-reported updates.',
        explanation:
          'Browse configuration revisions, assessments, transition decisions, and execution events by category while preserving actor and version context.',
        actionHint: 'Use the category pills to focus on decisions or execution events.',
      },
      {
        id: 'ev-2',
        title: 'Verify and share audit evidence',
        explanation:
          'Verify the SHA-256 hash chain on Cutover Plans, export Markdown audit briefs, or post a signed summary directly to a Jira issue.',
        actionHint: 'Click Refresh History on Core Operations to pull latest transitions.',
      },
    ],
  },

  INTELLIGENCE: {
    id: 'INTELLIGENCE',
    contextLabel: 'Intelligence',
    title: 'Operational Intelligence',
    cards: [
      {
        id: 'int-1',
        title: 'Inspect observed bottlenecks and risk patterns',
        visualId: 'intelligence-trace',
        visualCaption: 'Findings link directly back to their source Operation.',
        explanation:
          'Intelligence highlights recurring responder bottlenecks, duration variances, and recovery preparedness directly from active operations.',
        actionHint: 'Click any operation code to inspect its Execution or Recovery workspace.',
      },
      {
        id: 'int-2',
        title: 'Trace insights to the source plan',
        explanation:
          'Use Inspect Execution on any bottleneck or variance row to open the exact tasks and actuals behind the observation.',
        actionHint: 'Use findings to calibrate future task duration estimates.',
      },
    ],
  },

  ADMINISTRATION: {
    id: 'ADMINISTRATION',
    contextLabel: 'Administration',
    title: 'Authority & Governance',
    cards: [
      {
        id: 'adm-1',
        title: 'Manage installation operational approvers',
        visualId: 'admin-authority',
        visualCaption: 'Approver grants and revocations are verified and queued server-side.',
        explanation:
          'View designated Operational Approvers for this Forge installation, migrate legacy approver grants, or submit audited revocations.',
        actionHint: 'Check the header Authority status to confirm your current permissions.',
      },
      {
        id: 'adm-2',
        title: 'Track queued authority changes',
        explanation:
          'Revocations require a written audit reason and process asynchronously. You cannot revoke your own access or the last remaining approver.',
        actionHint: 'Use Check Status with an operation ID to verify queued updates.',
      },
      {
        id: 'adm-3',
        title: 'Review active policies and integrations',
        explanation:
          'Inspect backend-enforced governance invariants and active Jira or Rovo integrations using the section tabs.',
        actionHint: 'Unimplemented external integrations are marked explicitly.',
      },
    ],
  },
};
