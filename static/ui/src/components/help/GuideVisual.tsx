import React from 'react';
import { GuideVisualId } from '../../content/userGuides';

interface Props {
  visualId: GuideVisualId;
  caption?: string;
}

const Pin: React.FC<{ n: number; label: string }> = ({ n, label }) => (
  <span className="pz-gv-pin">
    <span className="pz-gv-pin-num" aria-hidden="true">
      {n}
    </span>
    <span>{label}</span>
  </span>
);

export const GuideVisual: React.FC<Props> = ({ visualId, caption }) => {
  return (
    <figure className="pz-gv-frame">
      <div className="pz-gv-canvas" aria-hidden="true">
        {visualId === 'command-center-zones' && (
          <div className="pz-gv-stack">
            <div className="pz-gv-zone is-danger">
              <Pin n={1} label="Priority Interventions" />
              <div className="pz-gv-mini-line">
                Contention &amp; preflight blockers
              </div>
            </div>
            <div className="pz-gv-zone is-blue">
              <Pin n={2} label="Active Operations & Plans" />
              <div className="pz-gv-mini-line">
                In-progress work with linked Jira issues
              </div>
            </div>
            <div className="pz-gv-zone is-muted">
              <Pin n={3} label="Draft & Completed" />
              <div className="pz-gv-mini-line">
                Background context separated from triage
              </div>
            </div>
          </div>
        )}

        {visualId === 'intervention-anatomy' && (
          <div className="pz-gv-card-mock is-danger-rail">
            <div className="pz-gv-mock-head">
              <span className="pz-gv-pill danger">HIGH</span>
              <strong>Responder Contention: CTRL-142 → FW-208</strong>
            </div>
            <div className="pz-gv-cols-3">
              <div className="pz-gv-mini-box">
                <Pin n={1} label="Facts" />
                <small>Same owner on parallel tasks (+18m)</small>
              </div>
              <div className="pz-gv-mini-box">
                <Pin n={2} label="Impact" />
                <small>Adds +18m to projected RTO outage</small>
              </div>
              <div className="pz-gv-mini-box">
                <Pin n={3} label="Next" />
                <small>Reassign in Responder Swimlanes</small>
              </div>
            </div>
          </div>
        )}

        {visualId === 'operations-table' && (
          <div className="pz-gv-table-mock">
            <div className="pz-gv-row head">
              <span>Record</span>
              <span>Jira Scope</span>
              <span>Lifecycle</span>
              <span>Health</span>
            </div>
            <div className="pz-gv-row">
              <span>
                <Pin n={1} label="CORE · v2" />
              </span>
              <span>
                <Pin n={2} label="6 issues" />
              </span>
              <span>
                <span className="pz-gv-pill info">IN_PROGRESS</span>
              </span>
              <span>
                <Pin n={3} label="CRITICAL" />
              </span>
            </div>
          </div>
        )}

        {visualId === 'overview-lifecycle-health' && (
          <div className="pz-gv-stack">
            <div className="pz-gv-cols-2">
              <div className="pz-gv-mini-box">
                <Pin n={1} label="Lifecycle" />
                <div>
                  <span className="pz-gv-pill info">IN_PROGRESS</span>
                </div>
                <small>Workflow position</small>
              </div>
              <div className="pz-gv-mini-box is-danger-border">
                <Pin n={2} label="Health" />
                <div>
                  <span className="pz-gv-pill danger">CRITICAL</span>
                </div>
                <small>Evaluated separately</small>
              </div>
            </div>
            <div className="pz-gv-cols-3">
              <div className="pz-gv-mini-box">
                <Pin n={3} label="Feasibility" />
              </div>
              <div className="pz-gv-mini-box">
                <strong>Safety</strong>
              </div>
              <div className="pz-gv-mini-box">
                <strong>Recoverability</strong>
              </div>
            </div>
          </div>
        )}

        {visualId === 'config-workflow' && (
          <div className="pz-gv-stack">
            <div className="pz-gv-zone is-blue">
              <div className="pz-gv-mock-head">
                <Pin n={1} label="AGGREGATE v1" />
                <Pin n={3} label="Version-checked save" />
              </div>
            </div>
            <div className="pz-gv-pills-row">
              <Pin n={2} label="1. Definition" />
              <span className="pz-gv-pill">2. Jira Work</span>
              <span className="pz-gv-pill">3. Plan</span>
              <span className="pz-gv-pill">4. Conditions</span>
              <span className="pz-gv-pill">5. Recovery</span>
            </div>
          </div>
        )}

        {visualId === 'assessment-panels' && (
          <div className="pz-gv-cols-3">
            <div className="pz-gv-mini-box is-ok-top">
              <Pin n={1} label="Feasibility" />
              <span className="pz-gv-pill ok">SATISFIED</span>
              <small>Window &amp; capacity</small>
            </div>
            <div className="pz-gv-mini-box is-warn-top">
              <Pin n={2} label="Safety" />
              <span className="pz-gv-pill warn">UNKNOWN</span>
              <small>Takes precedence</small>
            </div>
            <div className="pz-gv-mini-box is-ok-top">
              <Pin n={3} label="Recoverability" />
              <span className="pz-gv-pill ok">SATISFIED</span>
              <small>Rollback &amp; PNR</small>
            </div>
          </div>
        )}

        {visualId === 'whatif-simulator' && (
          <div className="pz-gv-card-mock is-sim-dashed">
            <div className="pz-gv-mock-head">
              <Pin n={1} label="Preview: CTRL-142 (+30m)" />
              <span className="pz-gv-pill info">JIRA UNCHANGED</span>
            </div>
            <div className="pz-gv-mini-line">
              <Pin n={2} label="Impact:" /> Window +30m · RTO +30m · PNR Margin -30m
            </div>
          </div>
        )}

        {visualId === 'execution-separation' && (
          <div className="pz-gv-table-mock">
            <div className="pz-gv-row head">
              <span>Jira Issue</span>
              <span>Jira Status</span>
              <span>PointZero Guardrail</span>
            </div>
            <div className="pz-gv-row">
              <span>
                <code>CTRL-142</code> Probe HW
              </span>
              <span>
                <Pin n={1} label="DONE" />
              </span>
              <span>
                <Pin n={2} label="Guards FW-208 start" />
              </span>
            </div>
          </div>
        )}

        {visualId === 'recovery-pnr' && (
          <div className="pz-gv-timeline-mock">
            <div className="pz-gv-seg is-ok">
              <Pin n={1} label="Rollback Viable" />
            </div>
            <div className="pz-gv-seg is-warn">
              <Pin n={2} label="Temporal PNR" />
            </div>
            <div className="pz-gv-seg is-danger">
              <Pin n={3} label="Structural PNR" />
            </div>
          </div>
        )}

        {visualId === 'evidence-ledger' && (
          <div className="pz-gv-card-mock">
            <div className="pz-gv-mock-head">
              <Pin n={1} label="SYSTEM VERIFIED · v4" />
              <Pin n={3} label="SHA-256" />
            </div>
            <div className="pz-gv-mini-line">
              <code>TASK_STATUS_CHANGED (CTRL-142)</code> ·{' '}
              <Pin n={2} label="prev 4d5e… → 8f4c…" />
            </div>
          </div>
        )}

        {visualId === 'intelligence-trace' && (
          <div className="pz-gv-card-mock">
            <div className="pz-gv-mock-head">
              <Pin n={1} label="OBSERVED FACT" />
              <Pin n={3} label="Inspect Execution →" />
            </div>
            <div className="pz-gv-mini-line">
              <Pin n={2} label="Bottleneck:" /> Responder contention traced to source plan
            </div>
          </div>
        )}

        {visualId === 'admin-authority' && (
          <div className="pz-gv-cols-2">
            <div className="pz-gv-mini-box">
              <Pin n={1} label="Approvers" />
              <small>Installation-scoped list</small>
            </div>
            <div className="pz-gv-mini-box">
              <Pin n={2} label="Audit Queue" />
              <small>QUEUED → APPLIED / REJECTED</small>
              <Pin n={3} label="Server-Enforced" />
            </div>
          </div>
        )}
      </div>

      {caption && <figcaption className="pz-gv-caption">{caption}</figcaption>}
    </figure>
  );
};
