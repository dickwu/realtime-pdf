"use client";

import dynamic from "next/dynamic";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import type { FileViewerHandle, ViewerViewState } from "@file-viewer/react";
import { pdfRenderer } from "@file-viewer/renderer-pdf";
import type { ScrollOffset } from "@/lib/pdf";
import type { Theme } from "@/lib/theme";

const FileViewer = dynamic(
  async () => {
    const { FileViewer: Viewer } = await import("@file-viewer/react");
    return function ClientViewer({
      onMount,
    }: {
      onMount: (viewer: FileViewerHandle | null) => void;
    }) {
      return <Viewer ref={onMount} />;
    };
  },
  { ssr: false },
);

type Props = {
  path: string;
  fileName: string;
  revision: number;
  thumbnails: boolean;
  theme: Theme;
  viewerRef: RefObject<FileViewerHandle | null>;
  readBytes: (path: string) => Promise<ArrayBuffer>;
  initialScrollOffset: ScrollOffset;
  zoom: number;
  onZoomChange: (scale: number) => void;
  onScrollChange: (offset: ScrollOffset) => void;
  onRendered?: () => void;
  onLoadError: (error: unknown) => void;
};

export default function PdfViewer(props: Props) {
  const { path, fileName, revision, theme, thumbnails, viewerRef, readBytes } =
    props;
  const [viewer, setViewer] = useState<FileViewerHandle | null>(null);
  const latest = useRef(props);
  const previous = useRef<{ path: string; state: ViewerViewState } | null>(
    null,
  );
  useLayoutEffect(() => {
    latest.current = props;
  });
  useEffect(() => {
    viewerRef.current = viewer;
    return () => {
      viewerRef.current = null;
    };
  }, [viewer, viewerRef]);

  useEffect(() => {
    // The core API updates the observed theme in place. React option changes
    // would cause the framework adapter to reload the entire document.
    const api = viewer?.getApi();
    if (api && "updateOptions" in api) {
      api.updateOptions({ theme });
      // The browser adapter owns a second theme attribute outside the PDF.
      const shell = api.container.closest<HTMLElement>("[data-viewer-theme]");
      if (shell) shell.dataset.viewerTheme = theme;
    }
  }, [viewer, theme]);

  useEffect(() => {
    if (!viewer) return;
    let cancelled = false;
    let releaseFrame: (() => void) | undefined;
    async function load(controller: FileViewerHandle) {
      const buffer = await readBytes(path);
      if (cancelled) return;
      // Snapshot after disk I/O so scrolling during a read is retained.
      const live = controller.getViewState();
      const { initialScrollOffset, zoom } = latest.current;
      const snapshot =
        previous.current?.path === path
          ? live && live.pageReady !== false
            ? live
            : previous.current.state
          : {
              scale: zoom,
              scroll: {
                left: initialScrollOffset.x,
                top: initialScrollOffset.y,
              },
            };
      const { page, scale, rotation, scroll, navigation } = snapshot;
      const state = { page, scale, rotation, scroll, navigation };
      const refreshing = previous.current?.path === path && live?.pageReady;
      previous.current = { path, state };
      const render = async () => {
        if (cancelled) return;
        await controller.load({
          buffer,
          filename: fileName,
          type: "pdf",
          options: {
            rendererMode: "replace",
            renderers: pdfRenderer,
            locale: "en-US",
            // The adapter reads its options again on every toolbar refresh.
            get theme() {
              return latest.current.theme;
            },
            search: true,
            initialViewState: state,
            // Leave page navigation and rotation to the PDF renderer.
            toolbar: {
              download: false,
              exportHtml: false,
              print: false,
              zoom: false,
              search: false,
              theme: false,
            },
            pdf: {
              streaming: false,
              navigation: true,
              thumbnails,
              zoomToolbar: false,
              workerUrl: "/vendor/pdf/pdf.worker.mjs",
              cMapUrl: "/vendor/pdf/cmaps/",
              standardFontDataUrl: "/vendor/pdf/standard_fonts/",
              wasmUrl: "/vendor/pdf/wasm/",
              cjkFontFallbackPath: "/vendor/pdf/fonts/",
            },
          },
          onEvent(event) {
            if (cancelled) return;
            if (
              event.type === "render-status" &&
              event.payload.state !== "loading"
            ) {
              releaseFrame?.();
              if (event.payload.state === "error")
                latest.current.onLoadError(event.payload.error);
              if (event.payload.state === "ready")
                latest.current.onRendered?.();
            }
            if (event.type !== "view-state-change") return;
            const next = event.payload.state;
            if (next.pageReady === false) return;
            previous.current = { path, state: next };
            if (next.scale) latest.current.onZoomChange(next.scale);
            if (next.scroll)
              latest.current.onScrollChange({
                x: next.scroll.left ?? 0,
                y: next.scroll.top ?? 0,
              });
          },
        });
        if (!cancelled) await controller.applyViewState(state);
      };

      if (!refreshing || !document.startViewTransition) return render();
      // FileViewer clears its surface before PDF.js paints. Keep the last frame
      // until first paint, with a short cap so slow files never block input.
      const transition = document.startViewTransition(
        () =>
          new Promise<void>((resolve) => {
            const timer = window.setTimeout(resolve, 350);
            releaseFrame = () => {
              window.clearTimeout(timer);
              resolve();
            };
            void render().catch((error) => {
              releaseFrame?.();
              if (!cancelled) latest.current.onLoadError(error);
            });
          }),
      );
      void transition.ready.catch(() => {}); // A newer save can interrupt this transition.
    }
    void load(viewer).catch((error) => {
      if (!cancelled) latest.current.onLoadError(error);
    });
    return () => {
      cancelled = true;
      releaseFrame?.();
    };
  }, [viewer, path, fileName, revision, readBytes, thumbnails]);

  return <FileViewer onMount={setViewer} />;
}
