import { cpSync, mkdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Use the renderer's patched PDF.js build so the API and worker always match.
const renderer = fileURLToPath(
  import.meta.resolve("@file-viewer/renderer-pdf/package.json"),
);
const pdf = join(dirname(renderer), "dist/vendor/pdfjs");
const fonts = dirname(
  createRequire(renderer).resolve(
    "@fontsource-variable/noto-sans-sc/package.json",
  ),
);
const output = fileURLToPath(new URL("../public/vendor/pdf/", import.meta.url));

rmSync(output, { recursive: true, force: true });
mkdirSync(join(output, "fonts"), { recursive: true });
cpSync(
  join(pdf, "legacy/build/pdf.worker.mjs"),
  join(output, "pdf.worker.mjs"),
);
for (const name of ["cmaps", "standard_fonts", "wasm", "LICENSE", "NOTICE"]) {
  cpSync(join(pdf, name), join(output, name), { recursive: true });
}
cpSync(
  join(dirname(renderer), "THIRD_PARTY_NOTICES.md"),
  join(output, "THIRD_PARTY_NOTICES.md"),
);

// pdfFontFallback resolves the WOFF2 shards relative to this stylesheet.
cpSync(join(fonts, "index.css"), join(output, "fonts/noto-sans-sc.css"));
cpSync(join(fonts, "files"), join(output, "fonts/files"), { recursive: true });
cpSync(join(fonts, "LICENSE"), join(output, "fonts/LICENSE"));
