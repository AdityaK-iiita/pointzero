# PointZero — Engineering Operations Assurance for Jira

**Assess · Decide · Execute · Recover**

PointZero is a Jira-native engineering operations assurance platform built on **Atlassian Forge** (`Runs on Atlassian`, Forge SQL). Rather than acting as another task tracker or project dashboard, PointZero wraps Jira engineering issues inside a coordinated, versioned **Operation Control Room** so teams can verify whether a high-stakes operational change is safe to execute—and maintain control when reality changes mid-flight.

---

## Core Capabilities

- **Tri-Dimensional Deterministic Assessment:** Independently evaluates **Feasibility** (windows, dependencies, shared sequential resources), **Safety** (verified operational claims and evidence), and **Recoverability** (live prerequisite checks and fallback paths), producing deterministic **`PERMIT` / `DEFER` / `DENY`** decisions without collapsing dimensions into a blended score.
- **Epistemic Honesty (`UNKNOWN` ≠ Incompatible):** When field evidence is missing or a new hardware/environment condition invalidates an assumption mid-execution, PointZero preserves provenance, supersedes the active baseline observation, shifts the decision to **`DEFER`**, automatically **revokes active authorization (`REVOKED`)**, and highlights downstream stage impacts.
- **Backend-Enforced Separation of Duties & Authority Queue:** Installation-scoped Operational Approvers are managed through an auditable async authority queue (`grantOperationalApprover`, `revokeOperationalApprover`, `authorizeCoreOperation`) preventing self-approval on authored configurations.
- **Conditional Recovery & Dual-PNR Cutover Engine:** Verifies recovery prerequisites dynamically before allowing transitions into **`RECOVERING`**, alongside capacity-aware RCPS cutover scheduling and Point-of-No-Return timelines.
- **Tamper-Evident SHA-256 Assurance Ledger:** Hash-chains every creation, configuration, safety rule, observation, decision, authorization, revocation, Jira webhook signal, and recovery activation with one-click chain verification and Markdown export.
- **Rovo Agent & Atlassian MCP (`rovo:agent` / `rovo:mcp`):** Grounded tools including `Get Operation Assurance State` (`pz-action-op-assurance`), plan feasibility evaluation, slip simulation, and SHA-256 brief retrieval.

---

## Codegeist 2026 Quick-Start & Judge Testing Guide

### 1. First-Time Authority Setup
1. Open **Apps → PointZero** inside Jira Cloud.
2. When no Operational Approver exists yet on the site, click **Open Authority Setup →** (or the **Setup Approver** badge in the top-right header) to open **Administration → Operational Approvers**.
3. Use **Use My ID** (or select a colleague from the Jira team member list), provide a justification, and click **Bootstrap First Approver**.

### 2. Flagship Walkthrough (`Industrial Controller Firmware v4.2 Rollout`)
1. From **Command Center**, select a Jira project and click **`Load Sample Operation`** (creates a `READY v2` Firmware v4.2 Rollout Operation with sequential 3-stage tasks, linked Jira issues, lab validation claims, and staged `v4.1` recovery path).
2. *(Optional Two-Account SoD Verification)* To verify strict Separation of Duties across real Jira users, designate a **second Jira account** as Operational Approver under **Administration**, author a new Operation via **+ Create Operation** as Account A (blocked from self-approval in **Overview**), and sign in as Account B to click **Authorize Operation**.
3. Open **Execution**, transition to **`IN_PROGRESS`**, complete Stage 1, start Stage 2, and report the unexpected **Stage 2 hardware revision `Rev-C` (`UNKNOWN`)** observation.
4. Observe **`SAFETY: UNKNOWN`**, **`PERMIT → DEFER`**, **`ACTIVE → REVOKED`**, and restricted downstream stage controls.
5. Open **Recovery** to inspect `fallback_image_staged` prerequisite verification and activate **`RECOVERING`**, then inspect **Evidence** and click **`Verify Chain & Generate Report`** to verify the intact SHA-256 hash chain.

---

## Local Development & Verification

```bash
npm install
npm run typecheck
npm test
cd static/ui && npx tsc --noEmit && npx vite build && cd ../..
forge lint
```
