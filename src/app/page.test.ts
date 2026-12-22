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

const listenMock = vi.fn();
const invokeMock = vi.fn();
const storeGetMock = vi.fn();
const storeSetMock = vi.fn();
const storeCloseMock = vi.fn();

const viewerPropsLog: Array<Record<string, unknown>> = [];

vi.mock("@tauri-apps/api/core", () => ({
  convertFileSrc: vi.fn((path: string) => `asset://${path}`),
  invoke: (...args: unknown[]) => invokeMock(...args),
  isTauri: vi.fn(() => true),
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
  default: function MockPdfViewer(props: Record<string, unknown>) {
    viewerPropsLog.push(props);

    return React.createElement(
      "button",
      {
        type: "button",
        "data-testid": "mock-pdf-viewer",
        onClick: () => {
          const onScrollChange = props.onScrollChange as
            ((offset: { x: number; y: number }) => void) | undefined;
          onScrollChange?.({ x: 33, y: 480 });
        },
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

    const onScrollChange = viewerPropsLog.at(-1)?.onScrollChange as
      ((offset: { x: number; y: number }) => void) | undefined;

    act(() => {
      onScrollChange?.({ x: 33, y: 480 });
      vi.runAllTimers();
    });

    await Promise.resolve();
    await Promise.resolve();

    expect(storeSetMock).toHaveBeenCalledWith("scrollOffsets", {
      "/tmp/report.pdf": { x: 33, y: 480 },
    });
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
      await screen.findByText(
        "Unable to restore saved viewer preferences: settings.json is corrupt",
      ),
    ).toBeTruthy();
  });
});
