import React, { useEffect, useState } from 'react';
import { LiveSessionState } from '../types';

interface Props {
  liveSession?: LiveSessionState;
  autoSyncEnabled: boolean;
  isBackgroundSyncing: boolean;
  lastSyncedAtMs: number | null;
  dryRunOverrideActive: boolean;
  busy: boolean;
  onStartLive: () => void;
  onStopLive: () => void;
  onToggleAutoSync: (enabled: boolean) => void;
  onReturnToLiveClock: () => void;
}

function formatHms(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

export const LiveWarRoomBar: React.FC<Props> = ({
  liveSession,
  autoSyncEnabled,
  isBackgroundSyncing,
  lastSyncedAtMs,
  dryRunOverrideActive,
  busy,
  onStartLive,
  onStopLive,
  onToggleAutoSync,
  onReturnToLiveClock,
}) => {
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [confirmingStop, setConfirmingStop] = useState(false);
  const isLive = Boolean(liveSession?.active && liveSession.startedAtMs);

  useEffect(() => {
    if (!isLive || busy) {
      setConfirmingStop(false);
    }
  }, [isLive, busy]);

  useEffect(() => {
    if (!isLive && !lastSyncedAtMs) return;
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [isLive, lastSyncedAtMs]);

  const elapsedSec =
    isLive && liveSession?.startedAtMs
      ? Math.max(0, Math.floor((nowMs - liveSession.startedAtMs) / 1000))
      : 0;

  const syncedAgoSec = lastSyncedAtMs
    ? Math.max(0, Math.floor((nowMs - lastSyncedAtMs) / 1000))
    : null;

  const syncStale =
    autoSyncEnabled &&
    !isBackgroundSyncing &&
    syncedAgoSec !== null &&
    syncedAgoSec >= 45;

  if (!isLive) {
    return (
      <div className="pz-warroom-bar standby">
        <div className="pz-warroom-left">
          <span className="pz-mode-pill standby">STANDBY · REHEARSAL</span>
          <span className="pz-warroom-sub">
            Start Live Cutover to lock cryptographic T0, track real wall-clock time, and auto-sync Jira every 15s.
          </span>
        </div>
        <div className="pz-warroom-right">
          <button
            className="pz-btn pz-btn-success"
            disabled={busy}
            onClick={onStartLive}
          >
            ▶ Start Live Cutover (T0)
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pz-warroom-bar live">
      <div className="pz-warroom-left">
        <span className="pz-mode-pill live">
          <span className="pz-pulse-dot" />
          LIVE WAR ROOM
        </span>
        <span className="pz-live-timer">T+{formatHms(elapsedSec)}</span>
        <span className="pz-warroom-sub">
          Started {new Date(liveSession!.startedAtMs!).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          {' · '}
          {isBackgroundSyncing
            ? 'Syncing Jira...'
            : syncedAgoSec !== null
              ? syncStale
                ? `Sync lagging (${syncedAgoSec}s ago)`
                : `Synced ${syncedAgoSec}s ago`
              : 'Connected to Jira'}
        </span>
        {dryRunOverrideActive && (
          <button
            type="button"
            className="pz-btn pz-btn-sm pz-btn-subtle-active"
            onClick={onReturnToLiveClock}
          >
            Dry-Run Override Active · Return to Live T0
          </button>
        )}
      </div>

      <div className="pz-warroom-right">
        <label className="pz-autosync-toggle">
          <input
            type="checkbox"
            checked={autoSyncEnabled}
            onChange={(e) => onToggleAutoSync(e.target.checked)}
          />
          Auto-sync Jira (15s)
        </label>
        {confirmingStop ? (
          <>
            <button
              type="button"
              className="pz-btn pz-btn-danger pz-btn-sm"
              disabled={busy}
              onClick={() => {
                setConfirmingStop(false);
                onStopLive();
              }}
            >
              Confirm End T0
            </button>
            <button
              type="button"
              className="pz-btn pz-btn-sm"
              disabled={busy}
              onClick={() => setConfirmingStop(false)}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            type="button"
            className="pz-btn pz-btn-danger pz-btn-sm"
            disabled={busy}
            onClick={() => setConfirmingStop(true)}
          >
            ■ End Live Cutover
          </button>
        )}
      </div>
    </div>
  );
};
