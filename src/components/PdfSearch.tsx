"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import type { FileViewerHandle } from "@file-viewer/react";
import { ToolbarButton } from "./Toolbar";
import { ChevronDown, ChevronUp, CloseIcon } from "./Icons";

export default function PdfSearch({
  viewerRef,
  inputRef,
  onClose,
  onError,
}: {
  viewerRef: RefObject<FileViewerHandle | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  onClose: () => void;
  onError: (error: unknown) => void;
}) {
  const debounce = useRef<number | undefined>(undefined);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState("");
  useEffect(() => {
    inputRef.current?.focus();
  }, [inputRef]);
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer) return;
    const find = () =>
      void (
        query ? viewer.searchDocument(query) : viewer.clearDocumentSearch()
      ).catch(onError);
    debounce.current = window.setTimeout(find, 180);
    const unsubscribe = viewer.subscribe((state, event) => {
      if (event?.type === "render-status" && state.ready && query) find();
      if (event?.type === "search-change" && event.payload.query === query) {
        const { currentIndex, total } = event.payload;
        setResult(total ? `${currentIndex + 1} of ${total}` : "No matches");
      }
    });
    return () => {
      window.clearTimeout(debounce.current);
      unsubscribe();
    };
  }, [query, viewerRef, onError]);
  function move(back: boolean) {
    const viewer = viewerRef.current;
    if (!viewer || !query) return;
    window.clearTimeout(debounce.current);
    const action =
      viewer.getSearchState()?.query !== query
        ? viewer.searchDocument(query)
        : back
          ? viewer.previousSearchResult()
          : viewer.nextSearchResult();
    void action.catch(onError);
  }
  function close() {
    void viewerRef.current?.clearDocumentSearch().catch(onError);
    onClose();
  }
  return (
    <div
      role="search"
      style={{
        position: "absolute",
        top: 8,
        right: 12,
        zIndex: 10,
        padding: 6,
        display: "flex",
        alignItems: "center",
        gap: 4,
        background: "var(--menu-bg)",
        border: "1px solid var(--menu-border)",
        boxShadow: "0 4px 16px var(--pill-border)",
        borderRadius: 10,
      }}
    >
      <input
        aria-label="Find in PDF"
        placeholder="Find in PDF"
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.stopPropagation();
            close();
          }
          if (event.key === "Enter") move(event.shiftKey);
        }}
        ref={inputRef}
        value={query}
        onChange={(event) => {
          setQuery(event.target.value);
          setResult("");
        }}
        style={{
          background: "var(--input-bg)",
          padding: 6,
          borderRadius: 6,
          border: "1px solid var(--pill-border)",
          fontSize: 13,
          width: 160,
        }}
      />
      <span
        aria-live="polite"
        style={{ fontSize: 11, color: "var(--ink-muted)" }}
      >
        {query && result}
      </span>
      <ToolbarButton title="Previous match" onClick={() => move(true)}>
        <ChevronUp />
      </ToolbarButton>
      <ToolbarButton title="Next match" onClick={() => move(false)}>
        <ChevronDown />
      </ToolbarButton>
      <ToolbarButton title="Close search" onClick={close}>
        <CloseIcon />
      </ToolbarButton>
    </div>
  );
}
