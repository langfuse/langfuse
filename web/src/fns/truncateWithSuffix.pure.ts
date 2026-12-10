import { splitGraphemes } from "./splitGraphemes.pure";

export function truncateWithSuffix(
  str: string,
  n: number,
  {
    suffix,
    limitIncludesSuffix,
  }: { suffix: string; limitIncludesSuffix: boolean },
) {
  const graphemes = splitGraphemes(str);
  if (graphemes.length > n) {
    if (!limitIncludesSuffix) return graphemes.slice(0, n).join("") + suffix;

    const limit = Math.max(0, Math.floor(n));
    const suffixGraphemes = splitGraphemes(suffix).slice(0, limit);
    return (
      graphemes.slice(0, limit - suffixGraphemes.length).join("") +
      suffixGraphemes.join("")
    );
  }
  return str;
}
