# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Realtime PDF is a macOS-only Tauri v2 desktop app: Rust backend in `src-tauri/`, Next.js 16 static-export frontend (React 19, strict TypeScript) in `src/`. The package manager is **bun**, never npm or yarn.

## Commands

- `bunx tauri dev` runs the desktop app. It needs port 3000: it reuses a Next dev server already running from this repo and exits if another project holds the port. `bun run dev` alone serves the page in a browser, where everything Tauri-gated is disabled.
- `bun run test` runs Vitest. For one file: `bunx vitest run src/lib/pdf.test.ts`. Never `bun test`: Bun's own runner ignores `vitest.config.mts`, so component tests fail with `document is not defined`.
- CI runs only Vitest, `bunx tsc --noEmit`, `bun run build` and a Tauri debug build. `bun run lint`, `cargo clippy` and `cargo test` (both with `--manifest-path src-tauri/Cargo.toml`) run only on your machine, so green CI says nothing about them.
- A hook formats every code file changed through Write or Edit. After changing files through Bash, run `bunx prettier --write <file>` or `rustfmt --edition 2024 <file>` yourself. Without `--edition`, rustfmt assumes 2015 and fails.

## Dependencies

- Lint is oxlint, configured in `.oxlintrc.json`. Only its `correctness` rules are on by default; anything else must be listed there by name, even `react/rules-of-hooks`. Don't bring ESLint back: typescript-eslint can't load TypeScript 7, which this repo uses.
- The npm `@tauri-apps/*` packages and their Rust `tauri*` crates must match on major.minor, so bump both sides together. `tauri build` refuses a mismatch, but plain `/preflight` doesn't run it.
- `packageManager` in `package.json` decides which bun CI and releases use, so a build can pass locally and still crash there. That broke the v0.1.16 release. When it happens, compare `bun --version` with that pin first.
- After editing `package.json`, run `bun install` and commit `bun.lock`. CI installs with `--frozen-lockfile`.

## Workflow

- Before committing or reporting a change as done, run `/preflight`. Use `/preflight full`, which adds the Tauri debug build, when dependencies, Rust or `tauri.conf.json` changed.
- Commit directly to `main`. No feature branches or PRs unless asked.
- Conventional Commits: `type(scope): summary`, e.g. `feat(recents): …`, `fix(updater): …`, `chore(deps): …`.

## Releasing

- Release only with `/cut-release`, and never run `gh release create`. Pushing any tag that starts with `v` publishes a public release and updates the Homebrew tap.
- Keep `createUpdaterArtifacts: true` in `tauri.conf.json`, and never add `--no-sign` to `release.yml`. Without updater signing the release still publishes but has no `latest.json`, so installed apps never see it (v0.1.11 and v0.1.12).

## Rust ↔ frontend boundary

Use the `tauri-ipc` skill for any change here. The rules that bite:

- A command missing from `tauri::generate_handler![…]`, or a plugin API missing from `src-tauri/capabilities/default.json`, compiles and then fails at runtime.
- Fallible commands return `Result<T, String>` with a message written for the user. `invoke` rejects with that bare string, not an `Error`, so show it with `errorText` from `src/lib/errors.ts`. An `instanceof Error` check alone discards the message.
- Tauri turns snake_case arguments into camelCase for JS (`require_pdf` → `requirePdf`). Payload structs use `#[serde(rename_all = "camelCase")]` and have hand-written TS twins in `src/lib/pdf.ts` or at the top of `page.tsx`. Change both sides together.
- Event names are consts in both `lib.rs` and `page.tsx`, and a mismatch fails silently. Await `listen` before the `invoke` that triggers the events: `set_history_watchers` reports even its initial state as events.
- The CSP in `tauri.conf.json` applies only to the built app, so `tauri dev` won't show a CSP mistake. To test a change, run `bunx tauri build --debug --no-bundle`, then open a PDF in `src-tauri/target/debug/Realtime PDF`, not in the installed app of the same name. Keep `'wasm-unsafe-eval'` for PDF.js. The worker, cMaps, WASM and fonts are copied locally by `scripts/copy-pdf-assets.mjs`. The viewer reads the watched PDF through `read_pdf_bytes` and needs no external origins.

## Frontend conventions

- New styling is inline `style={{}}` objects using the CSS variables from `src/lib/theme.ts`. Hover, focus and animation rules go in `src/app/globals.css` under `rtpdf-` classes, with `!important` where they must beat an inline value. No Tailwind, CSS modules or component library.
- `src/app/page.tsx` owns the app state and every `invoke`/`listen` for the app's own commands. Components get props and callbacks.
- Tests mock the `@tauri-apps/*` modules they need with `vi.mock`. jest-dom isn't installed, and cleanup isn't automatic: call `cleanup()` in `afterEach`.

## Runtime notes

- To watch a file, the Rust code watches its parent directory and filters by canonical path, so it still sees saves that replace the file. Don't simplify this to watching the file itself.
- `tauri dev`, debug builds and the installed app share one `~/Library/Application Support/com.gwddeveloper.realtime-pdf/settings.json`. It holds the user's real history and hooks, and each app rewrites the whole file when it saves or quits. Before launching a dev or debug build, quit the installed app and back the file up; restore it once your build has quit.

@AGENTS.md
