import { useState, useMemo, useCallback, useEffect, useRef } from "react";
import {
  buildMultiSectionTree,
  updateSpacerHeights,
  type SectionConfig,
} from "../utils/multiSectionTree";
import {
  toggleNodeExpansion,
  exportExpansionState,
  applyExpansionState,
} from "../utils/treeExpansion";
import { useMonospaceCharWidth } from "./useMonospaceCharWidth";
import type { ExpansionState } from "../types";

export interface UseMultiSectionTreeStateProps {
  /** Data configurations (no presentation logic) */
  sectionConfigs: SectionConfig[];
  /** Indent size in pixels (default: 12) */
  indentSizePx?: number;
  /** External expansion state (full paths like "input.messages.0") */
  externalExpansionState?: ExpansionState;
  /** Callback when expansion state changes (emits Record from exportExpansionState) */
  onExpansionChange?: (state: Record<string, boolean>) => void;
}

/**
 * Hook for managing multi-section tree state
 *
 * Manages pure data structure (TreeState) separated from presentation.
 * The tree contains no React elements - only structural/semantic data.
 *
 * Features:
 * - Builds tree on mount (memoized)
 * - Tracks expansion version for re-renders
 * - Handles node toggle (JSON nodes)
 * - Handles section toggle (section headers)
 */
export function useMultiSectionTreeState({
  sectionConfigs,
  indentSizePx = 12,
  externalExpansionState,
  onExpansionChange,
}: UseMultiSectionTreeStateProps) {
  // Measure actual monospace character width for accurate width estimation
  const charWidth = useMonospaceCharWidth();

  // Build tree from data configs (memoized, pure data structure)
  const initialTree = useMemo(() => {
    const tree = buildMultiSectionTree(sectionConfigs, {
      widthConfig: {
        charWidthPx: charWidth,
        indentSizePx,
        extraBufferPx: 50,
      },
    });

    return tree;
  }, [sectionConfigs, charWidth, indentSizePx]);

  // Track expansion version (triggers re-render after toggle)
  // Tree is mutated in place (JIT approach), so we need version for React
  const [expansionVersion, setExpansionVersion] = useState(0);

  // Tree reference (mutated in place)
  const tree = initialTree;

  // Apply external expansion state when it changes OR when tree rebuilds.
  //
  // Why refs initialized with null (not current values):
  // - If initialized with current values, first render would see no changes
  //   (prevTreeRef.current === tree), so saved state would never be applied
  // - With null, first render always triggers: null !== tree → apply saved state
  //
  // Why track both state AND tree:
  // - stateChanged: User toggled nodes → state updated in context
  // - treeChanged: Navigated to different observation → tree rebuilt from new data
  // - Must apply saved state in both cases
  const prevExternalStateRef = useRef<ExpansionState | null>(null);
  const prevTreeRef = useRef<typeof tree | null>(null);
  // Set when this viewer publishes expansion. The parent echoes that state
  // back as a new object; re-applying it walks every node again.
  const suppressExternalApplyRef = useRef(false);
  useEffect(() => {
    const stateChanged =
      prevExternalStateRef.current !== externalExpansionState;
    const treeChanged = prevTreeRef.current !== tree;

    if (treeChanged) {
      suppressExternalApplyRef.current = false;
    }

    if (!externalExpansionState || (!stateChanged && !treeChanged)) {
      return;
    }

    if (!treeChanged && suppressExternalApplyRef.current) {
      suppressExternalApplyRef.current = false;
      prevExternalStateRef.current = externalExpansionState;
      prevTreeRef.current = tree;
      return;
    }

    prevExternalStateRef.current = externalExpansionState;
    prevTreeRef.current = tree;
    applyExpansionState(tree, externalExpansionState);
    updateSpacerHeights(tree, 14);
    setExpansionVersion((v) => v + 1);
  }, [externalExpansionState, tree]);

  const commitExpansion = useCallback(() => {
    updateSpacerHeights(tree, 14);
    setExpansionVersion((v) => v + 1);
  }, [tree]);

  const publishExpansion = useCallback(() => {
    if (!onExpansionChange) return;
    const newState = exportExpansionState(tree);
    suppressExternalApplyRef.current = true;
    onExpansionChange(newState);
  }, [tree, onExpansionChange]);

  // Toggle expansion of any node (JSON nodes within sections)
  const handleToggleExpansion = useCallback(
    (nodeId: string) => {
      toggleNodeExpansion(tree, nodeId);
      commitExpansion();
      publishExpansion();
    },
    [tree, commitExpansion, publishExpansion],
  );

  // Toggle section expansion (section headers)
  const handleToggleSectionExpansion = useCallback(
    (sectionKey: string) => {
      const headerNodeId = `${sectionKey}__header`;
      toggleNodeExpansion(tree, headerNodeId);
      commitExpansion();
      publishExpansion();
    },
    [tree, commitExpansion, publishExpansion],
  );

  return {
    tree,
    expansionVersion,
    handleToggleExpansion,
    handleToggleSectionExpansion,
    commitExpansion,
  };
}
