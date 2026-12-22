import { Profiler } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";

vi.mock("@tauri-apps/api/app", () => ({
  getVersion: vi.fn(() => Promise.resolve("0.1.10")),
}));

vi.mock("@tauri-apps/api/core", () => ({
  isTauri: vi.fn(() => true),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({
  check: vi.fn(),
}));

vi.mock("@tauri-apps/plugin-process", () => ({
  relaunch: vi.fn(() => Promise.resolve()),
}));

import { isTauri } from "@tauri-apps/api/core";
import { check, type DownloadEvent } from "@tauri-apps/plugin-updater";
import { relaunch } from "@tauri-apps/plugin-process";
import { useAppUpdate } from "@/lib/useAppUpdate";
import UpdateChecker from "./UpdateChecker";

function Harness() {
  const { updateState, checkForUpdates, installUpdate } = useAppUpdate();
  return (
    <UpdateChecker
      state={updateState}
      nowMs={0}
      onCheck={checkForUpdates}
      onInstall={installUpdate}
    />
  );
}

describe("UpdateChecker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterEach(() => {
    cleanup();
  });

  it("shows current version + Check now when up to date", async () => {
    vi.mocked(check).mockResolvedValue(null);

    render(<Harness />);

    await waitFor(() => {
      expect(screen.getByText("v0.1.10")).toBeTruthy();
    });
    expect(screen.getByRole("button", { name: "Check now" })).toBeTruthy();
    expect(screen.queryByText(/Update to v/)).toBeNull();
  });

  it("transitions to 'Update to v<version>' and triggers downloadAndInstall + relaunch on click", async () => {
    const downloadAndInstall = vi.fn(
      async (
        cb?: (e: { event: string; data?: Record<string, number> }) => void,
      ) => {
        cb?.({ event: "Started", data: { contentLength: 1024 } });
        cb?.({ event: "Progress", data: { chunkLength: 1024 } });
        cb?.({ event: "Finished" });
      },
    );

    vi.mocked(check).mockResolvedValue({
      version: "0.1.11",
      currentVersion: "0.1.10",
      available: true,
      downloadAndInstall,
    } as never);

    render(<Harness />);

    const button = await screen.findByRole("button", {
      name: "Update to v0.1.11",
    });
    expect(button).toBeTruthy();

    fireEvent.click(button);

    await waitFor(() => {
      expect(downloadAndInstall).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(relaunch).toHaveBeenCalledTimes(1);
    });
  });
});

describe("useAppUpdate", () => {
  const POLL_MS = 5 * 60 * 1000;

  const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));
  const getButton = (name: string) => screen.getByRole("button", { name });

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: unknown) => void;
    const promise = new Promise<T>((onResolve, onReject) => {
      resolve = onResolve;
      reject = onReject;
    });
    return { promise, resolve, reject };
  }

  function fakeUpdate(version: string) {
    return {
      version,
      close: vi.fn(() => Promise.resolve()),
      downloadAndInstall: vi.fn<
        (onEvent: (event: DownloadEvent) => void) => Promise<void>
      >(() => new Promise(() => {})),
    };
  }

  beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
  });

  it("does nothing outside Tauri", async () => {
    vi.mocked(isTauri).mockReturnValue(false);
    vi.mocked(check).mockResolvedValue(null);

    render(<Harness />);
    await advance(2 * POLL_MS);

    expect(check).not.toHaveBeenCalled();
  });

  it("says why the launch check failed until a later check succeeds", async () => {
    vi.mocked(check)
      .mockRejectedValueOnce("error sending request")
      .mockResolvedValueOnce(fakeUpdate("0.1.11") as never);

    render(<Harness />);
    await advance(0);
    expect(
      screen.getByText("Failed to check for updates: error sending request"),
    ).toBeTruthy();

    await advance(POLL_MS);
    expect(screen.getByText("Update to v0.1.11 available")).toBeTruthy();
  });

  it("keeps the update already found when a background check fails", async () => {
    vi.mocked(check)
      .mockResolvedValueOnce(fakeUpdate("0.1.11") as never)
      .mockRejectedValueOnce("error sending request");

    render(<Harness />);
    await advance(POLL_MS);

    expect(check).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Update to v0.1.11 available")).toBeTruthy();
    expect(getButton("Update to v0.1.11")).toBeTruthy();
  });

  it("says why a manual check failed, even after one that succeeded", async () => {
    vi.mocked(check)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("error sending request"))
      .mockResolvedValueOnce(null);

    render(<Harness />);
    await advance(0);
    fireEvent.click(getButton("Check now"));
    await advance(0);
    expect(
      screen.getByText("Failed to check for updates: error sending request"),
    ).toBeTruthy();

    await advance(POLL_MS);
    expect(screen.queryByText(/Failed to check/)).toBeNull();
    expect(screen.getByText("v0.1.10")).toBeTruthy();
  });

  it("gives every check a time limit, so Checking… can't stay forever", async () => {
    vi.mocked(check).mockResolvedValue(null);
    render(<Harness />);
    await advance(0);
    fireEvent.click(getButton("Check now"));
    await advance(0);

    expect(check).toHaveBeenCalledTimes(2);
    for (const [options] of vi.mocked(check).mock.calls) {
      expect(options?.timeout).toBe(30_000);
    }
  });

  it("shows Checking… until the manual check itself ends", async () => {
    const manual = deferred<null>();
    const background = deferred<null>();
    vi.mocked(check)
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce(manual.promise)
      .mockReturnValueOnce(background.promise);

    render(<Harness />);
    await advance(0);
    fireEvent.click(getButton("Check now"));
    await advance(POLL_MS);
    expect(check).toHaveBeenCalledTimes(3);
    expect(getButton("Checking…")).toBeTruthy();

    background.resolve(null);
    await advance(0);
    expect(getButton("Checking…")).toBeTruthy();

    manual.resolve(null);
    await advance(0);
    expect(getButton("Check now")).toBeTruthy();
  });

  it("does not install an update from the Checking… button", async () => {
    const update = fakeUpdate("0.1.11");
    const manual = deferred<null>();
    vi.mocked(check)
      .mockResolvedValueOnce(null)
      .mockReturnValueOnce(manual.promise)
      .mockResolvedValueOnce(update as never);

    render(<Harness />);
    await advance(0);
    fireEvent.click(getButton("Check now"));
    await advance(POLL_MS);
    fireEvent.click(getButton("Checking…"));
    expect(update.downloadAndInstall).not.toHaveBeenCalled();
    expect(check).toHaveBeenCalledTimes(3);

    manual.reject("error sending request");
    await advance(0);
    expect(
      screen.getByText("Failed to check for updates: error sending request"),
    ).toBeTruthy();
    fireEvent.click(getButton("Update to v0.1.11"));
    expect(update.downloadAndInstall).toHaveBeenCalledTimes(1);
  });

  it("runs no checks during an install and resumes after it fails", async () => {
    const update = fakeUpdate("0.1.11");
    const install = deferred<void>();
    update.downloadAndInstall.mockReturnValueOnce(install.promise);
    vi.mocked(check).mockResolvedValue(update as never);

    render(<Harness />);
    await advance(0);
    fireEvent.click(getButton("Update to v0.1.11"));
    await advance(2 * POLL_MS);
    expect(check).toHaveBeenCalledTimes(1);

    install.reject("signature mismatch");
    await advance(0);
    expect(screen.getByText("Update failed: signature mismatch")).toBeTruthy();
    expect(getButton("Update to v0.1.11")).toBeTruthy();

    await advance(POLL_MS);
    expect(check).toHaveBeenCalledTimes(2);
  });

  it("keeps a failed install on screen until the user tries again", async () => {
    const update = fakeUpdate("0.1.11");
    update.downloadAndInstall.mockRejectedValueOnce("signature mismatch");
    const newer = fakeUpdate("0.1.12");
    vi.mocked(check)
      .mockResolvedValueOnce(update as never)
      .mockResolvedValueOnce(newer as never);

    render(<Harness />);
    await advance(0);
    fireEvent.click(getButton("Update to v0.1.11"));
    await advance(POLL_MS);
    expect(check).toHaveBeenCalledTimes(2);
    expect(screen.getByText("Update failed: signature mismatch")).toBeTruthy();

    fireEvent.click(getButton("Update to v0.1.12"));
    expect(newer.downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(screen.getByText("Downloading 0.0 MB…")).toBeTruthy();
  });

  it("drops a failed install once the user checks again", async () => {
    const update = fakeUpdate("0.1.11");
    update.downloadAndInstall.mockRejectedValueOnce("signature mismatch");
    vi.mocked(check)
      .mockResolvedValueOnce(update as never)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce("error sending request")
      .mockResolvedValueOnce(null);

    render(<Harness />);
    await advance(0);
    fireEvent.click(getButton("Update to v0.1.11"));
    await advance(POLL_MS);
    expect(screen.getByText("Update failed: signature mismatch")).toBeTruthy();

    fireEvent.click(getButton("Check now"));
    await advance(0);
    expect(
      screen.getByText("Failed to check for updates: error sending request"),
    ).toBeTruthy();

    await advance(POLL_MS);
    expect(screen.getByText("v0.1.10")).toBeTruthy();
  });

  it("keeps the update being installed when an earlier check ends", async () => {
    const installing = fakeUpdate("0.1.11");
    const install = deferred<void>();
    installing.downloadAndInstall.mockReturnValueOnce(install.promise);
    const late = fakeUpdate("0.1.12");
    const inFlight = deferred<never>();
    vi.mocked(check)
      .mockResolvedValueOnce(installing as never)
      .mockReturnValueOnce(inFlight.promise);

    render(<Harness />);
    await advance(POLL_MS);
    expect(check).toHaveBeenCalledTimes(2);
    fireEvent.click(getButton("Update to v0.1.11"));

    inFlight.resolve(late as never);
    await advance(0);
    expect(installing.close).not.toHaveBeenCalled();
    expect(late.close).toHaveBeenCalledTimes(1);

    install.reject("signature mismatch");
    await advance(0);
    fireEvent.click(getButton("Update to v0.1.11"));
    expect(installing.downloadAndInstall).toHaveBeenCalledTimes(2);
  });

  it.each([{ reactStrictMode: false }, { reactStrictMode: true }])(
    "closes a replaced update once and ignores close errors (StrictMode: $reactStrictMode)",
    async (options) => {
      const first = fakeUpdate("0.1.11");
      const second = fakeUpdate("0.1.12");
      vi.mocked(check)
        .mockResolvedValueOnce({
          ...first,
          // Vitest handles the rejection of a mock's own promise, which would
          // hide a missing catch.
          close: () =>
            first.close().then(() => Promise.reject("resource not found")),
        } as never)
        .mockResolvedValueOnce(second as never)
        .mockResolvedValueOnce(null);

      render(<Harness />, options);
      await advance(0);
      expect(screen.getByText("Update to v0.1.11 available")).toBeTruthy();
      expect(first.close).not.toHaveBeenCalled();

      await advance(POLL_MS);
      expect(screen.getByText("Update to v0.1.12 available")).toBeTruthy();
      expect(first.close).toHaveBeenCalledTimes(1);
      expect(second.close).not.toHaveBeenCalled();

      await advance(POLL_MS);
      expect(screen.getByText("v0.1.10")).toBeTruthy();
      expect(second.close).toHaveBeenCalledTimes(1);
    },
  );

  describe("download progress", () => {
    const startDownload = async (contentLength?: number) => {
      const update = fakeUpdate("0.1.11");
      vi.mocked(check).mockResolvedValue(update as never);
      const onCommit = vi.fn();
      render(
        <Profiler id="updates" onRender={onCommit}>
          <Harness />
        </Profiler>,
      );
      await advance(0);
      fireEvent.click(getButton("Update to v0.1.11"));

      const [onEvent] = update.downloadAndInstall.mock.calls[0];
      const emit = (event: DownloadEvent) => act(() => onEvent(event));
      emit({ event: "Started", data: { contentLength } });
      onCommit.mockClear();
      return { emit, onCommit };
    };

    it("re-renders only when the percentage shown changes", async () => {
      const { emit, onCommit } = await startDownload(1000);
      expect(screen.getByText("Downloading 0%…")).toBeTruthy();

      for (let chunk = 0; chunk < 370; chunk += 1) {
        emit({ event: "Progress", data: { chunkLength: 1 } });
      }

      expect(screen.getByText("Downloading 37%…")).toBeTruthy();
      expect(onCommit).toHaveBeenCalledTimes(37);
    });

    it("shows megabytes when the total size is unknown", async () => {
      const { emit } = await startDownload();
      expect(screen.getByText("Downloading 0.0 MB…")).toBeTruthy();

      emit({
        event: "Progress",
        data: { chunkLength: 3.4 * 1024 * 1024 },
      });

      expect(screen.getByText("Downloading 3.4 MB…")).toBeTruthy();
    });
  });
});
