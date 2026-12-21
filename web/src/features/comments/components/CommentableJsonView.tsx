/**
 * CommentableJsonView - Wrapper component that enables text selection for inline comments
 *
 * Wraps JSON viewer content and tracks text selection to enable inline comments.
 */

import { useRef, type ReactNode } from "react";
import { useTextSelection } from "../hooks/useTextSelection";

interface CommentableJsonViewProps {
  children: ReactNode;
  enabled?: boolean;
}

export function CommentableJsonView({
  children,
  enabled = true,
}: CommentableJsonViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  useTextSelection({ containerRef, enabled });

  return <div ref={containerRef}>{children}</div>;
}
