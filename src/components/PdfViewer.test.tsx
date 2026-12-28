import {
  createRef,
  lazy,
  Suspense,
  useImperativeHandle,
  type ComponentProps,
  type ComponentType,
  type Ref,
} from "react";
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { FileViewerHandle, ViewerViewState } from "@file-viewer/react";
import PdfViewer from "./PdfViewer";

vi.mock("next/dynamic", () => ({
  default: (load: () => Promise<ComponentType>, options: { ssr: boolean }) => {
    if (options.ssr !== false)
      throw new Error("FileViewer must be client-only");
    return lazy(async () => ({ default: await load() }));
  },
}));

vi.mock("@file-viewer/renderer-pdf", () => ({ pdfRenderer: { type: "pdf" } }));

type Load = {
  buffer: ArrayBuffer;
  options: { initialViewState: ViewerViewState };
  onEvent: (event: unknown) => void;
};
const updateOptions = vi.fn();
const shell = document.createElement("div");
shell.dataset.viewerTheme = "light";
const container = document.createElement("div");
shell.append(container);
const controller = {
  load: vi.fn<(_: Load) => Promise<void>>(),
  applyViewState: vi.fn(),
  getApi: () => ({ updateOptions, container }),
  getViewState: vi.fn<() => ViewerViewState | null>(),
};

vi.mock("@file-viewer/react", () => ({
  FileViewer: ({ ref }: { ref: Ref<typeof controller> }) => {
    useImperativeHandle(ref, () => controller, []);
    return <div data-testid="viewer" />;
  },
}));

type Props = ComponentProps<typeof PdfViewer>;
const saved = { scale: 1.25, scroll: { left: 14, top: 240 } };
const live = {
  page: 4,
  rotation: 90,
  scale: 2,
  scroll: { left: 104, top: 1500 },
};
const bytes = (revision: number) =>
  new Uint8Array([37, 80, 68, 70, revision]).buffer;
function setup(
  readBytes = vi.fn<Props["readBytes"]>().mockResolvedValue(bytes(1)),
) {
  const props = {
    path: "/docs/example.pdf",
    fileName: "example.pdf",
    revision: 1,
    viewerRef: createRef<FileViewerHandle>(),
    zoom: saved.scale,
    initialScrollOffset: { x: saved.scroll.left, y: saved.scroll.top },
    theme: "light",
    thumbnails: true,
    readBytes,
    onScrollChange: vi.fn(),
    onZoomChange: vi.fn(),
    onLoadError: vi.fn(),
  } satisfies Props;
  const element = (overrides: Partial<Props>) => (
    <Suspense fallback={null}>
      <PdfViewer {...props} {...overrides} />
    </Suspense>
  );
  const view = render(element({}));
  return {
    ...props,
    ...view,
    update: (changes: Partial<Props>) => view.rerender(element(changes)),
  };
}
const loaded = (count = 1) =>
  waitFor(() => expect(controller.applyViewState).toHaveBeenCalledTimes(count));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe("PdfViewer", () => {
  it("loads PDF bytes with local assets, navigation, search and saved zoom and scroll", async () => {
    const view = setup();
    await loaded();
    expect(view.viewerRef.current).toBe(controller);
    expect(view.readBytes).toHaveBeenCalledWith(view.path);
    const request = controller.load.mock.calls[0][0];
    expect(request).toMatchObject({
      type: "pdf",
      filename: view.fileName,
      buffer: bytes(1),
      options: {
        theme: "light",
        search: true,
        initialViewState: saved,
        rendererMode: "replace",
        pdf: {
          navigation: true,
          thumbnails: true,
          streaming: false,
          zoomToolbar: false,
          workerUrl: "/vendor/pdf/pdf.worker.mjs",
          cMapUrl: "/vendor/pdf/cmaps/",
          standardFontDataUrl: "/vendor/pdf/standard_fonts/",
          wasmUrl: "/vendor/pdf/wasm/",
          cjkFontFallbackPath: "/vendor/pdf/fonts/",
        },
      },
    });
    expect(request).not.toHaveProperty("url");
    expect(controller.applyViewState).toHaveBeenCalledWith(
      expect.objectContaining(saved),
    );
    view.unmount();
    expect(view.viewerRef.current).toBeNull();
  });
  it("reuses the viewer and restores the latest live position after reading fresh bytes", async () => {
    const view = setup();
    await loaded();
    const node = view.getByTestId("viewer");
    const pending = Promise.withResolvers<ArrayBuffer>();
    view.readBytes.mockReturnValueOnce(pending.promise);
    view.update({ revision: 2, thumbnails: false });
    controller.getViewState.mockReturnValue(live);
    const revision = bytes(2);
    await act(async () => pending.resolve(revision));
    await loaded(2);
    expect(controller.load.mock.calls[1][0].buffer).toBe(revision);
    expect(controller.load.mock.calls[1][0].options).toMatchObject({
      initialViewState: live,
      pdf: { thumbnails: false },
    });
    expect(controller.applyViewState).toHaveBeenLastCalledWith(
      expect.objectContaining(live),
    );
    expect(view.getByTestId("viewer")).toBe(node);
  });
  it("keeps the last frame until PDF.js reports first paint on a live reload", async () => {
    const view = setup();
    await loaded();
    const released = vi.fn();
    const start = vi.fn((update: () => Promise<void>) => ({
      ready: update().then(released),
    }));
    const original = Object.getOwnPropertyDescriptor(
      document,
      "startViewTransition",
    );
    Object.defineProperty(document, "startViewTransition", {
      configurable: true,
      value: start,
    });
    try {
      controller.getViewState.mockReturnValue({ ...live, pageReady: true });
      view.update({ revision: 2 });
      await loaded(2);
      expect(start).toHaveBeenCalledTimes(1);
      expect(released).not.toHaveBeenCalled();
      controller.load.mock.calls[1][0].onEvent({
        type: "render-status",
        payload: { state: "ready", scope: "document" },
      });
      await Promise.resolve();
      expect(released).toHaveBeenCalledOnce();
    } finally {
      if (original)
        Object.defineProperty(document, "startViewTransition", original);
      else Reflect.deleteProperty(document, "startViewTransition");
    }
  });
  it("switches themes without reloading or resetting the view", async () => {
    const view = setup();
    await loaded();
    const node = view.getByTestId("viewer");
    view.update({ theme: "dark" });
    expect(updateOptions).toHaveBeenLastCalledWith({ theme: "dark" });
    expect(shell.dataset.viewerTheme).toBe("dark");
    expect(controller.load.mock.calls[0][0].options).toMatchObject({
      theme: "dark",
    });
    view.update({ theme: "light" });
    expect(shell.dataset.viewerTheme).toBe("light");
    expect(view.getByTestId("viewer")).toBe(node);
    expect(view.readBytes).toHaveBeenCalledTimes(1);
    expect(controller.load).toHaveBeenCalledTimes(1);
    expect(controller.applyViewState).toHaveBeenCalledTimes(1);
  });
  it("ignores pending reads and late events when switching files", async () => {
    const view = setup();
    await loaded();
    const stale = controller.load.mock.calls[0][0];
    controller.getViewState.mockReturnValue(live);
    const pending = Promise.withResolvers<ArrayBuffer>();
    view.readBytes.mockReturnValueOnce(pending.promise);
    view.update({ revision: 2 });
    view.update({
      path: "/other.pdf",
      fileName: "other.pdf",
      initialScrollOffset: { x: 3, y: 42 },
    });
    await loaded(2);
    await act(async () => pending.resolve(bytes(2)));
    stale.onEvent({ type: "view-state-change", payload: { state: live } });
    expect(view.onScrollChange).not.toHaveBeenCalled();
    expect(controller.load).toHaveBeenCalledTimes(2);
    expect(controller.applyViewState.mock.lastCall?.[0]).toEqual({
      scale: saved.scale,
      scroll: { left: 3, top: 42 },
    });
  });
  it("forwards ready view changes and render errors, skipping transient resets", async () => {
    const view = setup();
    await loaded();
    const { onEvent } = controller.load.mock.calls[0][0];
    onEvent({
      type: "view-state-change",
      payload: {
        state: { pageReady: false, scale: 1, scroll: { left: 0, top: 0 } },
      },
    });
    onEvent({ type: "view-state-change", payload: { state: live } });
    expect(view.onZoomChange).toHaveBeenCalledExactlyOnceWith(live.scale);
    expect(view.onScrollChange).toHaveBeenCalledExactlyOnceWith({
      x: 104,
      y: 1500,
    });
    const error = new Error("Invalid document");
    onEvent({ type: "render-status", payload: { state: "error", error } });
    expect(view.onLoadError).toHaveBeenCalledWith(error);
  });
  it("reports Tauri read failures and retries on the next revision", async () => {
    const read = vi
      .fn<Props["readBytes"]>()
      .mockRejectedValueOnce("File missing")
      .mockResolvedValue(bytes(2));
    const view = setup(read);
    await waitFor(() =>
      expect(view.onLoadError).toHaveBeenCalledWith("File missing"),
    );
    expect(controller.load).not.toHaveBeenCalled();
    view.update({ revision: 2 });
    await loaded();
  });
});
