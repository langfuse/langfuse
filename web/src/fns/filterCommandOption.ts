const WORD_SEPARATOR = /[^\p{L}\p{N}]+/u;
const MULTI_TERM_SCALE = 0.9;

const RANK = {
  EXACT: 1,
  STARTS_WITH: 0.8,
  WORD_START: 0.6,
  CONTAINS: 0.4,
  ACRONYM: 0.2,
  NO_MATCH: 0,
} as const;

/**
 * Ranked cmdk-compatible option filter: exact > starts-with > word start >
 * contains > acronym (word initials), hiding scattered-letter fuzzy matches.
 */
export function filterCommandOption(
  value: string,
  search: string,
  keywords?: string[],
) {
  const query = normalizeText(search);
  if (query.length === 0) return RANK.EXACT;

  const candidates = [value, ...(keywords ?? [])]
    .map(normalizeText)
    .filter((field) => field.length > 0);
  if (candidates.length === 0) return RANK.NO_MATCH;

  const fullScore = scoreSingleQuery(candidates, query);
  const terms = query.split(" ");
  if (terms.length <= 1) return fullScore;

  // Multi-word queries can span separators or value + keywords (e.g. "europe west").
  let minTermScore: number = RANK.EXACT;
  for (const term of terms) {
    const termScore = scoreSingleQuery(candidates, term);
    if (termScore === RANK.NO_MATCH) return fullScore;
    if (termScore < minTermScore) minTermScore = termScore;
  }

  return Math.max(fullScore, minTermScore * MULTI_TERM_SCALE);
}

function scoreSingleQuery(candidates: string[], query: string) {
  let best: number = RANK.NO_MATCH;
  for (const candidate of candidates) {
    const score = scoreField(candidate, query);
    if (score === RANK.EXACT) return score;
    if (score > best) best = score;
  }
  return best;
}

function scoreField(candidate: string, query: string) {
  if (candidate === query) return RANK.EXACT;
  if (candidate.startsWith(query)) return RANK.STARTS_WITH;
  if (matchesWordStart(candidate, query)) return RANK.WORD_START;
  if (candidate.includes(query)) return RANK.CONTAINS;
  if (matchesAcronym(candidate, query)) return RANK.ACRONYM;
  return RANK.NO_MATCH;
}

function matchesWordStart(candidate: string, query: string) {
  let startIndex = 1;
  while (startIndex <= candidate.length - query.length) {
    const matchIndex = candidate.indexOf(query, startIndex);
    if (matchIndex === -1) return false;
    if (WORD_SEPARATOR.test(candidate[matchIndex - 1] ?? "")) return true;
    startIndex = matchIndex + 1;
  }
  return false;
}

function matchesAcronym(candidate: string, query: string) {
  if (query.length < 2) return false;
  const words = candidate
    .split(WORD_SEPARATOR)
    .filter((word) => word.length > 0);
  if (words.length < 2) return false;
  const acronym = words.map((word) => word[0]).join("");
  return acronym.includes(query);
}

function normalizeText(text: string) {
  return text
    .normalize("NFD")
    .replaceAll(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
    .replaceAll(/\s+/g, " ");
}
