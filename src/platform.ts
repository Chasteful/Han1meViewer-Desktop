// Platform helpers for small UI differences (shortcut labels / modifier key).
// The actual detection is done in index.html and stored on <html data-platform="..."> so the
// CSS can react before React mounts; this module mirrors that value for the components.
const isMac =
  typeof document !== "undefined" &&
  document.documentElement.dataset.platform === "macos";

export const IS_MACOS = isMac;

/** Label of the primary shortcut modifier: ⌘ on macOS, Ctrl elsewhere. */
export const MOD_KEY_LABEL = isMac ? "⌘" : "Ctrl";

/** True when the platform's primary shortcut modifier is held. */
export function hasPrimaryModifier(event: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return isMac ? event.metaKey : event.ctrlKey;
}
