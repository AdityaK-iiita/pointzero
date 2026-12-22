# PointZero Privacy & Data Handling Policy

PointZero runs natively on the **Atlassian Forge** platform (**Runs on Atlassian**).

## Data Storage & Processing
- All operational data—including Operation configurations, task graphs, safety claims, field observations, deterministic assessment records, Operational Approver authority records, and SHA-256 assurance ledger events—is stored exclusively inside **Atlassian Forge SQL** isolated by your Jira site installation (`installationAri`).
- **Zero External Egress:** PointZero does not transmit Jira issues, user identities, operational schedules, or audit records to any third-party servers or external databases.

## Requested Forge Scopes (`manifest.yml`)
- `read:jira-work` — Reads Jira projects, issues, issue links, and permissions required for assessment, cutover dependency analysis, and the Jira issue assurance panel.
- `write:jira-work` — Creates and updates linked demo/operation Jira issues, `Blocks` dependency links, issue properties (`pointzero_ops`), and audit evidence brief comments when explicitly initiated by authorized users.
- `read:jira-user` — Lists assignable project users (filtering app bots) for owner assignment and Operational Approver selection.
- `storage:app` — Supports Forge platform runtime/queue state alongside Forge SQL.

## Security & Auditability
- Every installation maintains strict tenant isolation (`installation_ari`).
- Authorization, separation of duties, and lifecycle transitions are enforced server-side in Forge resolvers and recorded in an append-only, installation-scoped SHA-256 hash chain.
