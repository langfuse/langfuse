import type { TranscriptFixture } from "../fixture-types";

const traceId = "replaced-distinct-media-trace";
const projectId = "transcript-fixture-project";
const systemPrompt = "Inspect each screenshot and operate the UI.";
const screenshot1Url = "https://example.com/step-1.png";
const screenshot2Url = "https://example.com/step-2.png";
const screenshot3Url = "https://example.com/step-3.png";
const clickToolCallId = "call_click_1";
const clickArgs = { target: "submit" };
const clickResultPayload = { clicked: true };

const system = { role: "system", content: systemPrompt };
const screenshot = (url: string) => ({
  role: "user",
  content: [{ type: "image_url", image_url: { url } }],
});
const placeholder = { role: "user", content: "<image>" };
const clickCall = {
  role: "assistant",
  content: null,
  tool_calls: [
    {
      id: clickToolCallId,
      type: "function",
      function: {
        name: "click_button",
        arguments: JSON.stringify(clickArgs),
      },
    },
  ],
};
const clickResult = {
  role: "tool",
  tool_call_id: clickToolCallId,
  content: JSON.stringify(clickResultPayload),
};
const reply2 = { role: "assistant", content: "Button clicked; waiting." };
const reply3 = { role: "assistant", content: "Form submitted." };

const time = (second: number) =>
  `2030-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;

const provenance = (id: string, start: number, end: number) => ({
  observationId: id,
  traceId,
  startTime: new Date(time(start)),
  endTime: new Date(time(end)),
});

const screenshotPart = (url: string) => ({
  type: "file" as const,
  mediaType: "image/*",
  content: { kind: "url" as const, url },
});

export const slidingWindowReplacedDistinctMediaFixture: TranscriptFixture = {
  name: "Sliding-window media replacement preserves thread continuity for distinct screenshots",
  description:
    "Three generations send distinct screenshots across a tool call while replacing older screenshots with a text placeholder. Thread matching pairs the replaced media after stripping claimed tool results so all three generations remain in one thread.",
  observations: [
    {
      project_id: projectId,
      trace_id: traceId,
      id: "step-1",
      parent_observation_id: null,
      type: "GENERATION",
      name: "Operate UI",
      start_time: time(1),
      end_time: time(2),
      input: JSON.stringify([system, screenshot(screenshot1Url)]),
      output: JSON.stringify(clickCall),
    },
    {
      project_id: projectId,
      trace_id: traceId,
      id: "step-2",
      parent_observation_id: null,
      type: "GENERATION",
      name: "Operate UI",
      start_time: time(3),
      end_time: time(4),
      input: JSON.stringify([
        system,
        screenshot(screenshot1Url),
        clickCall,
        clickResult,
        screenshot(screenshot2Url),
      ]),
      output: JSON.stringify(reply2),
    },
    {
      project_id: projectId,
      trace_id: traceId,
      id: "step-3",
      parent_observation_id: null,
      type: "GENERATION",
      name: "Operate UI",
      start_time: time(5),
      end_time: time(6),
      input: JSON.stringify([
        system,
        placeholder,
        clickCall,
        clickResult,
        placeholder,
        reply2,
        screenshot(screenshot3Url),
      ]),
      output: JSON.stringify(reply3),
    },
  ],
  expected: {
    threads: [
      {
        conversationHistory: [],
        currentTurn: {
          nestingLevel: 0,
          observations: [
            { id: "step-1", traceId },
            { id: "step-2", traceId },
            { id: "step-3", traceId },
          ],
          messages: [
            {
              role: "system",
              source: "input",
              parts: [{ type: "text", text: systemPrompt }],
              ...provenance("step-1", 1, 2),
            },
            {
              role: "user",
              source: "input",
              parts: [screenshotPart(screenshot1Url)],
              ...provenance("step-1", 1, 2),
            },
            {
              role: "assistant",
              source: "output",
              parts: [
                {
                  type: "tool-call",
                  toolCallId: clickToolCallId,
                  toolName: "click_button",
                  input: clickArgs,
                  toolType: "function",
                },
              ],
              ...provenance("step-1", 1, 2),
            },
            {
              role: "tool",
              source: "output",
              parts: [
                {
                  type: "tool-result",
                  toolCallId: clickToolCallId,
                  output: { type: "json", value: clickResultPayload },
                },
              ],
              ...provenance("step-2", 3, 4),
            },
            {
              role: "user",
              source: "input",
              parts: [screenshotPart(screenshot2Url)],
              ...provenance("step-2", 3, 4),
            },
            {
              role: "assistant",
              source: "output",
              parts: [{ type: "text", text: reply2.content }],
              ...provenance("step-2", 3, 4),
            },
            {
              role: "user",
              source: "input",
              parts: [screenshotPart(screenshot3Url)],
              ...provenance("step-3", 5, 6),
            },
            {
              role: "assistant",
              source: "output",
              parts: [{ type: "text", text: reply3.content }],
              ...provenance("step-3", 5, 6),
            },
          ],
        },
      },
    ],
  },
};
