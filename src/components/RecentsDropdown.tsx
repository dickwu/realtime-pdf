"use client";

import {
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { PlusIcon, TrashIcon } from "@/components/Icons";
import { formatLastOpenedRelative, shrinkPath } from "@/lib/theme";
import type { HistoryPathStatus, WatchHistoryEntry } from "@/lib/pdf";

type RecentsDropdownProps = {
  open: boolean;
  history: WatchHistoryEntry[];
  currentPath: string | null;
  historyStatuses: Record<string, HistoryPathStatus>;
  nowMs: number;
  onSelect: (path: string) => void;
  onRemove: (path: string) => void;
  onPickNew: () => void;
  onClose: () => void;
};

const ellipsis: CSSProperties = {
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
};

export default function RecentsDropdown({
  open,
  ...props
}: RecentsDropdownProps) {
  return open ? <HistorySwitcher {...props} /> : null;
}

function HistorySwitcher({
  history,
  currentPath,
  historyStatuses,
  nowMs,
  onSelect,
  onRemove,
  onPickNew,
  onClose,
}: Omit<RecentsDropdownProps, "open">) {
  const panel = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const gridId = useId();
  const [query, setQuery] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const filter = query.trim().toLowerCase();
  const matches = history.filter(
    ({ fileName, path }) =>
      fileName.toLowerCase().includes(filter) ||
      path.toLowerCase().includes(filter) ||
      shrinkPath(path).toLowerCase().includes(filter),
  );
  const available = matches.filter(
    ({ path }) => historyStatuses[path]?.exists !== false,
  );
  const index = available.findIndex(({ path }) => path === cursor);
  const active = available[index] ?? (filter ? available[0] : undefined);
  const activeId = active && gridId + "-" + matches.indexOf(active);

  useEffect(() => {
    const previous = document.activeElement;
    input.current?.focus();
    return () => {
      if (
        previous instanceof HTMLElement &&
        document.activeElement === document.body
      )
        previous.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (activeId)
      document.getElementById(activeId)?.scrollIntoView({ block: "nearest" });
  }, [activeId]);

  useEffect(() => {
    const dismiss = (event: Event) => {
      // The surrounding toolbar group also contains the toggle button.
      if (
        event.target instanceof Node &&
        !panel.current?.parentElement?.contains(event.target)
      )
        onClose();
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !event.isComposing) {
        event.preventDefault();
        event.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    window.addEventListener("keydown", escape, true);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      window.removeEventListener("keydown", escape, true);
    };
  }, [onClose]);

  function navigate(event: ReactKeyboardEvent) {
    if (
      event.nativeEvent.isComposing ||
      event.metaKey ||
      event.altKey ||
      event.ctrlKey
    )
      return;
    if (event.key === "Enter" && event.target === input.current) {
      event.preventDefault();
      const entry = active ?? available[0];
      if (entry) onSelect(entry.path);
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    if (!available.length) return;
    input.current?.focus();
    const start = active ? available.indexOf(active) : -1;
    const next =
      event.key === "ArrowDown"
        ? (start + 1) % available.length
        : start <= 0
          ? available.length - 1
          : start - 1;
    setCursor(available[next].path);
  }

  return (
    <div
      ref={panel}
      role="dialog"
      aria-label="PDF history"
      className="rtpdf-history"
      style={{
        position: "absolute",
        top: 38,
        left: 0,
        zIndex: 41,
        width: 420,
        padding: 8,
        borderRadius: 13,
        border: "0.5px solid var(--menu-border)",
        background: "var(--menu-bg)",
        boxShadow: "0 12px 40px rgba(0,0,0,0.18)",
        backdropFilter: "blur(40px) saturate(180%)",
        WebkitBackdropFilter: "blur(40px) saturate(180%)",
        animation: "rtpdf-menuIn 140ms ease-out",
      }}
    >
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          padding: "4px 6px 10px",
          fontWeight: 600,
          fontSize: 13,
        }}
      >
        History
        <span
          aria-live="polite"
          style={{ fontSize: 11, color: "var(--ink-muted)", fontWeight: 500 }}
        >
          {filter ? matches.length + " of " : ""}
          {history.length} recent {history.length === 1 ? "PDF" : "PDFs"}
        </span>
      </div>
      <input
        ref={input}
        role="combobox"
        onKeyDown={navigate}
        aria-label="Search history"
        aria-expanded="true"
        aria-haspopup="grid"
        aria-controls={gridId}
        aria-activedescendant={activeId}
        aria-autocomplete="list"
        placeholder="Search by filename or path…"
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setCursor(null);
        }}
        style={{
          width: "100%",
          padding: "8px 10px",
          marginBottom: 8,
          background: "var(--input-bg)",
          color: "var(--ink)",
          fontSize: 13,
          borderRadius: 7,
          border: "1px solid var(--pill-border)",
          outline: "none",
        }}
      />
      <div
        id={gridId}
        role="grid"
        tabIndex={-1}
        onKeyDown={navigate}
        aria-label="Recent PDFs"
        style={{ maxHeight: "min(370px, 55vh)", overflowY: "auto" }}
      >
        {matches.map((entry, i) => {
          const { fileName, path, hooks, lastOpenedAt } = entry;
          const missing = historyStatuses[path]?.exists === false;
          const current = path === currentPath;
          const selected = active === entry;
          return (
            <div
              key={path}
              role="row"
              id={gridId + "-" + i}
              aria-selected={selected}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 4,
                borderRadius: 8,
                paddingRight: 5,
                background: selected ? "var(--accent-soft)" : "transparent",
              }}
            >
              <div
                role="gridcell"
                aria-label={fileName}
                style={{ flex: 1, minWidth: 0 }}
              >
                <button
                  type="button"
                  title={path}
                  disabled={missing}
                  aria-current={current || undefined}
                  className="rtpdf-recents-item"
                  onClick={() => onSelect(path)}
                  onFocus={() => setCursor(path)}
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: 12,
                    width: "100%",
                    textAlign: "left",
                    cursor: missing ? "default" : "pointer",
                    background: "transparent",
                    padding: "9px 8px",
                    borderRadius: 7,
                    color: "var(--ink)",
                  }}
                >
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <span
                      style={{
                        display: "flex",
                        gap: 6,
                        alignItems: "center",
                        fontSize: 13,
                        fontWeight: 600,
                      }}
                    >
                      <span
                        style={{
                          ...ellipsis,
                          color: missing ? "var(--ink-muted)" : "var(--ink)",
                        }}
                      >
                        {fileName}
                      </span>
                      {current && (
                        <span style={{ color: "var(--accent)", fontSize: 11 }}>
                          {missing ? "Current" : "Watching"}
                        </span>
                      )}
                      {missing && (
                        <span style={{ color: "var(--danger)", fontSize: 11 }}>
                          Missing
                        </span>
                      )}
                    </span>
                    <span
                      dir="rtl"
                      style={{
                        ...ellipsis,
                        display: "block",
                        marginTop: 3,
                        fontSize: 11.5,
                        color: "var(--ink-muted)",
                      }}
                    >
                      <span dir="ltr">{shrinkPath(path)}</span>
                    </span>
                  </span>
                  <span
                    style={{
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "flex-end",
                      gap: 3,
                      fontSize: 11,
                      color: "var(--ink-muted)",
                    }}
                  >
                    <time dateTime={lastOpenedAt}>
                      {formatLastOpenedRelative(lastOpenedAt, nowMs)}
                    </time>
                    {hooks.length > 0 && (
                      <span
                        style={{
                          borderRadius: 5,
                          padding: "1px 5px",
                          background: "var(--muted-bg)",
                          fontWeight: 500,
                        }}
                      >
                        {hooks.length} {hooks.length === 1 ? "hook" : "hooks"}
                      </span>
                    )}
                  </span>
                </button>
              </div>
              <div role="gridcell">
                <button
                  type="button"
                  aria-label={`Remove ${fileName} from history`}
                  title={`Remove ${path} and its saved hooks from history`}
                  className="rtpdf-history-remove"
                  onClick={() => {
                    input.current?.focus();
                    onRemove(path);
                  }}
                  style={{
                    display: "grid",
                    placeItems: "center",
                    cursor: "pointer",
                    background: "transparent",
                    color: "var(--ink-muted)",
                    borderRadius: 6,
                    width: 26,
                    height: 26,
                  }}
                >
                  <TrashIcon />
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {!matches.length && (
        <div
          role="status"
          style={{
            textAlign: "center",
            padding: "24px 8px",
            fontSize: 13,
            color: "var(--ink-muted)",
            animation: "rtpdf-fadeIn 140ms ease-out",
          }}
        >
          {history.length ? "No matching PDFs" : "No recent PDFs yet"}
        </div>
      )}
      <div
        style={{
          borderTop: "0.5px solid var(--menu-border)",
          marginTop: 6,
          paddingTop: 6,
        }}
      >
        <button
          type="button"
          onClick={onPickNew}
          className="rtpdf-recents-item"
          style={{
            display: "flex",
            gap: 8,
            alignItems: "center",
            background: "transparent",
            color: "var(--accent)",
            cursor: "pointer",
            fontSize: 13,
            fontWeight: 600,
            padding: 8,
            borderRadius: 7,
            width: "100%",
          }}
        >
          <PlusIcon /> Open PDF…{" "}
          <span
            aria-hidden="true"
            style={{
              marginLeft: "auto",
              fontWeight: 500,
              color: "var(--ink-muted)",
            }}
          >
            ⌘O
          </span>
        </button>
      </div>
    </div>
  );
}
