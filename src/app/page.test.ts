import React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { check, type DownloadEvent } from "@tauri-apps/plugin-updater";
import Home from "@/app/page";
import type PdfViewer from "@/components/PdfViewer";

const listenMock = vi.fn();
const invokeMock = vi.fn();
const storeGetMock = vi.fn();
const storeSetMock = vi.fn();
const storeCloseMock = vi.fn();

const unlistenDrag = vi.fn();
type DropHandler = (event: {
  payload: { type: string; paths?: string[] };
}) => void;
const onDragDropEvent = vi
  .fn<(handler: DropHandler) => Promise<() => void>>()
  .mockResolvedValue(unlistenDrag);
const viewerController = {
  zoomIn: vi.fn(async () => null),
  zoomOut: vi.fn(async () => null),
  applyViewState: vi.fn(async () => null),
  subscribe: vi.fn(() => () => {}),
  getSearchState: vi.fn(() => null),
  fitToView: vi.fn(async () => null),
  printRenderedHtml: vi.fn(async () => undefined),
  clearDocumentSearch: vi.fn(async () => null),
  searchDocument: vi.fn(async () => null),
};

type ViewerProps = React.ComponentProps<typeof PdfViewer>;
const viewerPropsLog: ViewerProps[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
  isTauri: vi.fn(() => true),
}));

vi.mock("@tauri-apps/api/webview", () => ({
  getCurrentWebview: () => ({ onDragDropEvent }),
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: (...args: unknown[]) => listenMock(...args),
}));

vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class MockLazyStore {
    async get(key: string) {
      return storeGetMock(key);
    }

    async set(key: string, value: unknown) {
      return storeSetMock(key, value);
    }

    async close() {
      return storeCloseMock();
    }
  },
}));

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(() => Promise.resolve("0.1.16")),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: vi.fn(() => Promise.resolve(null)),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: vi.fn(() => Promise.resolve()),
}));

vi.mock("@/components/PdfViewer", () => ({
  default: function MockPdfViewer(props: ViewerProps) {
    viewerPropsLog.push(props);
    React.useImperativeHandle(
      props.viewerRef as React.Ref<Partial<typeof viewerController>>,
      () => viewerController,
      [],
    );

    return React.createElement(
      "button",
      {
        type: "button",
        "data-testid": "mock-pdf-viewer",
        onClick: () => props.onScrollChange({ x: 33, y: 480 }),
      },
      "Mock viewer",
    );
  },
}));

describe("Home scroll restoration", () => {
  const initialLastModifiedMs = Date.parse("2026-04-17T12:34:56.000Z");
  const fixedNowMs = initialLastModifiedMs + 38_000;
  let dateNowSpy: ReturnType<typeof vi.spyOn> | null = null;

  beforeEach(() => {
    viewerPropsLog.length = 0;
    dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(fixedNowMs);

    listenMock.mockReset();
    listenMock.mockResolvedValue(() => {});

    invokeMock.mockReset();
    invokeMock.mockImplementation(
      (command: string, payload: { path: string }) => {
        if (command === "watch_pdf_path") {
          return Promise.resolve({
            path: payload.path,
            fileName: "report.pdf",
            revision: 7,
            lastModifiedMs: initialLastModifiedMs,
          });
        }

        if (
          command === "check_history_paths" ||
          command === "set_active_hooks"
        ) {
          return Promise.resolve([]);
        }

        return Promise.reject(new Error(`Unhandled command: ${command}`));
      },
    );

    storeGetMock.mockReset();
    storeGetMock.mockImplementation((key: string) => {
      if (key === "watchPath") return "/tmp/report.pdf";
      if (key === "zoom") return 1;
      if (key === "watchHistory") return [];
      if (key === "scrollOffsets") {
        return {
          "/tmp/report.pdf": { x: 12, y: 240 },
        };
      }
      return undefined;
    });

    storeSetMock.mockReset();
    storeCloseMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    dateNowSpy?.mockRestore();
    dateNowSpy = null;
    cleanup();
    vi.clearAllMocks();
  });

  it("hydrates the saved scroll offset into the viewer when restoring the watched PDF", async () => {
    render(React.createElement(Home));

    await waitFor(() =>
      expect(viewerPropsLog.at(-1)?.initialScrollOffset).toEqual({
        x: 12,
        y: 240,
      }),
    );
  });

  it("shows the watched file modified time as the initial last reload label", async () => {
    render(React.createElement(Home));

    await waitFor(() =>
      expect(screen.getByText("Last reload 38s ago")).toBeTruthy(),
    );
  });

  it("persists scroll offset updates for the selected PDF", async () => {
    render(React.createElement(Home));

    await waitFor(() =>
      expect(typeof viewerPropsLog.at(-1)?.onScrollChange).toBe("function"),
    );

    vi.useFakeTimers();

    const { onScrollChange } = viewerPropsLog.at(-1)!;

    act(() => {
      onScrollChange({ x: 33, y: 480 });
      vi.runAllTimers();
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(storeSetMock).toHaveBeenCalledWith("scrollOffsets", {
      "/tmp/report.pdf": { x: 33, y: 480 },
    });
  });
});

describe("Home document controls", () => {
  const path = "/tmp/Draft.PDF";
  const fileName = "Draft.PDF";
  const bytes = new ArrayBuffer(8);
  const commandKey = (key: string, target: HTMLElement = document.body) =>
    fireEvent.keyDown(target, { key, metaKey: true });
  const dropEvent = (type: string, paths?: string[]) => {
    const handler = onDragDropEvent.mock.calls.at(-1)![0];
    act(() => handler({ payload: { type, paths } }));
  };

  beforeEach(() => {
    viewerPropsLog.length = 0;
    listenMock.mockReset().mockResolvedValue(() => {});
    storeGetMock.mockReset();
    storeSetMock.mockReset();
    storeCloseMock.mockReset();
    invokeMock.mockReset().mockImplementation(async (command: string) => {
      if (command === "watch_pdf_path")
        return { path, fileName, revision: 42, lastModifiedMs: null };
      if (command === "read_pdf_bytes") return bytes;
      if (command === "pick_pdf_path") return null;
      return [];
    });
  });

  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  async function restorePdf() {
    storeGetMock.mockImplementation((key) =>
      key === "watchPath" ? path : undefined,
    );
    render(React.createElement(Home));
    await screen.findByTestId("mock-pdf-viewer");
  }

  it("opens a recent PDF directly from the empty state and supplies the binary reader", async () => {
    storeGetMock.mockImplementation((key) =>
      key === "watchHistory"
        ? [
            {
              path,
              fileName,
              lastOpenedAt: new Date().toISOString(),
              hooks: [],
            },
          ]
        : undefined,
    );
    render(React.createElement(Home));
    fireEvent.click(await screen.findByRole("button", { name: /Draft\.PDF/ }));
    await screen.findByTestId("mock-pdf-viewer");
    expect(invokeMock).toHaveBeenCalledWith("watch_pdf_path", { path });
    const viewer = viewerPropsLog.at(-1)!;
    expect(viewer.path).toBe(path);
    expect(await viewer.readBytes(path)).toBe(bytes);
    expect(invokeMock).toHaveBeenCalledWith("read_pdf_bytes", { path });
  });

  it("watches a dropped PDF from the empty state, ignores other files and unregisters on unmount", async () => {
    const { unmount } = render(React.createElement(Home));
    await waitFor(() => expect(onDragDropEvent).toHaveBeenCalled());
    dropEvent("drop", ["/tmp/notes.txt"]);
    expect(invokeMock).not.toHaveBeenCalledWith(
      "watch_pdf_path",
      expect.anything(),
    );
    dropEvent("enter", [path]);
    expect(screen.getByText("Drop to watch PDF")).toBeTruthy();
    dropEvent("leave");
    expect(screen.queryByText("Drop to watch PDF")).toBeNull();
    dropEvent("enter", [path]);
    dropEvent("drop", [path]);
    expect(screen.queryByText("Drop to watch PDF")).toBeNull();
    await screen.findByTestId("mock-pdf-viewer");
    expect(invokeMock).toHaveBeenCalledWith("watch_pdf_path", { path });
    unlistenDrag.mockClear();
    unmount();
    await waitFor(() => expect(unlistenDrag).toHaveBeenCalledTimes(1));
  });

  it.each(["k", "p"])("opens searchable history with ⌘%s", async (key) => {
    render(React.createElement(Home));
    commandKey(key);
    const search = await screen.findByRole("combobox", {
      name: "Search history",
    });
    expect(document.activeElement).toBe(search);
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByRole("dialog", { name: "PDF history" })).toBeNull();
  });

  it("opens the picker and Settings with shortcuts, leaving editable controls alone", async () => {
    render(React.createElement(Home));
    commandKey("o");
    await waitFor(() =>
      expect(invokeMock).toHaveBeenCalledWith("pick_pdf_path"),
    );
    commandKey(",");
    const input = await screen.findByLabelText("Watched PDF path");
    for (const key of ["o", "k", "p", ",", "f", "r", "+", "-", "0"]) {
      expect(commandKey(key, input)).toBe(true);
    }
    expect(
      invokeMock.mock.calls.filter(([name]) => name === "pick_pdf_path"),
    ).toHaveLength(1);
    expect(screen.queryByRole("dialog", { name: "PDF history" })).toBeNull();
  });

  it("routes zoom, fit and print to the live PDF controller", async () => {
    await restorePdf();
    commandKey("+");
    commandKey("-");
    commandKey("0");
    expect(viewerController.zoomIn).toHaveBeenCalledOnce();
    expect(viewerController.zoomOut).toHaveBeenCalledOnce();
    expect(viewerController.applyViewState).toHaveBeenCalledWith({ scale: 1 });
    fireEvent.click(screen.getByRole("button", { name: "Fit width" }));
    fireEvent.click(screen.getByRole("button", { name: "Fit page" }));
    expect(viewerController.fitToView).toHaveBeenCalledWith("width");
    expect(viewerController.fitToView).toHaveBeenCalledWith("contain");
    fireEvent.click(screen.getByRole("button", { name: "Print PDF" }));
    expect(viewerController.printRenderedHtml).toHaveBeenCalledOnce();
  });

  it("reloads the watched file with ⌘R and opens Find with ⌘F", async () => {
    await restorePdf();
    const revision = viewerPropsLog.at(-1)?.revision;
    commandKey("r");
    expect(viewerPropsLog.at(-1)?.revision).not.toBe(revision);
    expect(viewerPropsLog.at(-1)?.path).toBe(path);
    commandKey("f");
    const find = await screen.findByLabelText("Find in PDF", {
      selector: "input",
    });
    expect(document.activeElement).toBe(find);
    expect(commandKey("r", find)).toBe(true);
    fireEvent.change(find, { target: { value: "summary" } });
    fireEvent.keyDown(find, { key: "Enter" });
    expect(viewerController.searchDocument).toHaveBeenCalledWith("summary");
    fireEvent.keyDown(find, { key: "Escape" });
    expect(screen.queryByRole("search")).toBeNull();
    expect(viewerController.clearDocumentSearch).toHaveBeenCalled();
  });
});

describe("Home settings auto-hide on PDF availability", () => {
  const initialLastModifiedMs = Date.parse("2026-04-17T12:34:56.000Z");
  const fixedNowMs = initialLastModifiedMs + 5_000;
  const watchedPath = "/tmp/report.pdf";
  const listeners = new Map<string, (event: { payload: unknown }) => void>();
  let dateNowSpy: ReturnType<typeof vi.spyOn> | null = null;

  const emitPdfState = (status: "updated" | "removed" | "error") =>
    act(() => {
      listeners.get("pdf-file-state")?.({
        payload: {
          path: watchedPath,
          fileName: "report.pdf",
          revision: 8,
          status,
          message: null,
        },
      });
    });

  beforeEach(() => {
    listeners.clear();
    dateNowSpy = vi.spyOn(Date, "now").mockReturnValue(fixedNowMs);

    listenMock.mockReset();
    listenMock.mockImplementation(
      (event: string, handler: (e: { payload: unknown }) => void) => {
        listeners.set(event, handler);
        return Promise.resolve(() => {});
      },
    );

    invokeMock.mockReset();
    invokeMock.mockImplementation(
      (command: string, payload: { path: string }) => {
        if (command === "watch_pdf_path") {
          return Promise.resolve({
            path: payload.path,
            fileName: "report.pdf",
            revision: 7,
            lastModifiedMs: initialLastModifiedMs,
          });
        }
        if (command === "check_history_paths") return Promise.resolve([]);
        if (
          command === "set_active_hooks" ||
          command === "set_history_watchers"
        ) {
          return Promise.resolve(undefined);
        }
        return Promise.reject(new Error(`Unhandled command: ${command}`));
      },
    );

    storeGetMock.mockReset();
    storeGetMock.mockImplementation((key: string) => {
      if (key === "watchPath") return watchedPath;
      if (key === "zoom") return 1;
      if (key === "watchHistory") return [];
      if (key === "scrollOffsets") return {};
      if (key === "theme") return "light";
      return undefined;
    });

    storeSetMock.mockReset();
    storeCloseMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    dateNowSpy?.mockRestore();
    dateNowSpy = null;
    cleanup();
    vi.clearAllMocks();
  });

  const renderRestored = async () => {
    render(React.createElement(Home));
    await waitFor(() => expect(listeners.has("pdf-file-state")).toBe(true));
    await waitFor(() =>
      expect(screen.getByTestId("mock-pdf-viewer")).toBeTruthy(),
    );
  };

  it("auto-hides the force-opened settings sheet once the PDF is available again", async () => {
    await renderRestored();
    expect(screen.queryByRole("dialog")).toBeNull();

    emitPdfState("removed");
    expect(screen.getByRole("dialog")).toBeTruthy();

    emitPdfState("updated");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps a manually opened settings sheet open when the PDF updates", async () => {
    await renderRestored();

    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    expect(screen.getByRole("dialog")).toBeTruthy();

    emitPdfState("updated");
    expect(screen.getByRole("dialog")).toBeTruthy();
  });

  it("does not open settings when the PDF updates without a prior outage", async () => {
    await renderRestored();
    expect(screen.queryByRole("dialog")).toBeNull();

    emitPdfState("updated");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("Home update checks and error messages", () => {
  const POLL_MS = 5 * 60 * 1000;
  const rustMessage = "Please choose a .pdf file.";

  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const clickButton = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));
  const settings = () => within(screen.getByRole("dialog"));

  // Tauri rejects with the bare string from the Rust `Err`.
  const rejectCommand = (rejected: string) =>
    invokeMock.mockImplementation((command: string) =>
      command === rejected ? Promise.reject(rustMessage) : Promise.resolve([]),
    );

  beforeEach(() => {
    listenMock.mockReset();
    listenMock.mockResolvedValue(() => {});
    invokeMock.mockReset();
    invokeMock.mockResolvedValue([]);
    storeGetMock.mockReset();
    storeSetMock.mockReset();
    storeCloseMock.mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
    cleanup();
    vi.clearAllMocks();
  });

  it("checks for updates at launch and every five minutes, whatever Settings does", async () => {
    vi.useFakeTimers();
    render(React.createElement(Home));
    await advance(0);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(check).toHaveBeenCalledTimes(1);

    clickButton("Settings");
    await advance(1000);
    expect(screen.getByRole("dialog")).toBeTruthy();
    clickButton("Settings");
    await advance(POLL_MS - 1001);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(check).toHaveBeenCalledTimes(1);

    await advance(1);
    expect(check).toHaveBeenCalledTimes(2);

    clickButton("Settings");
    await advance(POLL_MS);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it("shows the update found at launch as soon as Settings opens", async () => {
    vi.useFakeTimers();
    vi.mocked(check).mockResolvedValueOnce({ version: "0.1.17" } as never);
    render(React.createElement(Home));
    await advance(0);

    clickButton("Settings");
    expect(settings().getByText("Update to v0.1.17 available")).toBeTruthy();
    await advance(0);
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("checks again when Check now is clicked in Settings", async () => {
    vi.useFakeTimers();
    render(React.createElement(Home));
    await advance(0);
    clickButton("Settings");
    clickButton("Check now");
    await advance(0);

    expect(check).toHaveBeenCalledTimes(2);
  });

  describe("installing from Settings", () => {
    const startInstall = async () => {
      vi.useFakeTimers();
      const downloadAndInstall = vi.fn<
        (onEvent: (event: DownloadEvent) => void) => Promise<void>
      >(() => new Promise(() => {}));
      vi.mocked(check).mockResolvedValueOnce({
        version: "0.1.17",
        downloadAndInstall,
      } as never);
      render(React.createElement(Home));
      await advance(0);
      clickButton("Settings");
      clickButton("Update to v0.1.17");
      return downloadAndInstall;
    };

    it("starts the install when the update button is clicked", async () => {
      const downloadAndInstall = await startInstall();

      expect(downloadAndInstall).toHaveBeenCalledTimes(1);
    });

    it("still shows the progress after Settings is closed and reopened", async () => {
      const downloadAndInstall = await startInstall();
      const [onEvent] = downloadAndInstall.mock.calls[0];
      act(() => onEvent({ event: "Started", data: { contentLength: 100 } }));

      clickButton("Settings");
      expect(screen.queryByRole("dialog")).toBeNull();
      act(() => onEvent({ event: "Progress", data: { chunkLength: 37 } }));
      clickButton("Settings");

      expect(settings().getByText("Downloading 37%…")).toBeTruthy();
    });
  });

  it("shows why Rust refused a typed path", async () => {
    rejectCommand("watch_pdf_path");
    render(React.createElement(Home));
    clickButton("Settings");
    fireEvent.change(screen.getByLabelText("Watched PDF path"), {
      target: { value: "/tmp/notes.txt" },
    });
    clickButton("Watch");

    expect(await settings().findByText(rustMessage)).toBeTruthy();
    expect(invokeMock).toHaveBeenCalledWith("watch_pdf_path", {
      path: "/tmp/notes.txt",
    });
  });

  it("shows why Rust refused the saved path", async () => {
    rejectCommand("watch_pdf_path");
    storeGetMock.mockImplementation((key: string) =>
      key === "watchPath" ? "/tmp/notes.txt" : undefined,
    );
    render(React.createElement(Home));

    await waitFor(() => expect(settings().getByText(rustMessage)).toBeTruthy());
  });

  it("shows why Rust refused a picked file", async () => {
    rejectCommand("pick_pdf_path");
    render(React.createElement(Home));
    clickButton("Settings");
    clickButton("Choose PDF…");

    expect(await settings().findByText(rustMessage)).toBeTruthy();
  });

  it.each(["set_active_hooks", "set_history_watchers"])(
    "shows why %s failed",
    async (command) => {
      rejectCommand(command);
      render(React.createElement(Home));
      clickButton("Settings");

      expect(await settings().findByText(rustMessage)).toBeTruthy();
    },
  );

  it("says that preferences were not restored, and why", async () => {
    storeGetMock.mockRejectedValue("settings.json is corrupt");
    render(React.createElement(Home));

    expect(
      await screen.findByRole("button", {
        name: "Unable to restore saved viewer preferences: settings.json is corrupt",
      }),
    ).toBeTruthy();
  });
});
