import { contributesToContinuity } from "./continuity";
import { isEnrichmentPart, type PreparedMessage } from "./messages";

type Occurrences = { shown: number; seen: number };

const hasMedia = (message: PreparedMessage) =>
  message.parts.some((part) => part.type === "file" && part.reasoning !== true);

/**
 * Pair historical media messages replaced in place by non-media placeholders
 * (for example, sliding-window screenshot compaction) when followed by a
 * matching continuity anchor. Tail messages without a following anchor are
 * never treated as compacted.
 */
function findCompactedMedia(
  messages: PreparedMessage[],
  input: PreparedMessage[],
) {
  const compactedShown = new Set<PreparedMessage>();
  const compactedInput = new Set<PreparedMessage>();
  const shown = messages.filter(contributesToContinuity);
  if (!shown.some(hasMedia)) return { compactedShown, compactedInput };
  const incoming = input.filter(contributesToContinuity);

  for (let i = 0; i < shown.length && i < incoming.length; i++) {
    if (shown[i]!.identityKey === incoming[i]!.identityKey) continue;
    let j = i;
    while (
      j < shown.length &&
      j < incoming.length &&
      hasMedia(shown[j]!) &&
      !hasMedia(incoming[j]!) &&
      shown[j]!.role === incoming[j]!.role
    ) {
      j++;
    }
    if (
      j > i &&
      j < shown.length &&
      j < incoming.length &&
      shown[j]!.identityKey === incoming[j]!.identityKey
    ) {
      for (let k = i; k < j; k++) {
        compactedShown.add(shown[k]!);
        compactedInput.add(incoming[k]!);
      }
      i = j;
      continue;
    }
    break;
  }

  return { compactedShown, compactedInput };
}

/** Match each input occurrence to one already-shown occurrence within a generation. */
export function createMessageDeduplicator(
  messages: PreparedMessage[],
  input: PreparedMessage[] = [],
) {
  const identities = new Map<string, Occurrences>();
  const enrichments = new Map<string, Occurrences>();
  const { compactedShown, compactedInput } = findCompactedMedia(
    messages,
    input,
  );

  const countsFor = (
    counts: Map<string, Occurrences>,
    key: string | undefined,
  ) => {
    if (key === undefined) return undefined;
    const existing = counts.get(key);
    if (existing) return existing;
    const entry = { shown: 0, seen: 0 };
    counts.set(key, entry);
    return entry;
  };

  // Identity and enrichment parts may be replayed together or separately.
  // Exclude media slots compacted in this replay so identical new media later
  // in the input is not suppressed as a duplicate of the compacted slot.
  for (const message of messages) {
    const identity = countsFor(identities, message.identityKey);
    const enrichment = countsFor(enrichments, message.enrichmentKey);
    if (identity && !compactedShown.has(message)) identity.shown++;
    if (enrichment) enrichment.shown++;
  }

  return (message: PreparedMessage) => {
    const whole = {
      parts: message.parts,
      identityKey: message.identityKey,
      enrichmentKey: message.enrichmentKey,
      isEnrichment: false,
    };
    if (message.source === "output") return whole;

    const identity = countsFor(identities, message.identityKey);
    const enrichment = countsFor(enrichments, message.enrichmentKey);
    // Compacted placeholders replay an earlier media slot without counting
    // against literal matching text emitted later in the same input.
    const repeatsIdentity =
      compactedInput.has(message) ||
      !identity ||
      ++identity.seen <= identity.shown;
    const repeatsEnrichment =
      !enrichment || ++enrichment.seen <= enrichment.shown;

    // Count retained enrichment before checking later input occurrences.
    if (enrichment && (!repeatsIdentity || !repeatsEnrichment))
      enrichment.shown++;
    if (!repeatsIdentity) return whole;
    if (!repeatsEnrichment)
      return {
        ...whole,
        parts: message.parts.filter(isEnrichmentPart),
        identityKey: undefined,
        isEnrichment: message.identityKey !== undefined,
      };
    return undefined;
  };
}
