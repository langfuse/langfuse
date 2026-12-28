import {
  blocksAnnotationShortcut,
  hasBlockingOverlay,
  isAvailableAnnotationForm,
  isPlainKey,
} from "@/src/features/scores/lib/keyboardShortcuts";

export type AnnotationEntryVariant = "page" | "detail";

type AnnotationEntry = {
  node: HTMLElement;
  variant: AnnotationEntryVariant;
  open: () => void;
};

const entries = new Map<HTMLElement, AnnotationEntry>();

function chooseAnnotationEntry(): AnnotationEntry | undefined {
  let page: AnnotationEntry | undefined;
  let detail: AnnotationEntry | undefined;
  for (const entry of entries.values()) {
    if (!entry.node.isConnected) continue;
    if (entry.variant === "detail") detail = entry;
    else page = entry;
  }
  // The observation header is the thing on screen when both it and the page
  // header expose Annotate. A hidden header does not register.
  return detail ?? page;
}

function onAnnotationEntryKeyDown(event: KeyboardEvent) {
  if (!isPlainKey(event, "a")) return;
  if (
    blocksAnnotationShortcut(event.target) ||
    blocksAnnotationShortcut(document.activeElement)
  )
    return;
  if (
    Array.from(document.querySelectorAll("[data-annotation-form]")).some(
      isAvailableAnnotationForm,
    )
  )
    return;
  const entry = chooseAnnotationEntry();
  // A peek sheet that contains this header is the page, not a blocking dialog.
  // A menu or dialog portaled outside the header still suspends the shortcut.
  if (!entry || hasBlockingOverlay(entry.node)) return;
  event.preventDefault();
  event.stopImmediatePropagation();
  entry.open();
}

export function registerAnnotationEntry(entry: AnnotationEntry): () => void {
  entries.set(entry.node, entry);
  if (entries.size === 1) {
    window.addEventListener("keydown", onAnnotationEntryKeyDown);
  }
  return () => {
    entries.delete(entry.node);
    if (entries.size === 0) {
      window.removeEventListener("keydown", onAnnotationEntryKeyDown);
    }
  };
}
