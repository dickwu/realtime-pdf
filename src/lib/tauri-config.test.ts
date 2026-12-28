import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import config from "../../src-tauri/tauri.conf.json";

type CspValue = string | Record<string, string | string[]> | null | undefined;

const csp = config.app.security.csp;

function getDirectiveSources(csp: CspValue, directiveName: string): string[] {
  if (!csp) return [];

  if (typeof csp === "string") {
    const directive = csp
      .split(";")
      .map((part) => part.trim())
      .find((part) => part.startsWith(`${directiveName} `));

    if (!directive) return [];

    return directive
      .slice(directiveName.length)
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  const directive = csp[directiveName];

  if (!directive) return [];

  if (Array.isArray(directive)) {
    return directive;
  }

  return directive.split(/\s+/).filter(Boolean);
}

describe("Tauri security config", () => {
  it("allows WebAssembly in script-src for the embedded PDF viewer", () => {
    const scriptSrc = getDirectiveSources(csp, "script-src");

    expect(scriptSrc).toContain("'wasm-unsafe-eval'");
  });

  it("keeps PDF rendering local without exposing filesystem assets", () => {
    expect(config.app.security).not.toHaveProperty(
      "assetProtocol.enable",
      true,
    );
    expect(JSON.stringify(csp)).not.toMatch(
      /https:|asset:|asset\.localhost|cdn\.jsdelivr\.net/,
    );
    expect(getDirectiveSources(csp, "worker-src")).toEqual(
      expect.arrayContaining(["'self'", "blob:"]),
    );
    expect(getDirectiveSources(csp, "font-src")).toContain("'self'");
    expect(getDirectiveSources(csp, "connect-src")).toEqual(
      expect.arrayContaining(["'self'", "ipc:"]),
    );
  });
});

describe("offline PDF assets", () => {
  it("ships the matching worker, maps, fonts and decoders", () => {
    const base = path.join(process.cwd(), "public/vendor/pdf");
    const pdfjs = path.join(
      process.cwd(),
      "node_modules/@file-viewer/renderer-pdf/dist/vendor/pdfjs",
    );
    expect(
      fs
        .readFileSync(path.join(base, "pdf.worker.mjs"))
        .equals(
          fs.readFileSync(path.join(pdfjs, "legacy/build/pdf.worker.mjs")),
        ),
    ).toBe(true);
    for (const file of [
      "cmaps/UniGB-UCS2-H.bcmap",
      "standard_fonts/LiberationSans-Regular.ttf",
      "wasm/openjpeg.wasm",
      "wasm/jbig2.wasm",
      "wasm/qcms_bg.wasm",
    ]) {
      expect(fs.statSync(path.join(base, file)).size).toBeGreaterThan(0);
    }
    const css = fs.readFileSync(
      path.join(base, "fonts/noto-sans-sc.css"),
      "utf8",
    );
    const shards = Array.from(
      css.matchAll(/url\(\.\/files\/([^)]*\.woff2)\)/g),
    );
    expect(shards.length).toBeGreaterThan(0);
    for (const [, name] of shards) {
      expect(
        fs.statSync(path.join(base, "fonts/files", name)).size,
      ).toBeGreaterThan(0);
    }
  });
});
