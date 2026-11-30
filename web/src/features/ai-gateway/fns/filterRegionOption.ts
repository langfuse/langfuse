const SEGMENT_SEPARATOR = /[\s\-()./]/;
const ASCII_LETTER = /[a-z]/;
const ASCII_DIGIT = /\d/;

/**
 * Filters region options by requiring every whitespace-separated query term to
 * start a word or hyphenated code segment in the region code or label. Replaces
 * cmdk's default subsequence scorer, which matches characters scattered across
 * code and label (e.g. "eu-west" matching "us-w[e]st-1 [U]S[ West]").
 */
export function filterRegionOption(
  value: string,
  search: string,
  keywords?: string[],
) {
  const terms = normalizeSearchText(search).trim().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return 1;

  const fields = [value, ...(keywords ?? [])].map(normalizeSearchText);
  const matches = terms.every((term) =>
    fields.some((field) => matchesSegmentPrefix(field, term)),
  );
  return matches ? 1 : 0;
}

function matchesSegmentPrefix(field: string, term: string) {
  const startsWithSeparator = SEGMENT_SEPARATOR.test(term[0] ?? "");
  const startsWithDigit = ASCII_DIGIT.test(term[0] ?? "");
  let startIndex = 0;

  while (startIndex <= field.length - term.length) {
    const matchIndex = field.indexOf(term, startIndex);
    if (matchIndex === -1) return false;
    if (matchIndex === 0 || startsWithSeparator) return true;

    const prevChar = field[matchIndex - 1] ?? "";
    if (
      SEGMENT_SEPARATOR.test(prevChar) ||
      (startsWithDigit && ASCII_LETTER.test(prevChar))
    ) {
      return true;
    }
    startIndex = matchIndex + 1;
  }

  return false;
}

function normalizeSearchText(text: string) {
  return text
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase();
}
