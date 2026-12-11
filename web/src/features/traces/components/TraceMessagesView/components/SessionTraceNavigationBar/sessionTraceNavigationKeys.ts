const ARROW_OWNER_ROLES = new Set([
  "slider",
  "tab",
  "option",
  "listbox",
  "menu",
  "menuitem",
  "menuitemcheckbox",
  "menuitemradio",
  "treeitem",
  "tree",
  "combobox",
  "spinbutton",
  "radio",
  "scrollbar",
  "separator",
  "grid",
  "gridcell",
  "row",
]);

const ARROW_OWNER_SELECTOR = [
  "[role='tablist']",
  "[role='listbox']",
  "[role='menu']",
  "[role='tree']",
  "[role='radiogroup']",
  "[role='slider']",
  "[role='grid']",
  ".cm-editor",
  "[data-radix-collection-item]",
].join(",");

function isTypingTarget(target: EventTarget | null) {
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    (target instanceof HTMLElement &&
      (target.isContentEditable || target.getAttribute("role") === "textbox"))
  );
}

function foreignDialogOpen(root: HTMLElement | null) {
  const dialogs = document.querySelectorAll('[role="dialog"]');
  for (const dialog of dialogs) {
    if (dialog.getAttribute("aria-hidden") === "true") continue;
    if (dialog.getAttribute("data-state") === "closed") continue;
    if (root && dialog.contains(root)) continue;
    return true;
  }
  return false;
}

/** Focused widgets that move selection with the arrow keys. */
function focusOwnsArrowKeys(target: EventTarget | null) {
  if (!(target instanceof Element)) return false;
  const role = target.getAttribute("role");
  if (role !== null && ARROW_OWNER_ROLES.has(role)) return true;
  return target.closest(ARROW_OWNER_SELECTOR) !== null;
}

type KeyInput = {
  key: string;
  shiftKey: boolean;
  metaKey: boolean;
  ctrlKey: boolean;
  altKey: boolean;
  defaultPrevented: boolean;
  target: EventTarget | null;
};

/**
 * Previous/next session trace from the keyboard.
 * Shift+K / Shift+J stay as they were. Plain Left/Right do the same job
 * and yield when another control already handled the event or owns arrows.
 * Annotation queue pages bind bare arrows to the previous and next item, so
 * those pages keep them. Shift+J and Shift+K still move within the session.
 */
export function sessionTraceKeyAction(
  event: KeyInput,
  options: {
    root: HTMLElement | null;
    hasPrevious: boolean;
    hasNext: boolean;
    annotationQueuePage: boolean;
  },
): "previous" | "next" | null {
  if (
    event.defaultPrevented ||
    event.metaKey ||
    event.ctrlKey ||
    event.altKey
  ) {
    return null;
  }
  if (isTypingTarget(event.target) || foreignDialogOpen(options.root)) {
    return null;
  }
  const key = event.key.toLowerCase();
  if (event.shiftKey) {
    if (key === "k" && options.hasPrevious) return "previous";
    if (key === "j" && options.hasNext) return "next";
    return null;
  }
  if (key !== "arrowleft" && key !== "arrowright") return null;
  if (options.annotationQueuePage || focusOwnsArrowKeys(event.target)) {
    return null;
  }
  if (key === "arrowleft" && options.hasPrevious) return "previous";
  if (key === "arrowright" && options.hasNext) return "next";
  return null;
}
