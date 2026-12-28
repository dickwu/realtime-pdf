import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import RecentsDropdown from "./RecentsDropdown";

const nowMs = Date.parse("2026-12-10T12:00:00Z");
function setup() {
  const history = ["notes.pdf", "gone.pdf", "report.pdf"].map(
    (fileName, i) => ({
      fileName,
      path: "/Users/dev/" + (i === 2 ? "Work/" : "Docs/") + fileName,
      hooks:
        i === 0
          ? [
              {
                id: "1",
                watchPath: "source",
                executionPath: "~",
                command: "make",
                enabled: true,
              },
            ]
          : [],
      lastOpenedAt: new Date(nowMs - i * 60_000).toISOString(),
    }),
  );
  const props = {
    open: true,
    history,
    nowMs,
    currentPath: history[0].path,
    historyStatuses: {
      [history[1].path]: {
        path: history[1].path,
        fileName: history[1].fileName,
        exists: false,
      },
    },
    onSelect: vi.fn(),
    onRemove: vi.fn(),
    onClose: vi.fn(),
    onPickNew: vi.fn(),
  };
  const { rerender } = render(<RecentsDropdown {...props} />);
  const input = screen.getByRole("combobox");
  return {
    ...props,
    input,
    update: (changes: Partial<typeof props>) =>
      rerender(<RecentsDropdown {...props} {...changes} />),
  };
}

afterEach(() => cleanup());
describe("Recent PDFs", () => {
  it("shows the active file, path, time and hooks; filters by name or full path", () => {
    const { input, onSelect, history } = setup();
    expect(document.activeElement).toBe(input);
    expect(screen.getByText("Watching")).toBeTruthy();
    expect(screen.getByText("~/Docs/notes.pdf")).toBeTruthy();
    expect(screen.getByText("2m ago")).toBeTruthy();
    expect(screen.getByText("1 hook")).toBeTruthy();
    fireEvent.change(input, { target: { value: "  NOTE " } });
    expect(screen.queryByText("report.pdf")).toBeNull();
    fireEvent.change(input, { target: { value: "/DEV/work" } });
    expect(screen.queryByText("notes.pdf")).toBeNull();
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onSelect).toHaveBeenCalledWith(history[2].path);
  });
  it("wraps selection, skips missing files, and closes with Escape", () => {
    const { input, history, onSelect, onClose } = setup();
    const key = (key: string) => fireEvent.keyDown(input, { key });
    key("ArrowUp");
    expect(screen.getByRole("row", { selected: true }).textContent).toContain(
      "report.pdf",
    );
    key("ArrowDown");
    key("ArrowDown");
    key("Enter");
    expect(onSelect).toHaveBeenCalledWith(history[2].path);
    key("Escape");
    expect(onClose).toHaveBeenCalledTimes(1);
  });
  it("removes a missing file without selecting it, and handles no matches", () => {
    const { input, history, onSelect, onRemove, update } = setup();
    fireEvent.change(input, { target: { value: "gone" } });
    expect(screen.getByText("Missing")).toBeTruthy();
    fireEvent.keyDown(input, { key: "Enter" });
    fireEvent.click(
      screen.getByRole("button", { name: "Remove gone.pdf from history" }),
    );
    expect(onRemove).toHaveBeenCalledWith(history[1].path);
    expect(onSelect).not.toHaveBeenCalled();
    update({ history: [history[0]] });
    expect(screen.getByText("No matching PDFs")).toBeTruthy();
    update({ open: false });
    update({ open: true });
    expect(screen.getByRole("combobox")).toHaveProperty("value", "");
  });
  it("offers the picker with empty history and dismisses on an outside press", () => {
    const { update, onPickNew, onClose } = setup();
    update({ history: [] });
    expect(screen.getByText("No recent PDFs yet")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /Open PDF/ }));
    expect(onPickNew).toHaveBeenCalledTimes(1);
    fireEvent.pointerDown(document.body);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
