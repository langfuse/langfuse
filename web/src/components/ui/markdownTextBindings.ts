type MarkdownNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownNode[];
};
const token = /\{\{\s*([^{}]+?)\s*\}\}/g;

/** Bind text after Markdown extensions have parsed the authored document. */
export function remarkTextBindings({
  values,
  maxCharacters,
}: {
  values: Readonly<Record<string, string>>;
  maxCharacters: number;
}) {
  return (tree: MarkdownNode) => {
    let remaining = maxCharacters;
    const stack = [tree];
    const append = (value: string) => {
      if (remaining === 0) return "";
      const length = Math.min(value.length, remaining);
      remaining -= length;
      return value.length > length
        ? `${value.slice(0, Math.max(0, length - 1))}…`
        : value;
    };
    while (stack.length > 0) {
      const node = stack.pop()!;
      // Destinations stay authored: result values cannot become navigation or media requests.
      if (node.url && /\{\{|%7B%7B/i.test(node.url)) node.url = "";
      if (
        (node.type === "text" ||
          node.type === "code" ||
          node.type === "inlineCode") &&
        node.value !== undefined
      ) {
        const parts: string[] = [];
        let cursor = 0;
        for (const match of node.value.matchAll(token)) {
          parts.push(append(node.value.slice(cursor, match.index)));
          const key = match[1]!.trim();
          parts.push(
            append(Object.hasOwn(values, key) ? values[key]! : match[0]),
          );
          cursor = match.index! + match[0].length;
          if (remaining === 0) break;
        }
        parts.push(append(node.value.slice(cursor)));
        node.value = parts.join("");
      }
      if (node.children) stack.push(...node.children.toReversed());
    }
  };
}
