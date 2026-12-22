"use client";

import { useCallback, useMemo } from "react";
import type { AppUpdateState } from "@/lib/useAppUpdate";

type UpdateCheckerProps = {
  state: AppUpdateState;
  nowMs: number;
  onCheck: () => void;
  onInstall: () => void;
};

function formatRelative(timestamp: number, now: number): string {
  const diffSec = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (diffSec < 30) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHour = Math.floor(diffMin / 60);
  return `${diffHour}h ago`;
}

export default function UpdateChecker({
  state,
  nowMs,
  onCheck,
  onInstall,
}: UpdateCheckerProps) {
  const lastCheckedLabel = useMemo(() => {
    if (!state.lastCheckedAt) return null;
    return `Last checked ${formatRelative(state.lastCheckedAt, nowMs)}`;
  }, [state.lastCheckedAt, nowMs]);

  const handlePrimary = useCallback(() => {
    // "Checking…" can still be showing after a background check found an update.
    if (state.installing || state.checking) return;
    if (state.updateVersion) {
      onInstall();
      return;
    }
    onCheck();
  }, [
    onCheck,
    onInstall,
    state.checking,
    state.installing,
    state.updateVersion,
  ]);

  const message = useMemo(() => {
    if (state.installing) return `Downloading ${state.progressLabel}…`;
    if (state.checking) return "Checking for updates…";
    if (state.error) return state.error;
    if (state.updateVersion) {
      return `Update to v${state.updateVersion} available`;
    }
    if (state.currentVersion) return `Up to date: v${state.currentVersion}`;
    return "Update check ready.";
  }, [
    state.checking,
    state.currentVersion,
    state.error,
    state.installing,
    state.progressLabel,
    state.updateVersion,
  ]);

  const buttonLabel = useMemo(() => {
    if (state.installing) return "Installing…";
    if (state.checking) return "Checking…";
    if (state.updateVersion) return `Update to v${state.updateVersion}`;
    return "Check now";
  }, [state.checking, state.installing, state.updateVersion]);

  const showCompactVersion =
    !state.checking &&
    !state.installing &&
    !state.updateVersion &&
    !state.error &&
    !!state.currentVersion;

  if (showCompactVersion) {
    return (
      <div className="rtpdf-update-checker">
        <span className="rtpdf-update-checker__version">
          v{state.currentVersion}
        </span>
        <button
          className="rtpdf-update-checker__action"
          type="button"
          onClick={handlePrimary}
        >
          Check now
        </button>
        {lastCheckedLabel ? (
          <span className="rtpdf-update-checker__meta">{lastCheckedLabel}</span>
        ) : null}
      </div>
    );
  }

  const actionClassName = state.updateVersion
    ? "rtpdf-update-checker__action rtpdf-update-checker__action--primary"
    : "rtpdf-update-checker__action";

  return (
    <div className="rtpdf-update-checker">
      <span className="rtpdf-update-checker__message">{message}</span>
      <button
        className={actionClassName}
        type="button"
        disabled={state.installing}
        onClick={handlePrimary}
      >
        {buttonLabel}
      </button>
      {lastCheckedLabel ? (
        <span className="rtpdf-update-checker__meta">{lastCheckedLabel}</span>
      ) : null}
    </div>
  );
}
