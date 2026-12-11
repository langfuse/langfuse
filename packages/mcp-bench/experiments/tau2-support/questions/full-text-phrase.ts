import { z } from "zod";
import { exact } from "../../../src/experiment/grading.ts";
import type { Conversation, Tau2Data } from "../seed/types.ts";
import { ALL_TIERS, pick, q } from "./util.ts";

const ID = "full-text-phrase";
const SAFE = /^[A-Za-z0-9 ,.]+$/;

function candidatePhrase(c: Conversation): string | undefined {
  for (const m of c.sim.messages) {
    if (m.role !== "user" || !m.content) continue;
    const words = m.content.split(/\s+/).filter(Boolean);
    if (words.length < 10) continue;
    const phrase = words.slice(2, 8).join(" ");
    if (SAFE.test(phrase)) return phrase;
  }
  return undefined;
}

function occurrences(data: Tau2Data, phrase: string): number {
  return data.conversations.filter((c) =>
    c.sim.messages.some((m) => m.content?.includes(phrase)),
  ).length;
}

/** A customer phrase that occurs in exactly one conversation of the cohort. */
function target(data: Tau2Data): {
  conversation: Conversation;
  phrase: string;
} {
  const seen = new Set<string>();
  for (;;) {
    const c = pick(
      data,
      ID,
      (x) => !seen.has(x.sim.id) && candidatePhrase(x) !== undefined,
    );
    seen.add(c.sim.id);
    const phrase = candidatePhrase(c)!;
    if (occurrences(data, phrase) === 1) return { conversation: c, phrase };
  }
}

export default q({
  id: ID,
  category: "full-text",
  tiers: ALL_TIERS,
  prompt: (data) =>
    `Exactly one support conversation contains a customer message with the exact phrase ` +
    `"${target(data).phrase}". What is the tau2 simulation id of that conversation, and its domain?`,
  answerFormat: `{"simulationId": "…", "domain": "airline"}`,
  answerSchema: z.object({ simulationId: z.string(), domain: z.string() }),
  answer: (data) => {
    const { conversation } = target(data);
    return { simulationId: conversation.sim.id, domain: conversation.domain };
  },
  grade: exact,
});
