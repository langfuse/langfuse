import { useEffect, useRef } from "react";
import {
  registerAnnotationEntry,
  type AnnotationEntryVariant,
} from "@/src/features/scores/lib/annotationEntryShortcut";

/**
 * `a` opens annotation the same way the Annotate button does.
 * Mount one next to each page-level Annotate button. A detail entry wins
 * when an observation header and the trace header are both on screen.
 */
export function AnnotationEntryShortcut({
  enabled,
  variant = "page",
  onOpen,
}: {
  enabled: boolean;
  variant?: AnnotationEntryVariant;
  onOpen: () => void;
}) {
  const nodeRef = useRef<HTMLSpanElement>(null);
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;

  useEffect(() => {
    const node = nodeRef.current;
    if (!enabled || !node) return;
    return registerAnnotationEntry({
      node,
      variant,
      open: () => onOpenRef.current(),
    });
  }, [enabled, variant]);

  return <span ref={nodeRef} hidden />;
}
