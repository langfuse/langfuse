import { contributesToContinuity } from "./continuity";
import { isEnrichmentPart, type PreparedMessage } from "./messages";

type Occurrences = { shown: number; seen: number };

export const hasMedia = (message: PreparedMessage) =>
  message.parts.some((part) => part.type === "file" && part.reasoning !== true);

/**
 * Pair historical media messages replaced in place by non-media placeholders
 * (for example, sliding-window screenshot replacement) when followed by a
 * matching continuity anchor. Tail messages without a following anchor are
 * never treated as replaced.
 */
export function findReplacedMedia(
  messages: PreparedMessage[],
  input: PreparedMessage[],
) {
  const shown = new Set<PreparedMessage>();
  const placeholders = new Set<PreparedMessage>();
  if (
    !messages.some(
      (message) => contributesToContinuity(message) && hasMedia(message),
    )
  )
    return { shown, placeholders };
  const previous = messages.filter(contributesToContinuity);
  const incoming = input.filter(contributesToContinuity);

  for (let i = 0; i < previous.length && i < incoming.length; i++) {
    if (previous[i]!.identityKey === incoming[i]!.identityKey) continue;
    let j = i;
    while (
      j < previous.length &&
      j < incoming.length &&
      hasMedia(previous[j]!) &&
      !hasMedia(incoming[j]!) &&
      previous[j]!.role === incoming[j]!.role
    ) {
      j++;
    }
    if (
      j > i &&
      j < previous.length &&
      j < incoming.length &&
      previous[j]!.identityKey === incoming[j]!.identityKey
    ) {
      for (let k = i; k < j; k++) {
        shown.add(previous[k]!);
        placeholders.add(incoming[k]!);
      }
      i = j;
      continue;
    }
    break;
  }

  return { shown, placeholders };
}

/** Match each input occurrence to one already-shown occurrence within a generation. */
export function createMessageDeduplicator(
  messages: PreparedMessage[],
  input: PreparedMessage[] = [],
) {
  const identities = new Map<string, Occurrences>();
  const enrichments = new Map<string, Occurrences>();
  const replacedMedia = findReplacedMedia(messages, input);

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
  // Exclude media slots replaced in this replay so identical new media later
  // in the input is not suppressed as a duplicate of the replaced slot.
  for (const message of messages) {
    const identity = countsFor(identities, message.identityKey);
    const enrichment = countsFor(enrichments, message.enrichmentKey);
    if (identity && !replacedMedia.shown.has(message)) identity.shown++;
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
    // Placeholders replay an earlier media slot without counting against
    // literal matching text emitted later in the same input.
    const repeatsIdentity =
      replacedMedia.placeholders.has(message) ||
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
