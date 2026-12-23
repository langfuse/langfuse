/**
 * JSON search implementation
 *
 * Search through flattened JSON rows and find matches in keys and values.
 * Zero dependencies - simple string matching with optional regex support.
 */

import type { SearchMatch, SearchOptions } from "../types";
import type { TreeNode, TreeState } from "./treeStructure";

/**
 * Hard cap on recorded hits for one query.
 *
 * A repeated character in a large string otherwise allocates one match object
 * per occurrence on every keystroke. Navigation still walks the first hits in
 * document order; further hits in that value are omitted.
 */
export const SEARCH_MATCH_LIMIT = 2_000;

const loweredText = new WeakMap<TreeNode, { key?: string; value?: string }>();

function cachedLower(
  node: TreeNode,
  kind: "key" | "value",
  text: string,
): string {
  let entry = loweredText.get(node);
  if (!entry) {
    entry = {};
    loweredText.set(node, entry);
  }
  const cached = entry[kind];
  if (cached !== undefined) return cached;
  const lower = text.toLowerCase();
  entry[kind] = lower;
  return lower;
}

/**
 * Find matches of a search query in a string, stopping at `maxMatches`.
 *
 * `haystack` is the string `indexOf` runs on (already lowercased when the
 * search is case-insensitive). `text` is the original, used for the matched
 * slice. A shared global regex keeps `lastIndex` across calls, so each string
 * starts from 0.
 */
function findMatchesInString(
  text: string,
  haystack: string,
  query: string,
  regex: RegExp | null,
  maxMatches: number,
): Array<{ start: number; end: number; text: string }> {
  const matches: Array<{ start: number; end: number; text: string }> = [];
  if (maxMatches <= 0 || query.length === 0) return matches;

  if (regex) {
    regex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while (matches.length < maxMatches && (match = regex.exec(text)) !== null) {
      matches.push({
        start: match.index,
        end: match.index + match[0].length,
        text: match[0],
      });
      // An empty pattern would otherwise loop on the same index.
      if (match[0].length === 0) regex.lastIndex += 1;
    }
  } else {
    let startIndex = 0;
    while (matches.length < maxMatches) {
      const index = haystack.indexOf(query, startIndex);
      if (index === -1) break;

      matches.push({
        start: index,
        end: index + query.length,
        text: text.slice(index, index + query.length),
      });

      startIndex = index + 1;
    }
  }

  return matches;
}

/**
 * Get the index of the current match within its row
 * Returns 1-based index (1, 2, 3...) or undefined if not found
 *
 * @param currentMatchIndex - Global current match index
 * @param matches - All search matches
 * @returns 1-based index within the row, or undefined
 */
export function getCurrentMatchIndexInRow(
  currentMatchIndex: number,
  matches: SearchMatch[],
): number | undefined {
  const currentMatch = matches[currentMatchIndex];
  if (!currentMatch) return undefined;

  // Get all matches for this row
  const rowMatches = matches.filter((m) => m.rowId === currentMatch.rowId);

  // Find the index of the current match within the row's matches
  const indexInRow = rowMatches.findIndex(
    (m) =>
      m.rowIndex === currentMatch.rowIndex &&
      m.matchType === currentMatch.matchType &&
      m.highlightStart === currentMatch.highlightStart,
  );

  return indexInRow !== -1 ? indexInRow + 1 : undefined; // 1-based
}

/**
 * Get search statistics
 */
/**
 * Highlight text with search match positions
 * Returns array of segments with highlight info
 */
interface TextSegment {
  text: string;
  isHighlight: boolean;
}

/** @internal */
export function highlightText(
  text: string,
  highlightStart?: number,
  highlightEnd?: number,
): TextSegment[] {
  if (
    highlightStart === undefined ||
    highlightEnd === undefined ||
    highlightStart < 0 ||
    highlightEnd > text.length ||
    highlightEnd < highlightStart
  ) {
    return [{ text, isHighlight: false }];
  }

  const segments: TextSegment[] = [];

  // Before highlight
  if (highlightStart > 0) {
    segments.push({
      text: text.slice(0, highlightStart),
      isHighlight: false,
    });
  }

  // Highlighted part
  segments.push({
    text: text.slice(highlightStart, highlightEnd),
    isHighlight: true,
  });

  // After highlight
  if (highlightEnd < text.length) {
    segments.push({
      text: text.slice(highlightEnd),
      isHighlight: false,
    });
  }

  return segments;
}

/**
 * ============================================================================
 * TREE-COMPATIBLE SEARCH FUNCTIONS
 * ============================================================================
 * The functions below work with TreeState instead of flat arrays.
 * They use the allNodes array (built during tree construction) for searching.
 */

/**
 * Search through tree nodes and find matches
 *
 * Uses the allNodes array from TreeState for searching.
 * This is a flat array built during tree construction, so search is still O(n).
 *
 * @param tree - Tree state to search through
 * @param query - Search query string
 * @param options - Search options
 * @returns Array of search matches
 */
export function searchInTree(
  tree: TreeState,
  query: string,
  options: SearchOptions = {},
): SearchMatch[] {
  if (!query || query.trim() === "") return [];

  const { caseSensitive = false, useRegex = false } = options;

  const matches: SearchMatch[] = [];

  // Prepare query for searching
  const searchQuery = caseSensitive ? query : query.toLowerCase();
  let regex: RegExp | null = null;

  if (useRegex) {
    try {
      regex = new RegExp(searchQuery, caseSensitive ? "g" : "gi");
    } catch (error) {
      console.warn("Invalid regex pattern:", query, error);
    }
  }

  const pushMatches = (
    node: TreeNode,
    index: number,
    matchType: "key" | "value",
    found: Array<{ start: number; end: number; text: string }>,
  ) => {
    for (const match of found) {
      if (matches.length >= SEARCH_MATCH_LIMIT) return;
      matches.push({
        rowIndex: index, // Index in allNodes array (not visible index!)
        rowId: node.id,
        matchType,
        highlightStart: match.start,
        highlightEnd: match.end,
        matchedText: match.text,
      });
    }
  };

  // Search through all nodes (allNodes is a pre-order flat array)
  for (let index = 0; index < tree.allNodes.length; index++) {
    if (matches.length >= SEARCH_MATCH_LIMIT) break;
    const node = tree.allNodes[index]!;

    const keyStr = String(node.key);
    const keyHaystack = caseSensitive
      ? keyStr
      : cachedLower(node, "key", keyStr);
    pushMatches(
      node,
      index,
      "key",
      findMatchesInString(
        keyStr,
        keyHaystack,
        searchQuery,
        regex,
        SEARCH_MATCH_LIMIT - matches.length,
      ),
    );

    // Search in value (only for primitive values)
    if (!node.isExpandable && matches.length < SEARCH_MATCH_LIMIT) {
      const valueStr = String(node.value);
      const valueHaystack = caseSensitive
        ? valueStr
        : cachedLower(node, "value", valueStr);
      pushMatches(
        node,
        index,
        "value",
        findMatchesInString(
          valueStr,
          valueHaystack,
          searchQuery,
          regex,
          SEARCH_MATCH_LIMIT - matches.length,
        ),
      );
    }
  }

  return matches;
}

/**
 * Keep hits from a shorter query that still match `nextQuery`.
 *
 * Used when the user appends characters. Only the characters after the
 * previous query are checked, at the existing hit, so a long document is not
 * scanned again. Callers must not use this when the previous result was
 * truncated at SEARCH_MATCH_LIMIT — later hits would be invisible.
 */
export function narrowSearchMatches(
  tree: TreeState,
  previousQuery: string,
  matches: SearchMatch[],
  nextQuery: string,
): SearchMatch[] {
  if (
    previousQuery.length === 0 ||
    !nextQuery.startsWith(previousQuery) ||
    nextQuery.length <= previousQuery.length
  ) {
    return searchInTree(tree, nextQuery, { caseSensitive: false });
  }

  const extra = nextQuery.slice(previousQuery.length).toLowerCase();
  const narrowed: SearchMatch[] = [];

  for (const match of matches) {
    if (narrowed.length >= SEARCH_MATCH_LIMIT) break;
    const node = tree.nodeMap.get(match.rowId);
    if (!node || match.highlightStart === undefined) continue;

    const original =
      match.matchType === "key" ? String(node.key) : String(node.value);
    const haystack =
      match.matchType === "key"
        ? cachedLower(node, "key", original)
        : cachedLower(node, "value", original);
    // toLowerCase can grow a string (Turkish İ). Hit offsets are then in a
    // different coordinate space, and extending them drops a real match.
    if (haystack.length !== original.length) {
      return searchInTree(tree, nextQuery, { caseSensitive: false });
    }

    const previousEnd = match.highlightEnd ?? match.highlightStart;
    const end = previousEnd + extra.length;
    if (end > original.length) continue;
    if (haystack.slice(previousEnd, end) !== extra) continue;

    narrowed.push({
      ...match,
      highlightEnd: end,
      matchedText: original.slice(match.highlightStart, end),
    });
  }

  return narrowed;
}

/**
 * Get count of matches per node (including descendants)
 *
 * Tree-compatible version of getMatchCountsPerRow.
 * Returns count of matches in each node and its descendants.
 *
 * @param tree - Tree state
 * @param matches - Search matches
 * @returns Map of nodeId -> match count
 */
export function getMatchCountsPerNode(
  tree: TreeState,
  matches: SearchMatch[],
): Map<string, number> {
  const counts = new Map<string, number>();
  if (matches.length === 0) return counts;

  // For each match, increment count for the matched node and all ancestors.
  // Nodes with no matches are left out; the row badge treats a missing count
  // the same as zero, and filling every node walked the whole tree per keystroke.
  for (const match of matches) {
    const node = tree.nodeMap.get(match.rowId);
    if (!node) continue;

    counts.set(node.id, (counts.get(node.id) ?? 0) + 1);

    let current = node.parentNode;
    while (current !== null) {
      counts.set(current.id, (counts.get(current.id) ?? 0) + 1);
      current = current.parentNode;
    }
  }

  return counts;
}
