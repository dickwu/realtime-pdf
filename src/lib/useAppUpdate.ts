import { useCallback, useEffect, useRef, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { isTauri } from "@tauri-apps/api/core";
import { relaunch } from "@tauri-apps/plugin-process";
import { check, type Update } from "@tauri-apps/plugin-updater";
import { errorText } from "@/lib/errors";

const POLL_INTERVAL_MS = 5 * 60 * 1000;
// Without a limit, a server that never answers leaves "Checking…" on screen. The
// limit covers only the check: the plugin doesn't pass it on to the download.
const CHECK_TIMEOUT_MS = 30 * 1000;

export type AppUpdateState = {
  checking: boolean;
  currentVersion: string;
  updateVersion: string | null;
  lastCheckedAt: number | null;
  installing: boolean;
  progressLabel: string;
  error: string | null;
};

const INITIAL_STATE: AppUpdateState = {
  checking: false,
  currentVersion: "",
  updateVersion: null,
  lastCheckedAt: null,
  installing: false,
  progressLabel: "",
  error: null,
};

function formatProgress(downloaded: number, total: number | null): string {
  if (total && total > 0) {
    const percent = Math.min(100, Math.floor((downloaded / total) * 100));
    return `${percent}%`;
  }
  return `${(downloaded / 1024 / 1024).toFixed(1)} MB`;
}

/** Frees the resource that an `Update` holds on the Rust side. */
function closeUpdate(update: Update | null) {
  void update?.close().catch(() => {});
}

/**
 * Checks for an app update at launch and every five minutes, and installs it on
 * request. Call it from a component that stays mounted for the app's lifetime.
 */
export function useAppUpdate() {
  const [updateState, setUpdateState] = useState(INITIAL_STATE);
  const updateRef = useRef<Update | null>(null);
  const installingRef = useRef(false);
  const installFailedRef = useRef(false);
  const launchCheckedRef = useRef(false);

  const runCheck = useCallback(async (manual: boolean) => {
    if (installingRef.current) return;

    if (manual) {
      installFailedRef.current = false;
      setUpdateState((prev) => ({ ...prev, checking: true, error: null }));
    }
    try {
      const [currentVersion, update] = await Promise.all([
        getVersion(),
        check({ timeout: CHECK_TIMEOUT_MS }),
      ]);
      // An install that started meanwhile must keep the update it is using.
      if (installingRef.current) {
        closeUpdate(update);
        return;
      }

      closeUpdate(updateRef.current);
      updateRef.current = update;
      const lastCheckedAt = Date.now();
      // A failed install stays on screen until the user checks or tries again.
      const keepError = installFailedRef.current;
      setUpdateState((prev) => ({
        ...prev,
        currentVersion,
        updateVersion: update?.version ?? null,
        lastCheckedAt,
        error: keepError ? prev.error : null,
      }));
    } catch (error) {
      const message = `Failed to check for updates: ${errorText(error, "unknown error")}`;
      // A background failure stays quiet once there is a result to show.
      setUpdateState((prev) =>
        manual || prev.lastCheckedAt === null
          ? { ...prev, error: message }
          : prev,
      );
    } finally {
      if (manual) setUpdateState((prev) => ({ ...prev, checking: false }));
    }
  }, []);

  const checkForUpdates = useCallback(() => runCheck(true), [runCheck]);

  const installUpdate = useCallback(async () => {
    const update = updateRef.current;
    if (!update || installingRef.current) return;

    installingRef.current = true;
    const startLabel = formatProgress(0, null);
    setUpdateState((prev) => ({
      ...prev,
      installing: true,
      progressLabel: startLabel,
      error: null,
    }));

    let downloaded = 0;
    let total: number | null = null;
    let shownLabel = startLabel;
    try {
      await update.downloadAndInstall((event) => {
        if (event.event === "Started") {
          total = event.data.contentLength ?? null;
        } else if (event.event === "Progress") {
          downloaded += event.data.chunkLength;
        }

        // Setting state re-renders the whole app, so skip chunks that leave the
        // label as it is.
        const progressLabel = formatProgress(downloaded, total);
        if (progressLabel === shownLabel) return;
        shownLabel = progressLabel;
        setUpdateState((prev) => ({ ...prev, progressLabel }));
      });
      await relaunch();
    } catch (error) {
      installingRef.current = false;
      installFailedRef.current = true;
      setUpdateState((prev) => ({
        ...prev,
        installing: false,
        error: `Update failed: ${errorText(error, "unknown error")}`,
      }));
    }
  }, []);

  useEffect(() => {
    if (!isTauri()) return;

    // StrictMode runs this effect twice in development.
    if (!launchCheckedRef.current) {
      launchCheckedRef.current = true;
      void runCheck(false);
    }
    const intervalId = window.setInterval(() => {
      void runCheck(false);
    }, POLL_INTERVAL_MS);
    return () => window.clearInterval(intervalId);
  }, [runCheck]);

  return { updateState, checkForUpdates, installUpdate };
}
