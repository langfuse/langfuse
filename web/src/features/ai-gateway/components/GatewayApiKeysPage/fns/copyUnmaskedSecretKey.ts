import type { ClipboardEvent } from "react";

/** Replaces a masked secret in a native selection copy with the real key. */
export function copyUnmaskedSecretKey(
  event: ClipboardEvent<HTMLElement>,
  maskedKey: string,
  secretKey: string,
) {
  const selected = event.currentTarget.ownerDocument.getSelection()?.toString();
  if (!selected?.includes(maskedKey)) return false;

  event.clipboardData.setData(
    "text/plain",
    selected.replaceAll(maskedKey, secretKey),
  );
  event.preventDefault();
  return true;
}
