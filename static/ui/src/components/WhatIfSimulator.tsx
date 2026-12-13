import React from 'react';
import { CutoverTask, LoadedPlanBundle } from '../types';

interface Props {
  tasks: CutoverTask[];
  baseline: LoadedPlanBundle;
  simulated: LoadedPlanBundle | null;
  simTaskKey: string;
  simDelayMin: number;
  busy: boolean;
  onSelectTask: (key: string) => void;
  onSimulate: (taskKey: string, delayMinutes: number) => void;
  onCommitSlip: (taskKey: string, delayMinutes: number) => void;
  onClear: () => void;
}

export const WhatIfSimulator: React.FC<Props> = ({
  tasks,
  baseline,
  simulated,
  simTaskKey,
  simDelayMin,
  busy,
  onSelectTask,
  onSimulate,
  onCommitSlip,
  onClear,
}) => {
  const forwardTasks = tasks.filter((t) => t.phase !== 'ROLLBACK');
  const activeKey = simTaskKey || forwardTasks[0]?.key || '';
  const baseRcps = baseline.evaluation.rcps;
  const simRcps = simulated?.evaluation.rcps;
  const simRb = simulated?.evaluation.rollback;

  const outageDelta =
    baseRcps && simRcps ? simRcps.outageDuration - baseRcps.outageDuration : 0;
  const windowDelta =
    baseRcps && simRcps ? simRcps.makespanEnd - baseRcps.makespanEnd : 0;

  return (
    <section className={`pz-whatif-bar ${simulated ? 'active' : ''}`}>
      <div className="pz-whatif-controls">
        <span className="pz-whatif-title">What-If Slip Simulator</span>

        <select
          value={activeKey}
          onChange={(e) => {
            onSelectTask(e.target.value);
            if (simDelayMin > 0) onSimulate(e.target.value, simDelayMin);
          }}
          aria-label="Task to simulate slip"
        >
          {forwardTasks.map((t) => (
            <option key={t.key} value={t.key}>
              {t.key} — {t.summary.slice(0, 38)}
            </option>
          ))}
        </select>

        <div className="pz-slider-wrap">
          <input
            type="range"
            min={0}
            max={60}
            step={5}
            value={simDelayMin}
            onChange={(e) => {
              const val = Number(e.target.value);
              if (val === 0) onClear();
              else onSimulate(activeKey, val);
            }}
          />
          <strong className="pz-slider-val">+{simDelayMin}m</strong>
        </div>

        <div className="pz-btn-group">
          {[15, 30, 45].map((m) => (
            <button
              key={m}
              className={`pz-btn pz-btn-sm ${simDelayMin === m ? 'pz-btn-primary' : ''}`}
              disabled={!activeKey || busy}
              onClick={() => onSimulate(activeKey, m)}
            >
              +{m}m
            </button>
          ))}
        </div>
      </div>

      {simulated && (
        <div className="pz-whatif-preview">
          <div className="pz-whatif-deltas">
            <span className="pz-sim-chip">PREVIEW ONLY — JIRA UNCHANGED</span>
            <span>
              Verdict: <strong>{baseline.evaluation.status}</strong> →{' '}
              <strong className="text-danger">{simulated.evaluation.status}</strong>
            </span>
            <span>
              Window: <strong>{windowDelta >= 0 ? `+${windowDelta}m` : `${windowDelta}m`}</strong>
            </span>
            <span>
              RTO Outage:{' '}
              <strong className={outageDelta > 0 ? 'text-danger' : ''}>
                {outageDelta >= 0 ? `+${outageDelta}m` : `${outageDelta}m`}
              </strong>
            </span>
            {simRb?.effectivePnrDeadline !== null && simRb?.effectivePnrDeadline !== undefined && (
              <span>
                PNR: <strong>t={simRb.effectivePnrDeadline}m</strong>
              </span>
            )}
          </div>
          <div className="pz-btn-group">
            <button
              className="pz-btn pz-btn-danger pz-btn-sm"
              disabled={busy}
              onClick={() => onCommitSlip(activeKey, simDelayMin)}
            >
              Commit +{simDelayMin}m Slip to Live Run
            </button>
            <button className="pz-btn pz-btn-sm" disabled={busy} onClick={onClear}>
              Exit Preview
            </button>
          </div>
        </div>
      )}
    </section>
  );
};