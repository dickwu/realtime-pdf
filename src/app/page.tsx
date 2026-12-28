"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { invoke, isTauri } from "@tauri-apps/api/core";
import type { FileViewerHandle } from "@file-viewer/react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebviewWindow } from "@tauri-apps/api/webviewWindow";
import { LazyStore } from "@tauri-apps/plugin-store";
import HookDock from "@/components/HookDock";
import PdfSearch from "@/components/PdfSearch";
import PdfViewer from "@/components/PdfViewer";
import RecentsDropdown from "@/components/RecentsDropdown";
import { AmbientReloadIndicator, ReloadToast } from "@/components/ReloadToast";
import SettingsSheet from "@/components/SettingsSheet";
import Toolbar, { type ToolbarStatusTone } from "@/components/Toolbar";
import UpdateChecker from "@/components/UpdateChecker";
import { errorText } from "@/lib/errors";
import {
  DEFAULT_HOOK_EXECUTION_PATH,
  DEFAULT_ZOOM,
  ZERO_SCROLL_OFFSET,
  clampZoom,
  normalizeScrollOffset,
  removeWatchHistoryEntry,
  upsertWatchHistoryEntry,
  zoomPercentage,
  type HistoryPathStatus,
  type HookStatus,
  type ScrollOffset,
  type WatchHistoryEntry,
  type WatchHook,
} from "@/lib/pdf";
import {
  formatRelativeReload,
  isTheme,
  shrinkPath,
  themeVars,
  type Theme,
} from "@/lib/theme";
import { useAppUpdate } from "@/lib/useAppUpdate";

const PDF_WATCH_EVENT = "pdf-file-state";
const HOOK_STATUS_EVENT = "hook-status";
const HISTORY_PATH_EVENT = "history-path-status";
const SETTINGS_STORE_PATH = "settings.json";
const SCROLL_OFFSET_SAVE_DELAY_MS = 200;
const RELOAD_TOAST_VISIBLE_MS = 2400;
const TICK_INTERVAL_MS = 5000;

type PdfSelection = {
  path: string;
  fileName: string;
  revision: number;
  lastModifiedMs: number | null;
};

type PdfWatchEvent = Pick<PdfSelection, "path" | "fileName" | "revision"> & {
  status: "ready" | "updated" | "removed" | "error";
  message?: string | null;
};

type WatchSource = "picker" | "path" | "restore";

const subscribeToRuntime = () => () => {};

function readPdfBytes(path: string) {
  return invoke<ArrayBuffer>("read_pdf_bytes", { path });
}

function watchSourceMessage(
  selection: PdfSelection,
  source: WatchSource,
): string {
  if (source === "restore") {
    return `${selection.fileName} was restored and is being watched again.`;
  }
  if (source === "path") {
    return `${selection.fileName} is loaded from the typed path and is now being watched.`;
  }
  return `${selection.fileName} is loaded. Watching for filesystem changes now.`;
}

function createHookId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `hook-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function createEmptyHook(): WatchHook {
  return {
    id: createHookId(),
    watchPath: "",
    command: "",
    executionPath: DEFAULT_HOOK_EXECUTION_PATH,
    enabled: true,
  };
}

export default function Home() {
  const storeRef = useRef<LazyStore | null>(null);
  const scrollPersistTimerRef = useRef<number | null>(null);
  const pendingScrollPathRef = useRef<string | null>(null);
  const pendingScrollOffsetRef = useRef<ScrollOffset | null>(null);
  const reloadToastTimerRef = useRef<number | null>(null);
  const settingsAutoOpenedRef = useRef(false);

  const [selectedPdf, setSelectedPdf] = useState<PdfSelection | null>(null);
  const isTauriClient = useSyncExternalStore(
    subscribeToRuntime,
    isTauri,
    () => false,
  );
  const [isPicking, setIsPicking] = useState(false);
  const [isWatchingPath, setIsWatchingPath] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [recentsOpen, setRecentsOpen] = useState(false);
  const [hookDockExpanded, setHookDockExpanded] = useState(false);
  const [reloadToastVisible, setReloadToastVisible] = useState(false);
  const [theme, setTheme] = useState<Theme>("light");
  const [isCheckingHistory, setIsCheckingHistory] = useState(false);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [pathInput, setPathInput] = useState("");
  const [zoom, setZoom] = useState(DEFAULT_ZOOM);
  const [watchHistory, setWatchHistory] = useState<WatchHistoryEntry[]>([]);
  const [savedScrollOffsets, setSavedScrollOffsets] = useState<
    Record<string, ScrollOffset>
  >({});
  const [historyStatuses, setHistoryStatuses] = useState<
    Record<string, HistoryPathStatus>
  >({});
  const [hookPathStatuses, setHookPathStatuses] = useState<
    Record<string, HistoryPathStatus>
  >({});
  const [hookStatuses, setHookStatuses] = useState<Record<string, HookStatus>>(
    {},
  );
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [copySourcePath, setCopySourcePath] = useState("");
  const [statusText, setStatusText] = useState(
    "Pick a PDF or reopen a saved watch path to start watching it.",
  );
  const [lastReloadedAt, setLastReloadedAt] = useState<number | null>(null);
  const [statusTone, setStatusTone] = useState<ToolbarStatusTone>("idle");
  const [tickNow, setTickNow] = useState(() => Date.now());
  const { updateState, checkForUpdates, installUpdate } = useAppUpdate();

  const viewerRef = useRef<FileViewerHandle | null>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const [finding, setFinding] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [thumbnails, setThumbnails] = useState(true);
  const [systemDark, setSystemDark] = useState(false);
  const appearance =
    theme === "system" ? (systemDark ? "dark" : "light") : theme;

  useEffect(() => {
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const sync = () => setSystemDark(media.matches);
    sync();
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, []);
  const zoomPercent = useMemo(() => zoomPercentage(zoom), [zoom]);
  const reloadAgoLabel = useMemo(
    () =>
      lastReloadedAt === null
        ? "Last reload —"
        : `Last reload ${formatRelativeReload(lastReloadedAt, tickNow)}`,
    [lastReloadedAt, tickNow],
  );
  const currentHistoryEntry = useMemo(
    () =>
      selectedPdf
        ? (watchHistory.find((entry) => entry.path === selectedPdf.path) ??
          null)
        : null,
    [selectedPdf, watchHistory],
  );

  const templateCandidates = useMemo(
    () =>
      watchHistory.filter(
        (entry) =>
          entry.path !== currentHistoryEntry?.path && entry.hooks.length > 0,
      ),
    [currentHistoryEntry?.path, watchHistory],
  );

  const statusLabel = useMemo(() => {
    if (statusTone === "live") return "Watching";
    if (statusTone === "error") return "Attention";
    if (statusTone === "running") return "Running";
    return "Idle";
  }, [statusTone]);

  useEffect(() => {
    document.body.classList.toggle("rtpdf-dark", appearance === "dark");
    return () => {
      document.body.classList.remove("rtpdf-dark");
    };
  }, [appearance]);

  useEffect(() => {
    const t = window.setInterval(
      () => setTickNow(Date.now()),
      TICK_INTERVAL_MS,
    );
    return () => window.clearInterval(t);
  }, []);

  const ensureTauri = useCallback(() => {
    if (isTauri()) return true;
    setStatusTone("error");
    setStatusText(
      "Run this page inside Tauri so the app can access a local file path.",
    );
    return false;
  }, []);

  const getStore = useCallback(async () => {
    if (!isTauri()) return null;

    if (!storeRef.current) {
      storeRef.current = new LazyStore(SETTINGS_STORE_PATH, {
        autoSave: 150,
        defaults: {
          watchPath: "",
          zoom: DEFAULT_ZOOM,
          watchHistory: [],
          scrollOffsets: {},
          theme: "light",
        },
      });
    }

    return storeRef.current;
  }, []);

  const savePreference = useCallback(
    async (key: string, value: unknown) => {
      try {
        const store = await getStore();
        await store?.set(key, value);
      } catch (error) {
        console.error(`[preferences] Failed to persist ${key}:`, error);
      }
    },
    [getStore],
  );

  const persistHistory = useCallback(
    (updater: (current: WatchHistoryEntry[]) => WatchHistoryEntry[]) => {
      setWatchHistory((current) => {
        const nextHistory = updater(current);
        void savePreference("watchHistory", nextHistory);
        return nextHistory;
      });
    },
    [savePreference],
  );

  const persistScrollOffsets = useCallback(
    (
      updater: (
        current: Record<string, ScrollOffset>,
      ) => Record<string, ScrollOffset>,
    ) => {
      setSavedScrollOffsets((current) => {
        const nextOffsets = updater(current);
        if (nextOffsets === current) return current;
        void savePreference("scrollOffsets", nextOffsets);
        return nextOffsets;
      });
    },
    [savePreference],
  );

  const flushPendingScrollOffset = useCallback(() => {
    if (scrollPersistTimerRef.current !== null) {
      window.clearTimeout(scrollPersistTimerRef.current);
      scrollPersistTimerRef.current = null;
    }

    const path = pendingScrollPathRef.current;
    const offset = pendingScrollOffsetRef.current;
    pendingScrollPathRef.current = null;
    pendingScrollOffsetRef.current = null;

    if (!path || !offset) return;

    persistScrollOffsets((current) => {
      const previous = current[path];
      if (previous && previous.x === offset.x && previous.y === offset.y) {
        return current;
      }
      return { ...current, [path]: offset };
    });
  }, [persistScrollOffsets]);

  const scheduleScrollOffsetPersist = useCallback(
    (path: string, offset: ScrollOffset) => {
      if (
        pendingScrollPathRef.current !== null &&
        pendingScrollPathRef.current !== path
      ) {
        flushPendingScrollOffset();
      }

      pendingScrollPathRef.current = path;
      pendingScrollOffsetRef.current = normalizeScrollOffset(offset);

      if (scrollPersistTimerRef.current !== null) {
        window.clearTimeout(scrollPersistTimerRef.current);
      }

      scrollPersistTimerRef.current = window.setTimeout(() => {
        flushPendingScrollOffset();
      }, SCROLL_OFFSET_SAVE_DELAY_MS);
    },
    [flushPendingScrollOffset],
  );

  const updateCurrentHooks = useCallback(
    (updater: (current: WatchHook[]) => WatchHook[]) => {
      if (!selectedPdf) return;
      setHookStatuses({});

      persistHistory((current) =>
        current.map((entry) =>
          entry.path === selectedPdf.path
            ? { ...entry, hooks: updater(entry.hooks) }
            : entry,
        ),
      );
    },
    [persistHistory, selectedPdf],
  );

  const upsertHistory = useCallback(
    (selection: PdfSelection) => {
      persistHistory((current) => {
        const existing = current.find((entry) => entry.path === selection.path);
        return upsertWatchHistoryEntry(current, {
          path: selection.path,
          fileName: selection.fileName,
          lastOpenedAt: new Date().toISOString(),
          hooks: existing?.hooks ?? [],
        });
      });
    },
    [persistHistory],
  );

  const showReloadToast = useCallback(() => {
    setReloadToastVisible(true);

    if (reloadToastTimerRef.current !== null) {
      window.clearTimeout(reloadToastTimerRef.current);
    }
    reloadToastTimerRef.current = window.setTimeout(() => {
      setReloadToastVisible(false);
      reloadToastTimerRef.current = null;
    }, RELOAD_TOAST_VISIBLE_MS);
  }, []);

  // Opening settings on purpose clears the auto-open flag so a later
  // "PDF is back" event will not yank a deliberately-open sheet shut.
  const openSettings = useCallback(() => {
    settingsAutoOpenedRef.current = false;
    setIsSettingsOpen(true);
  }, []);

  const closeSettings = useCallback(() => {
    settingsAutoOpenedRef.current = false;
    setIsSettingsOpen(false);
  }, []);

  const handleLoadSelection = useCallback(
    (result: PdfSelection, source: WatchSource) => {
      flushPendingScrollOffset();
      setFinding(false);
      setHookStatuses({});
      setHookPathStatuses({});
      setSelectedPdf(result);
      setPathInput(result.path);
      setStatusTone("live");
      setStatusText(watchSourceMessage(result, source));
      setLastReloadedAt(result.lastModifiedMs);
      setHistoryError(null);
      // The inspector sits beside the PDF, so a deliberately opened one stays
      // open for hook setup; only a sheet forced open by an outage closes.
      if (settingsAutoOpenedRef.current) {
        settingsAutoOpenedRef.current = false;
        setIsSettingsOpen(false);
      }
      setRecentsOpen(false);
      void savePreference("watchPath", result.path);
      upsertHistory(result);
    },
    [flushPendingScrollOffset, savePreference, upsertHistory],
  );

  useEffect(() => {
    if (!isTauri()) return;

    let cancelled = false;
    let unlistenPdf: (() => void) | undefined;
    let unlistenHook: (() => void) | undefined;

    listen<PdfWatchEvent>(PDF_WATCH_EVENT, (event) => {
      if (cancelled) return;
      const next = event.payload;
      if (next.status === "updated") {
        setSelectedPdf((current) => {
          if (!current || current.path !== next.path) return current;
          return {
            path: next.path,
            fileName: next.fileName,
            revision: next.revision,
            lastModifiedMs: current.lastModifiedMs,
          };
        });
        setStatusTone("live");
        setStatusText(`${next.fileName} reloaded from disk.`);
        setLastReloadedAt(Date.now());
        showReloadToast();
        // The watched PDF is available again: auto-hide the settings sheet
        // if it was force-opened by a prior missing/error event.
        if (settingsAutoOpenedRef.current) {
          settingsAutoOpenedRef.current = false;
          setIsSettingsOpen(false);
        }
        return;
      }

      if (next.status === "removed") {
        setStatusTone("error");
        setStatusText(
          next.message ||
            `${next.fileName} is missing. Restore the file to reload it.`,
        );
        settingsAutoOpenedRef.current = true;
        setIsSettingsOpen(true);
        return;
      }

      if (next.status === "error") {
        setStatusTone("error");
        setStatusText(next.message || "The file watcher reported an error.");
        settingsAutoOpenedRef.current = true;
        setIsSettingsOpen(true);
      }
    }).then((cleanup) => {
      if (cancelled) cleanup();
      else unlistenPdf = cleanup;
    });

    listen<HookStatus>(HOOK_STATUS_EVENT, (event) => {
      if (cancelled) return;
      const payload = event.payload;
      setHookStatuses((current) => ({
        ...current,
        [payload.hookId]: payload,
      }));
    }).then((cleanup) => {
      if (cancelled) cleanup();
      else unlistenHook = cleanup;
    });

    return () => {
      cancelled = true;
      void unlistenPdf?.();
      void unlistenHook?.();
    };
  }, [showReloadToast]);

  useEffect(() => {
    if (!isTauri()) return;

    let cancelled = false;

    const restorePreferences = async () => {
      try {
        const store = await getStore();
        const [
          savedPath,
          savedZoom,
          savedHistory,
          storedScrollOffsets,
          savedTheme,
        ] = await Promise.all([
          store?.get<string>("watchPath"),
          store?.get<number>("zoom"),
          store?.get<WatchHistoryEntry[]>("watchHistory"),
          store?.get<Record<string, ScrollOffset>>("scrollOffsets"),
          store?.get<string>("theme"),
        ]);

        if (cancelled) return;

        if (savedZoom !== undefined) {
          setZoom(clampZoom(savedZoom));
        }

        if (isTheme(savedTheme)) {
          setTheme(savedTheme);
        }

        const normalizedHistory = (savedHistory ?? []).map((entry) => ({
          ...entry,
          hooks: (entry.hooks ?? []).map((hook) => ({
            id: hook.id || createHookId(),
            watchPath: hook.watchPath ?? "",
            command: hook.command ?? "",
            executionPath: hook.executionPath || DEFAULT_HOOK_EXECUTION_PATH,
            enabled: hook.enabled ?? true,
          })),
        }));

        setWatchHistory(normalizedHistory);
        setSavedScrollOffsets(
          Object.fromEntries(
            Object.entries(storedScrollOffsets ?? {}).map(([path, offset]) => [
              path,
              normalizeScrollOffset(offset),
            ]),
          ),
        );

        if (savedPath) {
          setPathInput(savedPath);
          setStatusText("Restoring the saved PDF watch path...");

          try {
            const result = await invoke<PdfSelection>("watch_pdf_path", {
              path: savedPath,
            });

            if (cancelled) return;
            handleLoadSelection(result, "restore");
          } catch (error) {
            if (cancelled) return;
            setStatusTone("error");
            setStatusText(
              errorText(error, "Unable to restore the saved PDF path."),
            );
            settingsAutoOpenedRef.current = true;
            setIsSettingsOpen(true);
          }
        }
      } catch (error) {
        if (!cancelled) {
          setStatusTone("error");
          setStatusText(
            `Unable to restore saved viewer preferences: ${errorText(error, "unknown error")}`,
          );
        }
      } finally {
        if (!cancelled) {
          setPreferencesLoaded(true);
        }
      }
    };

    void restorePreferences();

    return () => {
      cancelled = true;
      flushPendingScrollOffset();
      const store = storeRef.current;
      storeRef.current = null;
      void store?.close().catch(() => {});

      if (reloadToastTimerRef.current !== null) {
        window.clearTimeout(reloadToastTimerRef.current);
        reloadToastTimerRef.current = null;
      }
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!preferencesLoaded || !isTauri()) return;
    void savePreference("zoom", zoom);
  }, [preferencesLoaded, zoom, savePreference]);

  useEffect(() => {
    if (!preferencesLoaded || !isTauri()) return;
    void savePreference("theme", theme);
  }, [preferencesLoaded, theme, savePreference]);

  useEffect(() => {
    if (!preferencesLoaded || !isTauri()) return;

    const hooks = currentHistoryEntry?.hooks ?? [];
    void invoke("set_active_hooks", { hooks }).catch((error) => {
      setStatusTone("error");
      setStatusText(errorText(error, "Unable to configure active hooks."));
    });
  }, [
    preferencesLoaded,
    currentHistoryEntry?.path,
    currentHistoryEntry?.hooks,
  ]);

  const historyPathsKey = useMemo(
    () =>
      watchHistory
        .map((entry) => entry.path)
        .sort()
        .join("\n"),
    [watchHistory],
  );

  useEffect(() => {
    if (!isTauri()) return;

    const paths = watchHistory.map((entry) => entry.path);

    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const run = async () => {
      setIsCheckingHistory(true);
      setHistoryError(null);

      try {
        unlisten = await listen<HistoryPathStatus>(
          HISTORY_PATH_EVENT,
          (event) => {
            if (cancelled) return;
            const { path, fileName, exists } = event.payload;
            setHistoryStatuses((current) => {
              const previous = current[path];
              if (previous && previous.exists === exists) return current;
              return {
                ...current,
                [path]: { path, fileName, exists },
              };
            });
          },
        );

        if (cancelled) {
          void unlisten();
          return;
        }

        if (paths.length === 0) {
          await invoke("set_history_watchers", { paths: [] });
          if (!cancelled) {
            setHistoryStatuses({});
          }
          return;
        }

        await invoke("set_history_watchers", { paths });
      } catch (error) {
        if (cancelled) return;
        setHistoryError(
          errorText(error, "Unable to refresh saved history availability."),
        );
      } finally {
        if (!cancelled) setIsCheckingHistory(false);
      }
    };

    void run();

    return () => {
      cancelled = true;
      void unlisten?.();
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [historyPathsKey]);

  useEffect(() => {
    if (!isTauri()) return;
    if (!recentsOpen && !isSettingsOpen) return;
    if (watchHistory.length === 0) return;

    const paths = watchHistory.map((entry) => entry.path);
    void invoke("set_history_watchers", { paths }).catch(() => {});
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [recentsOpen, isSettingsOpen, historyPathsKey]);

  useEffect(() => {
    if (!isTauri()) return;

    let cancelled = false;
    let unlisten: (() => void) | undefined;

    const attach = async () => {
      try {
        unlisten = await getCurrentWebviewWindow().listen<unknown>(
          "tauri://focus",
          () => {
            if (cancelled) return;
            const paths = watchHistory.map((entry) => entry.path);
            if (paths.length === 0) return;
            void invoke("set_history_watchers", { paths }).catch(() => {});
          },
        );
        if (cancelled) {
          void unlisten();
        }
      } catch {
        // Window focus event unavailable in this runtime; skip silently.
      }
    };

    void attach();

    return () => {
      cancelled = true;
      void unlisten?.();
    };
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [historyPathsKey]);

  useEffect(() => {
    if (!isTauri()) return;

    const hooks = currentHistoryEntry?.hooks ?? [];
    if (hooks.length === 0) return;

    let cancelled = false;

    const refreshHookPathStatuses = async () => {
      try {
        const results = await invoke<HistoryPathStatus[]>(
          "check_history_paths",
          {
            paths: hooks.map((hook) => hook.watchPath),
            requirePdf: false,
          },
        );

        if (cancelled) return;

        setHookPathStatuses(
          Object.fromEntries(
            hooks.map((hook, index) => [
              hook.id,
              results[index] ?? {
                path: hook.watchPath,
                fileName: "",
                exists: false,
              },
            ]),
          ),
        );
      } catch (error) {
        if (cancelled) return;
        console.error("Failed to refresh hook path statuses:", error);
      }
    };

    void refreshHookPathStatuses();

    return () => {
      cancelled = true;
    };
  }, [currentHistoryEntry?.path, currentHistoryEntry?.hooks]);

  const handleSelectPdf = useCallback(async () => {
    if (!ensureTauri()) return;

    setIsPicking(true);
    try {
      const result = await invoke<PdfSelection | null>("pick_pdf_path");

      if (!result) {
        setStatusTone(selectedPdf ? "live" : "idle");
        setStatusText(
          selectedPdf
            ? "Selection cancelled. The current watcher is still active."
            : "Selection cancelled.",
        );
        return;
      }

      handleLoadSelection(result, "picker");
    } catch (error) {
      setStatusTone("error");
      setStatusText(
        errorText(error, "Unable to select or watch the PDF file."),
      );
    } finally {
      setIsPicking(false);
    }
  }, [ensureTauri, handleLoadSelection, selectedPdf]);

  const handleWatchPath = useCallback(
    async (path: string) => {
      if (!ensureTauri()) return;

      setIsWatchingPath(true);
      try {
        const result = await invoke<PdfSelection>("watch_pdf_path", {
          path,
        });
        handleLoadSelection(result, "path");
      } catch (error) {
        setStatusTone("error");
        setStatusText(
          errorText(error, "Unable to watch the PDF at that path."),
        );
      } finally {
        setIsWatchingPath(false);
      }
    },
    [ensureTauri, handleLoadSelection],
  );

  const handlePathSubmit = useCallback(
    async (event: React.FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      await handleWatchPath(pathInput);
    },
    [handleWatchPath, pathInput],
  );

  const handleViewerError = useCallback((error: unknown) => {
    setStatusTone("error");
    setStatusText(errorText(error, "Unable to display the selected PDF."));
  }, []);

  const handleZoom = useCallback(
    (direction: -1 | 1) => {
      const viewer = viewerRef.current;
      if (viewer)
        void (direction === 1 ? viewer.zoomIn() : viewer.zoomOut()).catch(
          handleViewerError,
        );
    },
    [handleViewerError],
  );

  const handleReload = useCallback(() => {
    // Rust watcher revisions are unsigned. Keep manual requests distinct.
    setSelectedPdf(
      (current) =>
        current && { ...current, revision: Math.min(0, current.revision) - 1 },
    );
  }, []);

  const openFind = useCallback(() => {
    setFinding(true);
    findRef.current?.select();
  }, []);

  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if (
        !event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.defaultPrevented ||
        event.isComposing
      )
        return;
      const target = event.composedPath()[0];
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("input,textarea,select,[contenteditable=true]"))
      )
        return;
      const key = event.key.toLowerCase();
      if (event.shiftKey && key !== "+") return;
      if (key === "o") void handleSelectPdf();
      else if (key === ",") openSettings();
      else if (key === "k" || key === "p") setRecentsOpen(true);
      else if (!selectedPdf) return;
      else if (key === "f") openFind();
      else if (key === "r") handleReload();
      else if (key === "+" || key === "=") handleZoom(1);
      else if (key === "-") handleZoom(-1);
      else if (key === "0")
        void viewerRef.current
          ?.applyViewState({ scale: 1 })
          .catch(handleViewerError);
      else return;
      event.preventDefault();
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [
    handleSelectPdf,
    openSettings,
    selectedPdf,
    openFind,
    handleReload,
    handleZoom,
    handleViewerError,
  ]);

  useEffect(() => {
    if (!isTauri()) return;
    let cancelled = false;
    const unlisten = getCurrentWebview().onDragDropEvent(({ payload }) => {
      if (cancelled || payload.type === "over") return;
      const file =
        payload.type === "leave"
          ? undefined
          : payload.paths.find((path) => /\.pdf$/i.test(path));
      setDragging(payload.type === "enter" && !!file);
      if (payload.type === "drop" && file) void handleWatchPath(file);
    });
    void unlisten.catch((error) => {
      if (!cancelled) handleViewerError(error);
    });
    return () => {
      cancelled = true;
      void unlisten.then(
        (dispose) => dispose(),
        () => {},
      );
    };
  }, [handleWatchPath, handleViewerError]);

  const handleRemoveHistoryEntry = useCallback(
    async (path: string) => {
      if (pendingScrollPathRef.current === path) {
        pendingScrollPathRef.current = null;
        pendingScrollOffsetRef.current = null;
        if (scrollPersistTimerRef.current !== null) {
          window.clearTimeout(scrollPersistTimerRef.current);
          scrollPersistTimerRef.current = null;
        }
      }

      persistHistory((current) => removeWatchHistoryEntry(current, path));
      persistScrollOffsets((current) => {
        if (!(path in current)) return current;
        const nextOffsets = { ...current };
        delete nextOffsets[path];
        return nextOffsets;
      });
      setHistoryStatuses((current) => {
        const next = { ...current };
        delete next[path];
        return next;
      });

      if (selectedPdf?.path === path) {
        await savePreference("watchPath", "");
        setStatusTone("idle");
        setStatusText(
          `${selectedPdf.fileName} is still open in this session, but it will not auto-restore next time.`,
        );
      }
    },
    [persistHistory, persistScrollOffsets, savePreference, selectedPdf],
  );

  const handleSelectHistoryEntry = useCallback(
    async (path: string) => {
      setPathInput(path);
      setRecentsOpen(false);
      await handleWatchPath(path);
    },
    [handleWatchPath],
  );

  const handleAddHook = useCallback(() => {
    updateCurrentHooks((current) => [...current, createEmptyHook()]);
    openSettings();
  }, [updateCurrentHooks, openSettings]);

  const handleUpdateHook = useCallback(
    (hookId: string, patch: Partial<WatchHook>) => {
      updateCurrentHooks((current) =>
        current.map((hook) =>
          hook.id === hookId ? { ...hook, ...patch } : hook,
        ),
      );
    },
    [updateCurrentHooks],
  );

  const handleRemoveHook = useCallback(
    (hookId: string) => {
      updateCurrentHooks((current) =>
        current.filter((hook) => hook.id !== hookId),
      );
      setHookPathStatuses((current) => {
        const next = { ...current };
        delete next[hookId];
        return next;
      });
    },
    [updateCurrentHooks],
  );

  const handleToggleHook = useCallback(
    (hookId: string, nextEnabled: boolean) => {
      handleUpdateHook(hookId, { enabled: nextEnabled });
    },
    [handleUpdateHook],
  );

  const handleCopyHooksFromTemplate = useCallback(() => {
    if (!currentHistoryEntry || !copySourcePath) return;

    const source = watchHistory.find((entry) => entry.path === copySourcePath);
    if (!source || source.hooks.length === 0) return;

    const clonedHooks = source.hooks.map((hook) => ({
      ...hook,
      id: createHookId(),
    }));

    updateCurrentHooks((current) => [...current, ...clonedHooks]);
    setCopySourcePath("");
    setStatusTone("idle");
    setStatusText(
      `Copied ${clonedHooks.length} hook${
        clonedHooks.length === 1 ? "" : "s"
      } from ${source.fileName}.`,
    );
  }, [copySourcePath, currentHistoryEntry, updateCurrentHooks, watchHistory]);

  const handleToggleTheme = useCallback(() => {
    setTheme((current) =>
      current === "light" ? "dark" : current === "dark" ? "system" : "light",
    );
  }, []);

  const handleToggleHookDock = useCallback(() => {
    setHookDockExpanded((current) => !current);
  }, []);

  const handleOpenRecentsPicker = useCallback(() => {
    setRecentsOpen(false);
    void handleSelectPdf();
  }, [handleSelectPdf]);

  const [measuredDockHeight, setDockHeight] = useState(0);
  const dockVisible = Boolean(currentHistoryEntry);
  const dockHeight = dockVisible ? measuredDockHeight : 0;

  useEffect(() => {
    if (!dockVisible) return;

    const root = document.querySelector<HTMLElement>("[data-rtpdf-hook-dock]");
    if (!root) return;

    const update = () => setDockHeight(root.offsetHeight);
    update();

    const observer = new ResizeObserver(update);
    observer.observe(root);
    return () => observer.disconnect();
  }, [dockVisible, hookDockExpanded]);

  const ambientBottomOffset = dockVisible ? dockHeight + 24 : 24;

  return (
    <main
      className="rtpdf-app-shell"
      style={themeVars(appearance)}
      data-theme={appearance}
    >
      <Toolbar
        fileName={selectedPdf?.fileName ?? null}
        fileWatching={Boolean(selectedPdf)}
        recentsOpen={recentsOpen}
        onToggleRecents={() => setRecentsOpen((current) => !current)}
        recentsCount={watchHistory.length}
        zoomPercent={zoomPercent}
        onZoom={handleZoom}
        onFit={(mode) =>
          void viewerRef.current?.fitToView(mode).catch(handleViewerError)
        }
        thumbnails={thumbnails}
        onToggleThumbnails={() => setThumbnails((current) => !current)}
        onReload={handleReload}
        onOpen={handleSelectPdf}
        onSearch={openFind}
        onPrint={() =>
          void viewerRef.current?.printRenderedHtml().catch(handleViewerError)
        }
        zoomDisabled={!selectedPdf}
        showStatusPill={true}
        statusTone={statusTone}
        statusLabel={statusLabel}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        settingsOpen={isSettingsOpen}
        onToggleSettings={isSettingsOpen ? closeSettings : openSettings}
        recentsSlot={
          <RecentsDropdown
            open={recentsOpen}
            history={watchHistory}
            currentPath={selectedPdf?.path ?? null}
            historyStatuses={historyStatuses}
            nowMs={tickNow}
            onSelect={(path) => void handleSelectHistoryEntry(path)}
            onRemove={handleRemoveHistoryEntry}
            onPickNew={handleOpenRecentsPicker}
            onClose={() => setRecentsOpen(false)}
          />
        }
      />

      <div className="rtpdf-canvas">
        <div className="rtpdf-stage">
          {selectedPdf ? (
            <div
              className="rtpdf-canvas__viewer"
              style={{ bottom: dockHeight ? dockHeight + 22 : 0 }}
            >
              <PdfViewer
                path={selectedPdf.path}
                fileName={selectedPdf.fileName}
                revision={selectedPdf.revision}
                readBytes={readPdfBytes}
                viewerRef={viewerRef}
                thumbnails={thumbnails}
                theme={appearance}
                initialScrollOffset={
                  savedScrollOffsets[selectedPdf.path] ?? ZERO_SCROLL_OFFSET
                }
                zoom={zoom}
                onRendered={() => {
                  if (selectedPdf.revision >= 0) return;
                  setStatusTone("live");
                  setStatusText(`${selectedPdf.fileName} reloaded from disk.`);
                  setLastReloadedAt(Date.now());
                  showReloadToast();
                }}
                onLoadError={handleViewerError}
                onZoomChange={setZoom}
                onScrollChange={(offset) => {
                  if (currentHistoryEntry)
                    scheduleScrollOffsetPersist(selectedPdf.path, offset);
                }}
              />
              {finding && (
                <PdfSearch
                  inputRef={findRef}
                  viewerRef={viewerRef}
                  onClose={() => setFinding(false)}
                  onError={handleViewerError}
                />
              )}
            </div>
          ) : (
            <div className="rtpdf-empty">
              <div
                className="rtpdf-empty__card"
                style={{ background: "var(--menu-bg)" }}
              >
                <span className="rtpdf-eyebrow">Realtime PDF</span>
                <h1>Watch a PDF</h1>
                <p>
                  Drop a PDF anywhere in this window. Your preview updates each
                  time you save.
                </p>
                <button
                  className="rtpdf-empty__cta"
                  disabled={isPicking || isWatchingPath}
                  onClick={handleSelectPdf}
                  type="button"
                >
                  Open PDF…　⌘O
                </button>
                {watchHistory
                  .filter(
                    (entry) => historyStatuses[entry.path]?.exists !== false,
                  )
                  .slice(0, 3)
                  .map((entry) => (
                    <button
                      type="button"
                      className="rtpdf-recents-item"
                      key={entry.path}
                      title={entry.path}
                      onClick={() => void handleSelectHistoryEntry(entry.path)}
                      style={{
                        display: "block",
                        width: "100%",
                        marginTop: 10,
                        borderRadius: 8,
                        padding: "7px 12px",
                        background: "transparent",
                        textAlign: "left",
                        cursor: "pointer",
                        fontSize: 13,
                        color: "var(--ink)",
                        overflow: "hidden",
                        whiteSpace: "nowrap",
                        textOverflow: "ellipsis",
                      }}
                    >
                      {entry.fileName}
                      <span
                        style={{
                          display: "block",
                          fontSize: 11,
                          color: "var(--ink-muted)",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                          direction: "rtl",
                        }}
                      >
                        {shrinkPath(entry.path)}
                      </span>
                    </button>
                  ))}
              </div>
            </div>
          )}
          {statusTone === "error" && !isSettingsOpen && (
            <button
              type="button"
              onClick={openSettings}
              style={{
                position: "absolute",
                bottom: ambientBottomOffset + 36,
                left: "10%",
                width: "80%",
                padding: 10,
                borderRadius: 10,
                background: "var(--menu-bg)",
                color: "var(--danger)",
                cursor: "pointer",
                zIndex: 12,
              }}
            >
              {statusText}
            </button>
          )}

          <ReloadToast
            visible={reloadToastVisible}
            fileName={selectedPdf?.fileName ?? null}
          />

          <AmbientReloadIndicator
            label={reloadAgoLabel}
            bottomOffset={ambientBottomOffset}
            tone={
              statusTone === "error"
                ? "error"
                : statusTone === "live"
                  ? "live"
                  : "idle"
            }
          />

          <HookDock
            visible={Boolean(currentHistoryEntry)}
            hooks={currentHistoryEntry?.hooks ?? []}
            hookStatuses={hookStatuses}
            expanded={hookDockExpanded}
            onToggleExpanded={handleToggleHookDock}
            onToggleHook={handleToggleHook}
            onAddHook={handleAddHook}
            onOpenSettings={openSettings}
          />
        </div>

        <SettingsSheet
          open={isSettingsOpen}
          onClose={closeSettings}
          selectedPdf={
            selectedPdf
              ? { path: selectedPdf.path, fileName: selectedPdf.fileName }
              : null
          }
          watchTone={statusTone}
          watchMessage={statusText}
          pathInput={pathInput}
          onPathInputChange={setPathInput}
          onPickPdf={handleSelectPdf}
          onPathSubmit={handlePathSubmit}
          isPicking={isPicking}
          isWatchingPath={isWatchingPath}
          watchHistory={watchHistory}
          historyStatuses={historyStatuses}
          isCheckingHistory={isCheckingHistory}
          historyError={historyError}
          onOpenHistory={() => setRecentsOpen(true)}
          currentHistoryEntry={currentHistoryEntry}
          templateCandidates={templateCandidates}
          copySourcePath={copySourcePath}
          onCopySourceChange={setCopySourcePath}
          onCopyHooks={handleCopyHooksFromTemplate}
          onAddHook={handleAddHook}
          onUpdateHook={handleUpdateHook}
          onRemoveHook={handleRemoveHook}
          onToggleHook={handleToggleHook}
          hookStatuses={hookStatuses}
          hookPathStatuses={hookPathStatuses}
          updateCheckerSlot={
            isTauriClient ? (
              <UpdateChecker
                state={updateState}
                nowMs={tickNow}
                onCheck={checkForUpdates}
                onInstall={installUpdate}
              />
            ) : null
          }
        />
      </div>

      {dragging && (
        <div
          role="status"
          style={{
            position: "fixed",
            inset: 12,
            zIndex: 100,
            pointerEvents: "none",
            display: "grid",
            placeItems: "center",
            background: "var(--accent-soft)",
            border: "2px dashed var(--accent)",
            borderRadius: 16,
            animation: "rtpdf-fadeIn 120ms ease-out",
          }}
        >
          <strong
            style={{
              padding: "12px 18px",
              borderRadius: 10,
              background: "var(--menu-bg)",
            }}
          >
            Drop to watch PDF
          </strong>
        </div>
      )}
      <span aria-live="polite" className="rtpdf-sr-only">
        {statusText}
      </span>
    </main>
  );
}
