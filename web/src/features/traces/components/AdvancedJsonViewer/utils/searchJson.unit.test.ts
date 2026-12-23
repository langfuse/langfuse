// @vitest-environment node

/**
 * Tests for searchJson.ts utilities
 *
 * Critical functionality: search matching, highlight positioning, match counting
 */

import {
  SEARCH_MATCH_LIMIT,
  searchInTree,
  narrowSearchMatches,
  getMatchCountsPerNode,
  highlightText,
} from "./searchJson";
import { buildTreeFromJSON } from "./treeStructure";

describe("searchJson", () => {
  describe("searchInTree", () => {
    it("should find matches case-insensitively by default", () => {
      const tree = buildTreeFromJSON(
        { name: "John", status: "ACTIVE" },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "john", { caseSensitive: false });
      expect(matches.length).toBe(1);
      expect(matches[0]?.matchType).toBe("value");
      expect(matches[0]?.matchedText).toBe("John");
    });

    it("should respect case-sensitive search", () => {
      const tree = buildTreeFromJSON(
        { name: "John", status: "ACTIVE" },
        { rootKey: "root", initialExpansion: true },
      );

      const matchesInsensitive = searchInTree(tree, "john", {
        caseSensitive: false,
      });
      expect(matchesInsensitive.length).toBe(1);

      const matchesSensitive = searchInTree(tree, "john", {
        caseSensitive: true,
      });
      expect(matchesSensitive.length).toBe(0);
    });

    it("should find matches in keys", () => {
      const tree = buildTreeFromJSON(
        { userName: "Alice", userAge: 25 },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "user", { caseSensitive: false });
      expect(matches.length).toBe(2);
      expect(matches.every((m) => m.matchType === "key")).toBe(true);
    });

    it("should find matches in values", () => {
      const tree = buildTreeFromJSON(
        { status: "active", role: "admin" },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "active", { caseSensitive: false });
      expect(matches.length).toBe(1);
      expect(matches[0]?.matchType).toBe("value");
    });

    it("should handle regex patterns", () => {
      const tree = buildTreeFromJSON(
        { email: "user@example.com", name: "user123" },
        { rootKey: "root", initialExpansion: true },
      );

      // Valid regex: match email pattern
      const matches = searchInTree(tree, "user.*com", {
        caseSensitive: false,
        useRegex: true,
      });
      expect(matches.length).toBeGreaterThan(0);
    });

    it("should handle multiple matches in same string", () => {
      const tree = buildTreeFromJSON(
        { text: "hello hello world" },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "hello", { caseSensitive: false });
      // Each match in the string creates a separate SearchMatch entry
      expect(matches.length).toBe(2); // Two matches (both "hello")
    });

    it("stops after the match limit on a repeated needle", () => {
      const tree = buildTreeFromJSON(
        { blob: "a".repeat(7_000) },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "a", { caseSensitive: false });

      expect(matches.length).toBe(SEARCH_MATCH_LIMIT);
      expect(matches.length).toBeLessThan(7_000);
      expect(matches[0]).toMatchObject({
        matchType: "value",
        highlightStart: 0,
        highlightEnd: 1,
        matchedText: "a",
      });
      expect(matches[1]?.highlightStart).toBe(1);
    });

    it("still searches later values after one value hits the match limit", () => {
      const tree = buildTreeFromJSON(
        { blob: "a".repeat(7_000), tail: "tail-marker" },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "a", { caseSensitive: false });

      expect(
        matches.some((match) => String(match.rowId).includes("tail")),
      ).toBe(true);
    });

    it("narrows an extended query to the same hits as a fresh search", () => {
      const tree = buildTreeFromJSON(
        { name: "John", note: "johnny joined" },
        { rootKey: "root", initialExpansion: true },
      );

      const broad = searchInTree(tree, "jo", { caseSensitive: false });
      const narrowed = narrowSearchMatches(tree, "jo", broad, "joh");
      const fresh = searchInTree(tree, "joh", { caseSensitive: false });

      expect(narrowed).toEqual(fresh);
    });

    it("keeps a hit whose lowercase form is longer than the original", () => {
      const tree = buildTreeFromJSON(
        { city: "İstanbul" },
        { rootKey: "root", initialExpansion: true },
      );

      const broad = searchInTree(tree, "İstanbu", { caseSensitive: false });
      const narrowed = narrowSearchMatches(tree, "İstanbu", broad, "İstanbul");
      const fresh = searchInTree(tree, "İstanbul", { caseSensitive: false });

      expect(broad.length).toBeGreaterThan(0);
      expect(narrowed).toEqual(fresh);
    });

    it("keeps a final-sigma hit when the query grows by Σ", () => {
      const tree = buildTreeFromJSON(
        { word: "ΟΔΟΣ" },
        { rootKey: "root", initialExpansion: true },
      );

      const broad = searchInTree(tree, "ΟΔΟ", { caseSensitive: false });
      const narrowed = narrowSearchMatches(tree, "ΟΔΟ", broad, "ΟΔΟΣ");
      const fresh = searchInTree(tree, "ΟΔΟΣ", { caseSensitive: false });

      expect(broad.length).toBeGreaterThan(0);
      expect(narrowed).toEqual(fresh);
    });

    it("should return empty array for empty query", () => {
      const tree = buildTreeFromJSON(
        { data: "test" },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "", { caseSensitive: false });
      expect(matches.length).toBe(0);
    });

    it("should handle special characters in search", () => {
      const tree = buildTreeFromJSON(
        { path: "/api/v1/users", symbol: "$price" },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "/api", { caseSensitive: false });
      expect(matches.length).toBe(1);
      expect(matches[0]?.matchedText).toContain("/api");
    });
  });

  describe("getMatchCountsPerNode", () => {
    it("should count matches in node and descendants", () => {
      const tree = buildTreeFromJSON(
        {
          user: {
            name: "test",
            email: "test@example.com",
            settings: { theme: "test-theme" },
          },
        },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "test", { caseSensitive: false });
      const counts = getMatchCountsPerNode(tree, matches);

      // Root should have count including all descendants
      const rootCount = counts.get(tree.rootNode.id);
      expect(rootCount).toBeGreaterThan(0);

      // User node should have count from children
      const userNode = tree.rootNode.children[0];
      if (userNode) {
        const userCount = counts.get(userNode.id);
        expect(userCount).toBeGreaterThan(0);
      }
    });

    it("returns no counts when nothing matches", () => {
      const tree = buildTreeFromJSON(
        { data: "value" },
        { rootKey: "root", initialExpansion: true },
      );

      const matches = searchInTree(tree, "xyz123notfound", {
        caseSensitive: false,
      });
      const counts = getMatchCountsPerNode(tree, matches);

      expect(matches.length).toBe(0);
      // No matches means no counts. The row badge treats a missing count as zero.
      expect(counts.size).toBe(0);
    });
  });

  describe("highlightText", () => {
    it("should split text into segments with highlight", () => {
      const segments = highlightText("hello world", 0, 5);

      expect(segments.length).toBe(2);
      expect(segments[0]).toEqual({
        text: "hello",
        isHighlight: true,
      });
      expect(segments[1]).toEqual({
        text: " world",
        isHighlight: false,
      });
    });

    it("should handle highlight in middle of text", () => {
      const segments = highlightText("hello world", 6, 11);

      expect(segments.length).toBe(2);
      expect(segments[0]).toEqual({
        text: "hello ",
        isHighlight: false,
      });
      expect(segments[1]).toEqual({
        text: "world",
        isHighlight: true,
      });
    });

    it("should return single segment when no highlight", () => {
      const segments = highlightText("hello world");

      expect(segments.length).toBe(1);
      expect(segments[0]).toEqual({
        text: "hello world",
        isHighlight: false,
      });
    });

    it("should handle highlight at start", () => {
      const segments = highlightText("hello", 0, 5);

      expect(segments.length).toBe(1);
      expect(segments[0]).toEqual({
        text: "hello",
        isHighlight: true,
      });
    });

    it("should handle empty text", () => {
      const segments = highlightText("");

      expect(segments.length).toBe(1);
      expect(segments[0]).toEqual({
        text: "",
        isHighlight: false,
      });
    });
  });
});
