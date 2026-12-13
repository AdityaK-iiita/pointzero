import React from 'react';
import { LoadedPlanBundle } from '../types';

interface Props {
  bundle: LoadedPlanBundle;
  currentTimeMin: number;
  isSimulating: boolean;
}

export const PnrTimelineBar: React.FC<Props> = ({
  bundle,
  currentTimeMin,
  isSimulating,
}) => {
  const { plan, evaluation } = bundle;
  const rcps = evaluation.rcps;
  const rb = evaluation.rollback;

  if (!rcps) return null;

  const maxMinutes = Math.max(
    plan.window_minutes,
    rcps.makespanEnd,
    rb?.projectedRollbackRestoration ?? 0,
    currentTimeMin,
    60
  );
  const scaleMax = Math.ceil((maxMinutes + 15) / 10) * 10;
  const pct = (m: number) => `${Math.max(0, Math.min(100, (m / scaleMax) * 100)).toFixed(2)}%`;

  const outageStart = rcps.outageStart ?? 0;
  const serviceUp = rcps.serviceUp ?? 0;
  const rtoLimitAt = rcps.outageStart !== null ? rcps.outageStart + plan.rto_minutes : null;
  const pnrAt = rb && !rb.structuralPnrCrossed ? rb.effectivePnrDeadline : null;
  const pnrBreached =
    Boolean(rb?.structuralPnrCrossed) ||
    (rb?.abortDecisionMargin !== null && (rb?.abortDecisionMargin ?? 0) < 0);

  return (
    <section className={`pz-timeline-card ${isSimulating ? 'is-sim' : ''}`}>
      <div className="pz-timeline-head">
        <div>
          <h3>Cutover Horizon &amp; Dual PNR Race</h3>
          <span className="pz-muted">
            Window Cap: {plan.window_minutes}m · RTO Budget: {plan.rto_minutes}m
            {isSimulating ? ' · WHAT-IF PREVIEW (UNSAVED)' : ''}
          </span>
        </div>

        {rb && (
          <div className="pz-race-pills">
            <div className="pz-race-pill">
              <span className="pz-race-label">Forward Restore</span>
              <strong>
                {rb.projectedForwardRestoration !== null
                  ? `t=${rb.projectedForwardRestoration}m`
                  : `t=${rcps.serviceUp ?? rcps.makespanEnd}m`}
              </strong>
            </div>
            <div className="pz-race-pill">
              <span className="pz-race-label">Rollback Restore</span>
              <strong>
                {rb.structuralPnrCrossed
                  ? 'LOCKED'
                  : rb.projectedRollbackRestoration !== null
                    ? `t=${rb.projectedRollbackRestoration}m (${rb.rollbackDuration}m)`
                    : '0m'}
              </strong>
            </div>
            <div
              className={`pz-race-verdict ${
                rb.structuralPnrCrossed
                  ? 'tone-danger'
                  : rb.rollbackFasterThanForward && !rcps.rtoFeasible
                    ? 'tone-warning'
                    : 'tone-success'
              }`}
            >
              {rb.structuralPnrCrossed
                ? 'IRREVERSIBLE — MUST PUSH FORWARD'
                : rb.rollbackFasterThanForward && !rcps.rtoFeasible
                  ? 'ROLLBACK FASTER THAN FORWARD'
                  : 'FORWARD PATH OPTIMAL'}
            </div>
          </div>
        )}
      </div>

      {/* Horizontal Time Track */}
      <div className="pz-track-wrap">
        <div className="pz-track-bg">
          {/* Planned Outage Span */}
          {rcps.outageStart !== null && rcps.serviceUp !== null && (
            <div
              className={`pz-track-outage ${rcps.rtoFeasible ? '' : 'outage-breach'}`}
              style={{
                left: pct(outageStart),
                width: pct(Math.max(0, serviceUp - outageStart)),
              }}
              title={`Projected Outage: t=${outageStart}m to t=${serviceUp}m (${rcps.outageDuration}m)`}
            >
              <span>Outage {rcps.outageDuration}m</span>
            </div>
          )}

          {/* Window Cap Marker */}
          <div
            className="pz-marker marker-window"
            style={{ left: pct(plan.window_minutes) }}
            title={`Maintenance Window Cap: t=${plan.window_minutes}m`}
          >
            <span className="pz-marker-tag">Win {plan.window_minutes}m</span>
          </div>

          {/* RTO Cap Marker */}
          {rtoLimitAt !== null && (
            <div
              className="pz-marker marker-rto"
              style={{ left: pct(rtoLimitAt) }}
              title={`RTO Deadline: t=${rtoLimitAt}m`}
            >
              <span className="pz-marker-tag">RTO t={rtoLimitAt}m</span>
            </div>
          )}

          {/* Effective PNR Marker */}
          {pnrAt !== null && (
            <div
              className={`pz-marker marker-pnr ${pnrBreached ? 'breached' : ''}`}
              style={{ left: pct(pnrAt) }}
              title={`Effective PNR Deadline: t=${pnrAt}m`}
            >
              <span className="pz-marker-tag">PNR t={pnrAt}m</span>
            </div>
          )}

          {/* Current Simulation Clock Needle */}
          <div
            className="pz-marker marker-now"
            style={{ left: pct(currentTimeMin) }}
            title={`Current Clock: t=${currentTimeMin}m`}
          >
            <span className="pz-marker-tag-bottom">Now t={currentTimeMin}m</span>
          </div>
        </div>

        <div className="pz-track-axis">
          <span>t=0m</span>
          <span>t={Math.round(scaleMax / 2)}m</span>
          <span>t={scaleMax}m</span>
        </div>
      </div>
    </section>
  );
};