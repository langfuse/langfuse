import { type TreeNode } from "../types/treeNode";

/**
 * Collects all descendant IDs from a TreeNode using iterative DFS.
 * Does NOT include the node itself - only its descendants.
 */
export function getDescendantIds(node: TreeNode): string[] {
  const ids: string[] = [];
  const stack = [...node.children];
  while (stack.length > 0) {
    const current = stack.pop()!;
    ids.push(current.id);
    stack.push(...current.children);
  }
  return ids;
}
