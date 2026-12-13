import React from 'react';
import { LoadedPlanBundle } from '../types';

interface Props {
  bundle: LoadedPlanBundle;
  currentTimeMin: number;
  isSimulating: boolean;
}

type MarkerAlign = 'center' | 'left' | 'right';

interface TopMarker {
  id: 'window' | 'rto' | 'pnr';
  pctNum: number;
  label: string;
  title: string;
  className: string;
  tier: number;
  align: MarkerAlign;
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
  const toPctNum = (m: number) => Math.max(0, Math.min(100, (m / scaleMax) * 100));
  const pct = (m: number) => `${toPctNum(m).toFixed(2)}%`;
  const getAlign = (p: number): MarkerAlign =>
    p < 10 ? 'left' : p > 90 ? 'right' : 'center';

  const outageStart = rcps.outageStart ?? 0;
  const serviceUp = rcps.serviceUp ?? 0;
  const rtoLimitAt = rcps.outageStart !== null ? rcps.outageStart + plan.rto_minutes : null;
  const pnrAt = rb && !rb.structuralPnrCrossed ? rb.effectivePnrDeadline : null;
  const pnrBreached =
    Boolean(rb?.structuralPnrCrossed) ||
    (rb?.abortDecisionMargin !== null && (rb?.abortDecisionMargin ?? 0) < 0);

  // Build top markers and automatically stagger labels that fall within 15% horizontally
  const rawMarkers: Omit<TopMarker, 'tier' | 'align'>[] = [
    {
      id: 'window',
      pctNum: toPctNum(plan.window_minutes),
      label: `Win ${plan.window_minutes}m`,
      title: `Maintenance Window Cap: t=${plan.window_minutes}m`,
      className: 'marker-window',
    },
  ];

  if (rtoLimitAt !== null) {
    rawMarkers.push({
      id: 'rto',
      pctNum: toPctNum(rtoLimitAt),
      label: `RTO t=${rtoLimitAt}m`,
      title: `RTO Deadline: t=${rtoLimitAt}m`,
      className: 'marker-rto',
    });
  }

  if (pnrAt !== null) {
    rawMarkers.push({
      id: 'pnr',
      pctNum: toPctNum(pnrAt),
      label: `PNR t=${pnrAt}m`,
      title: `Effective PNR Deadline: t=${pnrAt}m`,
      className: `marker-pnr ${pnrBreached ? 'breached' : ''}`,
    });
  }

  const tierLastPct = [-100, -100, -100];
  const topMarkers: TopMarker[] = [...rawMarkers]
    .sort((a, b) => a.pctNum - b.pctNum)
    .map((m) => {
      let tier = 0;
      for (let t = 0; t < tierLastPct.length; t++) {
        if (m.pctNum - tierLastPct[t] >= 15) {
          tier = t;
          break;
        }
        tier = Math.min(t + 1, tierLastPct.length - 1);
      }
      tierLastPct[tier] = m.pctNum;
      return { ...m, tier, align: getAlign(m.pctNum) };
    });

  const maxTier = topMarkers.reduce((acc, m) => Math.max(acc, m.tier), 0);
  const nowPctNum = toPctNum(currentTimeMin);
  const nowAlign = getAlign(nowPctNum);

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
      <div className={`pz-track-wrap stagger-${maxTier}`}>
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

          {/* Staggered Window, RTO & PNR Markers */}
          {topMarkers.map((m) => (
            <div
              key={m.id}
              className={`pz-marker ${m.className}`}
              style={{ left: `${m.pctNum.toFixed(2)}%` }}
              title={m.title}
            >
              <span className={`pz-marker-tag tier-${m.tier} align-${m.align}`}>
                {m.label}
              </span>
            </div>
          ))}

          {/* Current Clock Needle */}
          <div
            className="pz-marker marker-now"
            style={{ left: `${nowPctNum.toFixed(2)}%` }}
            title={`Current Clock: t=${currentTimeMin}m`}
          >
            <span className={`pz-marker-tag-bottom align-${nowAlign}`}>
              Now t={currentTimeMin}m
            </span>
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
