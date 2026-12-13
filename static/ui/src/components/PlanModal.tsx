import React, { useEffect, useState } from 'react';
import { PlanHeaderRow } from '../types';

interface Props {
  mode: 'CREATE' | 'EDIT' | null;
  projectKey: string;
  activePlan: PlanHeaderRow | null;
  busy: boolean;
  onCancel: () => void;
  onSubmit: (values: {
    planSlug: string;
    name: string;
    windowMinutes: number;
    rtoMinutes: number;
  }) => void;
}

export const PlanModal: React.FC<Props> = ({
  mode,
  projectKey,
  activePlan,
  busy,
  onCancel,
  onSubmit,
}) => {
  const [name, setName] = useState('');
  const [planSlug, setPlanSlug] = useState('');
  const [windowMinutes, setWindowMinutes] = useState(180);
  const [rtoMinutes, setRtoMinutes] = useState(110);

  useEffect(() => {
    if (mode === 'EDIT' && activePlan) {
      setName(activePlan.name);
      setPlanSlug(activePlan.plan_slug);
      setWindowMinutes(activePlan.window_minutes);
      setRtoMinutes(activePlan.rto_minutes);
    } else if (mode === 'CREATE') {
      setName('Q4 Payments Gateway Cutover');
      setPlanSlug(`cutover-${String(Date.now()).slice(-4)}`);
      setWindowMinutes(120);
      setRtoMinutes(60);
    }
  }, [mode, activePlan]);

  if (!mode) return null;

  const cleanSlug = planSlug
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');

  const valid =
    name.trim().length >= 3 &&
    cleanSlug.length >= 2 &&
    windowMinutes >= 10 &&
    rtoMinutes >= 5;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!valid || busy) return;
    onSubmit({
      planSlug: cleanSlug,
      name: name.trim(),
      windowMinutes,
      rtoMinutes,
    });
  };

  return (
    <div className="pz-modal-backdrop" role="dialog" aria-modal="true">
      <form className="pz-modal" onSubmit={handleSubmit}>
        <div className="pz-modal-head primary">
          <h3>
            {mode === 'EDIT'
              ? `Edit Plan Caps — ${activePlan?.plan_slug}`
              : `Create New Cutover Plan (${projectKey})`}
          </h3>
        </div>

        <div className="pz-modal-body">
          <label className="pz-modal-field">
            Plan Name
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g., Core Payments Cloud Migration"
              autoFocus
            />
          </label>

          <label className="pz-modal-field">
            Plan Slug (used as Jira label <code>pz-plan-&lt;slug&gt;</code>)
            <input
              value={planSlug}
              disabled={mode === 'EDIT'}
              onChange={(e) => setPlanSlug(e.target.value)}
              placeholder="e.g., payments-q4-2026"
            />
          </label>

          <div className="pz-form-row-2">
            <label className="pz-modal-field">
              Maintenance Window Cap (min)
              <input
                type="number"
                min={10}
                max={10080}
                value={windowMinutes}
                onChange={(e) => setWindowMinutes(Math.max(10, Number(e.target.value) || 10))}
              />
            </label>

            <label className="pz-modal-field">
              Production RTO Budget (min)
              <input
                type="number"
                min={5}
                max={10080}
                value={rtoMinutes}
                onChange={(e) => setRtoMinutes(Math.max(5, Number(e.target.value) || 5))}
              />
            </label>
          </div>
        </div>

        <div className="pz-modal-foot">
          <button type="button" className="pz-btn" disabled={busy} onClick={onCancel}>
            Cancel
          </button>
          <button type="submit" className="pz-btn pz-btn-primary" disabled={busy || !valid}>
            {busy
              ? 'Saving Plan...'
              : mode === 'EDIT'
                ? 'Save & Recalculate'
                : 'Create Cutover Plan'}
          </button>
        </div>
      </form>
    </div>
  );
};