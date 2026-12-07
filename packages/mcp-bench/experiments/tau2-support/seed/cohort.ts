import { createHash } from "node:crypto";
import type { Tier } from "../../../src/experiment/types.ts";
import type { Conversation } from "./types.ts";

const TIER_SIZES: Record<Tier, number> = {
  tiny: 200,
  small: 1000,
  medium: 4000,
  full: Number.POSITIVE_INFINITY,
};

/** Changing the salt reshuffles every tier; bump the experiment version with it. */
const COHORT_SALT = "tau2-support/v1";

function rank(id: string): string {
  return createHash("sha256").update(`${COHORT_SALT}:${id}`).digest("hex");
}

/**
 * Deterministic cohort: order conversations by the hash of their id and take
 * the tier's first N. Tiers are nested (tiny ⊂ small ⊂ medium ⊂ full), so
 * growing a seed only adds conversations.
 */
export function selectCohort(all: Conversation[], tier: Tier): Conversation[] {
  const ranked = all
    .map((c) => ({ c, r: rank(c.sim.id) }))
    .sort((a, b) => (a.r < b.r ? -1 : a.r > b.r ? 1 : 0));
  return ranked
    .slice(0, Math.min(TIER_SIZES[tier], ranked.length))
    .map((x) => x.c);
}

export function cohortHash(conversations: Conversation[]): string {
  const ids = conversations.map((c) => c.sim.id).sort();
  return createHash("sha256").update(ids.join("\n")).digest("hex").slice(0, 16);
}
