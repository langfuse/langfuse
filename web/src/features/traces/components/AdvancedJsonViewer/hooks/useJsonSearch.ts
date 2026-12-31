/**
 * useJsonSearch - Hook for managing search-related calculations
 *
 * Handles:
 * - Building a map of rowId -> SearchMatch for O(1) lookup
 * - Getting the current match for highlighting
 * - Calculating current match index within its row
 *
 * Used by both VirtualizedJsonViewer and SimpleJsonViewer
 */

import { useMemo, useRef } from "react";
import { type SearchMatch } from "../types";
import {
  SEARCH_MATCH_LIMIT,
  getCurrentMatchIndexInRow,
  narrowSearchMatches,
  searchInTree,
} from "../utils/searchJson";
import type { TreeState } from "../utils/treeStructure";

export const EMPTY_SEARCH_MATCHES: SearchMatch[] = [];

/**
 * Search the tree once per query. Appending characters reuses the previous
 * hits instead of scanning every node again. A fresh scan still runs when the
 * query shrinks, jumps, or the previous result reached the per-string match
 * limit (later hits in that string were omitted).
 */
export function useTreeSearch(
  tree: TreeState | null,
  searchQuery: string | undefined,
): SearchMatch[] {
  const cacheRef = useRef<{
    tree: TreeState;
    query: string;
    matches: SearchMatch[];
  } | null>(null);

  const matches = useMemo(() => {
    if (!tree || !searchQuery || searchQuery.trim() === "") {
      return EMPTY_SEARCH_MATCHES;
    }

    const cache = cacheRef.current;
    const canNarrow =
      cache !== null &&
      cache.tree === tree &&
      cache.matches.length < SEARCH_MATCH_LIMIT &&
      cache.query.length > 0 &&
      searchQuery.startsWith(cache.query) &&
      searchQuery.length > cache.query.length;

    return canNarrow
      ? narrowSearchMatches(tree, cache.query, cache.matches, searchQuery)
      : searchInTree(tree, searchQuery, { caseSensitive: false });
  }, [tree, searchQuery]);

  cacheRef.current =
    !tree || !searchQuery || searchQuery.trim() === ""
      ? null
      : { tree, query: searchQuery, matches };

  return matches;
}

export function useJsonSearch(
  searchMatches: SearchMatch[],
  currentMatchIndex: number,
) {
  // Build a map of rowId -> match for quick lookup
  const matchMap = useMemo(() => {
    const map = new Map<string, SearchMatch>();
    searchMatches.forEach((match) => {
      map.set(match.rowId, match);
    });
    return map;
  }, [searchMatches]);

  // Get current match for highlighting
  const currentMatch = searchMatches[currentMatchIndex];

  // Get current match index within its row (1-based)
  const currentMatchIndexInRow = useMemo(
    () => getCurrentMatchIndexInRow(currentMatchIndex, searchMatches),
    [currentMatchIndex, searchMatches],
  );

  return {
    matchMap,
    currentMatch,
    currentMatchIndexInRow,
  };
}
