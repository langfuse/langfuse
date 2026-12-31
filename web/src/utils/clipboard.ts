/**
 * Clipboard Copy Fallback
 *
 * This fallback implementation enables copying text to clipboard when the secure Clipboard API
 * isn't available. This typically occurs when the page isn't served over HTTPS (TLS).
 *
 * Examples of affected scenarios:
 * - Self-hosted deployments without configured HTTPS certificates.
 * - Websites served over plain HTTP (except localhost and local IP addresses).
 *
 * Note:
 * - Local resources like http://localhost, http://127.0.0.1, and http://*.localhost are NOT affected.
 *
 * Important:
 * - This fallback method uses `execCommand`, which is deprecated.
 * - It will stop working once browsers fully remove support for `execCommand`.
 */
const _unsafeNonSecureCopyToClipboard = (text: string): boolean => {
  try {
    const previousActiveElement =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    // Append beside the active element so focusing the fallback textarea keeps
    // focus inside open popovers/menus (e.g. FloatingFocusManager) instead of
    // triggering a focus-out dismissal.
    const container = previousActiveElement?.parentElement ?? document.body;
    const textArea = document.createElement("textarea");
    textArea.value = text;
    textArea.style.position = "fixed";
    textArea.style.left = "-9999px";
    container.appendChild(textArea);
    try {
      textArea.focus({ preventScroll: true });
      textArea.select();
      // eslint-disable-next-line @typescript-eslint/no-deprecated -- Fallback for non-secure contexts where the Clipboard API is unavailable.
      return document.execCommand("copy");
    } finally {
      textArea.remove();
      previousActiveElement?.focus({ preventScroll: true });
    }
  } catch (error) {
    console.error("Unable to copy to clipboard", error);
    return false;
  }
};

/**
 * Copy text to clipboard using clipboard api or fallback to _unsafeNonSecureCopyToClipboard for non secure contexts
 *
 * @param text - Text to copy to clipboard
 * @returns Promise<void>
 */
export const copyTextToClipboard = async (
  text: string,
  options?: { requireSuccess?: boolean },
) => {
  if (typeof navigator.clipboard?.writeText === "function") {
    return navigator.clipboard.writeText(text);
  }
  const copied = _unsafeNonSecureCopyToClipboard(text);
  if (options?.requireSuccess && !copied) {
    throw new Error("Couldn't copy to clipboard");
  }
};

/**
 * Copy rich content while keeping a useful plain-text representation.
 *
 * Exposing `navigator.clipboard.write` is not the same as accepting a
 * multi-MIME write: browsers reject unsupported types, and a rejection here
 * would otherwise leave the clipboard untouched while the caller reports
 * success. Fall back to the plain-text path so the copy still lands.
 */
export const copyRichTextToClipboard = async ({
  text,
  html,
}: {
  text: string;
  html: string;
}) => {
  if (
    typeof navigator.clipboard?.write === "function" &&
    typeof ClipboardItem !== "undefined"
  ) {
    try {
      return await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": new Blob([text], { type: "text/plain" }),
          "text/html": new Blob([html], { type: "text/html" }),
        }),
      ]);
    } catch {
      // Fall through to the plain-text write below.
    }
  }

  return copyTextToClipboard(text);
};

/**
 * Read text from the clipboard. Returns null when the async Clipboard API is
 * unavailable (non-secure context) or the user/browser denied the read —
 * there is no legacy fallback for reading. Callers should treat null as
 * "cannot know what's in the clipboard", not as "clipboard is empty".
 */
export const readTextFromClipboard = async (): Promise<string | null> => {
  if (typeof navigator.clipboard?.readText !== "function") {
    return null;
  }
  try {
    return await navigator.clipboard.readText();
  } catch {
    return null;
  }
};
