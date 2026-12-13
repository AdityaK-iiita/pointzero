import React, { useEffect, useState } from 'react';
import { CutoverTask } from '../types';

export type GuardrailRequest =
  | {
      kind: 'IRREVERSIBLE_START';
      task: CutoverTask;
    }
  | {
      kind: 'OUT_OF_ORDER_START';
      task: CutoverTask;
      incompletePredecessors: string[];
    }
  | {
      kind: 'ABORT_ROLLBACK';
      activeRollbackKeys: string[];
      rollbackDuration: number;
      currentTimeMin: number;
    }
  | {
      kind: 'RESET_EXECUTION';
      planName: string;
      nonTodoCount: number;
      isLiveActive: boolean;
    };

interface Props {
  request: GuardrailRequest | null;
  busy: boolean;
  onCancel: () => void;
  onConfirm: (reason: string) => void;
}

export const PnrGuardrailModal: React.FC<Props> = ({
  request,
  busy,
  onCancel,
  onConfirm,
}) => {
  const [confirmPhrase, setConfirmPhrase] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    setConfirmPhrase('');
    setReason('');
  }, [request]);

  useEffect(() => {
    if (!request || busy) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCancel();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [request, busy, onCancel]);

  if (!request) return null;

  const isIrrev = request.kind === 'IRREVERSIBLE_START';
  const isAbort = request.kind === 'ABORT_ROLLBACK';
  const isReset = request.kind === 'RESET_EXECUTION';
  const requiredPhrase = isIrrev
    ? 'CONFIRM PNR'
    : isAbort
      ? 'CONFIRM ABORT'
      : isReset
        ? 'CONFIRM RESET'
        : null;
  const phraseValid =
    !requiredPhrase || confirmPhrase.trim().toUpperCase() === requiredPhrase;
  const reasonValid = isReset || reason.trim().length >= 6;

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!phraseValid || !reasonValid || busy) return;
    onConfirm(reason.trim());
  };

  return (
    <div className="pz-modal-backdrop" role="dialog" aria-modal="true">
      <form className="pz-modal" onSubmit={submit}>
        <div
          className={`pz-modal-head ${isIrrev || isAbort || isReset ? 'danger' : 'warning'}`}
        >
          <h3>
            {isIrrev
              ? `Structural PNR Lock — ${request.task.key}`
              : isAbort
                ? 'Confirm Abort & Rollback Activation'
                : isReset
                  ? 'Confirm Full Cutover Execution Reset'
                  : `Dependency Guardrail — ${request.task.key}`}
          </h3>
        </div>

        <div className="pz-modal-body">
          {isIrrev && (
            <p>
              Starting <strong>{request.task.key}</strong> ({request.task.summary}) crosses a{' '}
              <strong>Structural Point of No Return (IRREVERSIBLE)</strong>. Automated rollback
              will be permanently disabled once this step begins.
            </p>
          )}

          {request.kind === 'OUT_OF_ORDER_START' && (
            <p>
              <strong>{request.task.key}</strong> still has unfinished Jira <code>Blocks</code>{' '}
              predecessors: <code>{request.incompletePredecessors.join(', ')}</code>. Proceeding
              logs a <code>MANUAL_OVERRIDE_TRANSITION</code> in the SHA-256 audit chain.
            </p>
          )}

          {isAbort && (
            <p>
              Triggering Abort at <strong>t={request.currentTimeMin}m</strong> switches this plan to{' '}
              <code>ROLLBACK_ACTIVE</code>. Dynamic rollback scope:{' '}
              <strong>
                {request.activeRollbackKeys.length > 0
                  ? `${request.activeRollbackKeys.join(' → ')} (${request.rollbackDuration}m)`
                  : 'No compensating rollback tasks active yet (0m)'}
              </strong>
              .
            </p>
          )}

          {isReset && (
            <p>
              Resetting <strong>{request.planName}</strong> will transition{' '}
              <strong>{request.nonTodoCount}</strong> non-To-Do Jira issue(s) back to{' '}
              <code>To Do</code>, clear all recorded task actuals/slips, reset plan status to{' '}
              <code>READY</code>
              {request.isLiveActive ? ', and end the active Live T0 war-room session' : ''}.
              The SHA-256 audit history remains preserved.
            </p>
          )}

          {requiredPhrase && (
            <label className="pz-modal-field">
              Type <code>{requiredPhrase}</code> to{' '}
              {isIrrev
                ? 'unlock irreversible transition'
                : isAbort
                  ? 'confirm rollback activation'
                  : 'reset cutover execution'}
              <input
                value={confirmPhrase}
                onChange={(e) => setConfirmPhrase(e.target.value)}
                placeholder={requiredPhrase}
                autoFocus
              />
            </label>
          )}

          {!isReset && (
            <label className="pz-modal-field">
              Operator Justification (written to tamper-evident audit log)
              <textarea
                rows={3}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder={
                  isAbort
                    ? 'e.g., T4 delta sync slipped +30m; aborting before t=95m PNR to protect 110m RTO'
                    : 'e.g., Change Advisory Board approved irreversible decommission after ledger verification'
                }
              />
            </label>
          )}
        </div>

        <div className="pz-modal-foot">
          <button
            type="button"
            className="pz-btn"
            disabled={busy}
            onClick={onCancel}
          >
            Cancel
          </button>
          <button
            type="submit"
            className={`pz-btn ${isIrrev || isAbort || isReset ? 'pz-btn-danger' : 'pz-btn-primary'}`}
            disabled={busy || !phraseValid || !reasonValid}
          >
            {busy
              ? 'Recording in Jira & Audit Log...'
              : isIrrev
                ? 'Cross Structural PNR & Start Task'
                : isAbort
                  ? 'Activate Rollback Plan'
                  : isReset
                    ? 'Reset Plan & Jira Tasks'
                    : 'Log Override & Start Task'}
          </button>
        </div>
      </form>
    </div>
  );
};
