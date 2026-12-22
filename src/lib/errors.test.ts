import { describe, expect, it } from "vitest";
import { errorText } from "./errors";

describe("errorText", () => {
  it("returns the bare string a Rust command rejects with", () => {
    expect(errorText("Please choose a .pdf file.", "fallback")).toBe(
      "Please choose a .pdf file.",
    );
  });

  it("returns an Error's message", () => {
    expect(errorText(new Error("boom"), "fallback")).toBe("boom");
  });

  it.each([
    ["an empty string", ""],
    ["a blank string", " \n"],
    ["an Error with a blank message", new Error("  ")],
    ["undefined", undefined],
    ["null", null],
    ["a plain object", { message: "not an Error" }],
  ])("falls back for %s", (_label, error) => {
    expect(errorText(error, "fallback")).toBe("fallback");
  });
});
