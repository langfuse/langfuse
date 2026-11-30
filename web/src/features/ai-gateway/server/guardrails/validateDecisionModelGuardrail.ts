import { formatDecisionModelPredicateInstructions } from "@/src/fns/formatDecisionModelPredicateInstructions";
import { postExternalGuardrailTest } from "@/src/features/ai-gateway/server/guardrails/postExternalGuardrailTest";
import type { GatewayDecisionModelGuardrailConfig } from "@/src/features/ai-gateway/types/gatewayGuardrail";

export type DecisionModelGuardrailTestQuestionResult = {
  id: string;
  question: string;
  probability: number;
  threshold: number;
  matched: boolean;
};

/**
 * Checks the selected gateway connection, model, and yes/no questions against
 * `/v1/decisions` with either a caller-supplied sample or a harmless probe, and
 * returns the per-question probabilities and threshold outcomes.
 */
export async function validateDecisionModelGuardrail(
  params: GatewayDecisionModelGuardrailConfig & {
    baseUrl: string;
    baseURL: string | null;
    apiKey: string;
    extraHeaders: Record<string, string>;
    sampleInput?: string;
  },
): Promise<DecisionModelGuardrailTestQuestionResult[]> {
  const expectedNames = params.questions.map((question) => question.id);
  const json = await postExternalGuardrailTest({
    url: `${params.baseUrl.replace(/\/+$/, "")}/decisions`,
    apiKey: params.apiKey,
    baseURL: params.baseURL,
    extraHeaders: params.extraHeaders,
    body: {
      model: params.model,
      input: params.sampleInput ?? "Hello",
      questions: params.questions.map((question) => ({
        type: "predicate",
        name: question.id,
        instructions: formatDecisionModelPredicateInstructions(
          question.question,
          question.criteria,
        ),
      })),
    },
    providerName: "Decision model",
    unreachableMessage:
      "Could not reach the decision model endpoint on the selected connection.",
    isExpectedResponse: (response) =>
      extractPredicateProbabilities(response, expectedNames) !== null,
  });

  const probabilities = extractPredicateProbabilities(json, expectedNames)!;
  return params.questions.map((question) => {
    const probability = probabilities.get(question.id)!;
    return {
      id: question.id,
      question: question.question,
      probability,
      threshold: question.threshold,
      matched: probability >= question.threshold,
    };
  });
}

function extractPredicateProbabilities(
  json: unknown,
  expectedNames: readonly string[],
): Map<string, number> | null {
  if (!json || typeof json !== "object" || !("answers" in json)) return null;
  const answers = (json as { answers?: unknown }).answers;
  if (!Array.isArray(answers)) return null;

  const probabilities = new Map<string, number>();
  for (const name of expectedNames) {
    const matching = answers.filter(
      (entry): entry is Record<string, unknown> =>
        Boolean(entry) &&
        typeof entry === "object" &&
        (entry as { name?: unknown }).name === name,
    );
    if (matching.length !== 1) return null;
    const answer = matching[0];
    if (
      answer.type !== "predicate" ||
      typeof answer.probability !== "number" ||
      !Number.isFinite(answer.probability) ||
      answer.probability < 0 ||
      answer.probability > 1
    ) {
      return null;
    }
    probabilities.set(name, answer.probability);
  }
  return probabilities;
}
