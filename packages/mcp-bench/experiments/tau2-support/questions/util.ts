import { createHash } from "node:crypto";
import {
  defineQuestion,
  type Question,
} from "../../../src/experiment/types.ts";
import type { Conversation, Tau2Data } from "../seed/types.ts";

export const ALL_TIERS = ["tiny", "small", "medium", "full"] as const;

export type Tau2Question<A> = Question<Tau2Data, A>;
export function q<A>(question: Tau2Question<A>): Tau2Question<A> {
  return defineQuestion(question);
}

/**
 * Deterministic pick: rank candidates by a hash of (question id, simulation
 * id) so each question names a stable conversation that does not depend on
 * array order.
 */
export function pick(
  data: Tau2Data,
  questionId: string,
  predicate: (c: Conversation) => boolean,
): Conversation {
  const ranked = data.conversations
    .filter(predicate)
    .map((c) => ({
      c,
      r: createHash("sha256").update(`${questionId}:${c.sim.id}`).digest("hex"),
    }))
    .sort((a, b) => (a.r < b.r ? -1 : 1));
  const first = ranked[0];
  if (!first) throw new Error(`${questionId}: no conversation matches`);
  return first.c;
}

export function domains(data: Tau2Data): string[] {
  return [...new Set(data.conversations.map((c) => c.domain))].sort();
}

export function agentModels(data: Tau2Data): string[] {
  return [...new Set(data.conversations.map((c) => c.agentModel))].sort();
}

export function inDomain(data: Tau2Data, domain: string): Conversation[] {
  return data.conversations.filter((c) => c.domain === domain);
}
