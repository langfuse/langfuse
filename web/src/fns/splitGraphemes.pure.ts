const graphemeSegmenter = new Intl.Segmenter(undefined, {
  granularity: "grapheme",
});

export function splitGraphemes(str: string): string[] {
  return Array.from(graphemeSegmenter.segment(str), ({ segment }) => segment);
}
