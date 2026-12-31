import { EditorView } from "@uiw/react-codemirror";
import {
  EditorSelection,
  type Extension,
  type SelectionRange,
} from "@codemirror/state";

/**
 * Collects files from a drop/paste transfer, falling back to `items` for
 * sources (e.g. clipboard images) that don't populate `files`. Exported so other
 * paste handlers (e.g. magic paste) can detect a file paste with the exact same
 * definition, avoiding a gap where both handlers defer and the default fires.
 */
export function extractTransferFiles(
  data: DataTransfer | null | undefined,
): File[] {
  if (!data) return [];
  if (data.files.length > 0) return Array.from(data.files);
  const files: File[] = [];
  for (const item of Array.from(data.items)) {
    if (item.kind === "file") {
      const file = item.getAsFile();
      if (file) files.push(file);
    }
  }
  return files;
}

/**
 * CodeMirror extension that forwards dropped/pasted files to `onFiles` with the
 * drop position or paste selection. Plain text is left to the editor.
 */
export function createFileDropPasteExtension({
  onFiles,
}: {
  onFiles: (files: File[], view: EditorView, target?: SelectionRange) => void;
}): Extension {
  return EditorView.domEventHandlers({
    drop(event, view) {
      const files = extractTransferFiles(event.dataTransfer);
      if (files.length === 0) return false;
      event.preventDefault();
      const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
      onFiles(
        files,
        view,
        pos == null ? undefined : EditorSelection.cursor(pos),
      );
      return true;
    },
    paste(event, view) {
      const files = extractTransferFiles(event.clipboardData);
      if (files.length === 0) return false;
      event.preventDefault();
      onFiles(files, view, view.state.selection.main);
      return true;
    },
  });
}
