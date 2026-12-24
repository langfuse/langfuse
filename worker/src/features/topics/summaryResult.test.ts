import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { TopicRun, TopicSummary } from "@langfuse/shared/topics";
import { topicAssignmentRows } from "./assignments";
import {
  buildTopicSummaryRequest,
  topicSummaryOutputError,
} from "@langfuse/shared/topics/server";

describe("categorical label summarization and embedding helpers", () => {
  it("adds a scalar label enum only for facets with categorical outputDefinition", () => {
    const request = buildTopicSummaryRequest(
      [
        {
          key: "intent_1",
          builtIn: true,
          facet: {
            facetId: "intent",
            name: "Intent",
            description: "Goal",
            prompt: "Summarize intent.",
            version: 1,
            outputDefinition: null,
          },
        },
        {
          key: "sentiment_2",
          builtIn: true,
          facet: {
            facetId: "sentiment",
            name: "Sentiment",
            description: "Tone",
            prompt: "Summarize sentiment.",
            version: 2,
            outputDefinition: {
              labels: {
                description: "Overall emotional tone.",
                options: [
                  { value: "Positive" },
                  {
                    value: "Negative",
                    description: "Unhappy with the answer.",
                  },
                  { value: "Neutral" },
                ],
                shouldAllowMultipleMatches: false,
              },
            },
          },
        },
      ],
      "User: I got charged twice!",
      {
        maxOutputTokens: 256,
      } as Parameters<typeof buildTopicSummaryRequest>[2],
    );

    const parsed = request.schema.safeParse({
      intent_1: {
        notes: "User asked about double charge.",
        status: "applicable",
        summary: "User reported double billing.",
      },
      sentiment_2: {
        notes: "Exclamation mark and frustration.",
        status: "applicable",
        summary: "User is frustrated about duplicate billing.",
        label: "Negative",
      },
    });
    expect(parsed.success).toBe(true);

    // Gemini's responseSchema rejects the whole request over an empty enum value.
    expect(JSON.stringify(z.toJSONSchema(request.schema))).not.toContain('""');
    const withoutLabel = request.schema.safeParse({
      intent_1: { notes: "", status: "not_applicable", summary: "" },
      sentiment_2: {
        notes: "No end-user text.",
        status: "not_applicable",
        summary: "",
        label: null,
      },
    });
    expect(withoutLabel.success).toBe(true);

    const invalidLabel = request.schema.safeParse({
      intent_1: {
        notes: "User asked about double charge.",
        status: "applicable",
        summary: "User reported double billing.",
      },
      sentiment_2: {
        notes: "Frustrated.",
        status: "applicable",
        summary: "User is frustrated.",
        label: "Furious",
      },
    });
    expect(invalidLabel.success).toBe(false);

    const allPromptText = request.system.map((part) => part.text).join("\n");
    expect(allPromptText).toContain(
      "- Positive\n- Negative: Unhappy with the answer.\n- Neutral",
    );
    expect(allPromptText).toContain(
      "A facet with <labels> also needs one label",
    );

    // Without a labeled facet the prompt carries no label rule.
    const plain = buildTopicSummaryRequest(
      [
        {
          key: "intent_1",
          builtIn: true,
          facet: {
            facetId: "intent",
            projectId: "project",
            prompt: "Summarize intent.",
            version: 1,
            outputDefinition: null,
            createdAt: "2026-01-01T00:00:00.000Z",
          },
        },
      ],
      "User: I got charged twice!",
      { maxOutputTokens: 256 } as Parameters<
        typeof buildTopicSummaryRequest
      >[2],
    );
    expect(plain.system.map((part) => part.text).join("\n")).not.toMatch(
      /<labels>|label field|one label/,
    );
  });

  it("validates label presence and membership in topicSummaryOutputError", () => {
    expect(
      topicSummaryOutputError(
        { status: "applicable", summary: "Frustrated with charge." },
        ["Positive", "Negative"],
      ),
    ).toContain("category label");

    expect(
      topicSummaryOutputError(
        {
          status: "applicable",
          summary: "Frustrated with charge.",
          label: "Unknown",
        },
        ["Positive", "Negative"],
      ),
    ).toContain("category label");

    expect(
      topicSummaryOutputError(
        {
          status: "applicable",
          summary: "Frustrated with charge.",
          label: "Negative",
        },
        ["Positive", "Negative"],
      ),
    ).toBeUndefined();
  });
});
