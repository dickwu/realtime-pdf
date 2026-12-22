/**
 * The text to show the user for a caught `error`. Tauri's `invoke` rejects with
 * the bare string from the Rust `Err`, not an `Error`, so checking only for an
 * `Error` would lose the message.
 */
export function errorText(error: unknown, fallback: string): string {
  const text = error instanceof Error ? error.message : error;
  return typeof text === "string" && text.trim() ? text : fallback;
}
