# Realtime PDF

Desktop PDF watcher for macOS built with Tauri, Next.js, and React.

Realtime PDF watches a target PDF file, reloads it when the file changes on disk, keeps a persistent saved-history list, and can run per-PDF source hooks that regenerate the PDF when related files such as Laravel Blade templates change.

## Features

- Offline PDF preview with `@file-viewer/react` and `@file-viewer/renderer-pdf`, including thumbnails, outlines, search, rotation, fit modes and printing
- Searchable PDF history with disabled-but-removable missing entries
- Per-PDF hook lists
- Multiple hooks per PDF
- Hook template copy from another saved PDF
- Hook fields:
  - watch path
  - execute command
  - execution path
  - enabled toggle
- Debounced hook execution
- Persisted zoom level
- Persistent restore of the last watched PDF on reopen

## Install

### Homebrew

```bash
brew install --cask dickwu/tap/realtime-pdf
```

## Usage

Drop a PDF onto the window, click Open, or paste a path in Settings. Use History to filter by name or path, then use ↑ and ↓ to select, Return to open, or Escape to dismiss. Removing a history entry also removes its saved hooks. Settings manages hooks and templates for the watched file.

| Shortcut     | Action                                               |
| ------------ | ---------------------------------------------------- |
| ⌘O           | Open PDF                                             |
| ⌘,           | Open Settings                                        |
| ⌘K or ⌘P     | Search history                                       |
| ⌘F           | Find in PDF, then Return or Shift-Return to navigate |
| ⌘+ / ⌘− / ⌘0 | Zoom in, zoom out, or return to 100%                 |
| ⌘R           | Read the watched PDF again                           |

### Hook example

For a Laravel-generated PDF, one hook might be:

- Watch path: `~/Sites/app/resources/views/pdf/invoice.blade.php`
- Execution path: `~/Sites/app`
- Execute command: `php artisan test --filter=GenerateInvoicePdfTest`

If that command regenerates the watched PDF file, Realtime PDF reloads it automatically through the existing PDF watcher.

## In-app updates

Realtime PDF checks GitHub Releases for a new version on launch and every five minutes after that. The result lands in `Settings → App version`:

- **Up to date**: shows the current version and a `Check now` button.
- **Update available**: shows `Update to vX.Y.Z` and a primary button. Clicking it downloads the signed update bundle, replaces the installed `.app`, and relaunches.

Updates are signed with minisign at release time, so an update only installs if its signature matches the public key compiled into the running app.

The first install of any version still happens via DMG download or `brew install --cask dickwu/tap/realtime-pdf`. In-app auto-update only kicks in once an updater-enabled build is running.

If you installed via Homebrew and prefer to keep cask metadata in sync, you can also run `brew upgrade --cask realtime-pdf` instead of using the in-app updater — both paths work, but using one consistently avoids version drift between Homebrew's records and the installed binary.

## Development

### Prerequisites

- Bun
- Rust toolchain
- Tauri desktop build prerequisites for macOS

### Run

```bash
bun install
bun run dev
```

Run the desktop app with:

```bash
bunx tauri dev
```

### Verify

```bash
bun run test
bunx tsc --noEmit
cargo check --manifest-path src-tauri/Cargo.toml
bunx tauri build --debug --no-bundle
```

## Project Structure

- `src/app/page.tsx` — main app UI
- `src/components/PdfViewer.tsx` — FileViewer controller and view restoration
- `src/lib/pdf.ts` — shared viewer/history/hook types and helpers
- `src-tauri/src/lib.rs` — Tauri commands, PDF watcher, hook watcher runner
- `.github/workflows/` — CI and release automation

## License

MIT
