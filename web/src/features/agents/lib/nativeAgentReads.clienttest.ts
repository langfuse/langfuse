import { expect, it } from "vitest";
import { AGENT_NAME_KEYS } from "./discovery";
import {
  readAgentNameLabels,
  AGENT_METADATA_VALUE_LIMIT,
  confirmAgentPrefix,
  type NativeAgentReader,
} from "./nativeAgentReads";

it("keeps exact serialized labels and abstains on malformed or cut metadata", () => {
  expect(
    readAgentNameLabels(
      JSON.stringify({ [AGENT_NAME_KEYS[0]]: " Researcher " }),
    ),
  ).toEqual([{ key: AGENT_NAME_KEYS[0], name: " Researcher " }]);
  expect(readAgentNameLabels("{unfinished")).toEqual([]);
  expect(
    readAgentNameLabels({
      [AGENT_NAME_KEYS[0]]: "x".repeat(AGENT_METADATA_VALUE_LIMIT),
    }),
  ).toEqual([]);
  expect(readAgentNameLabels(null)).toEqual([]);
});

it("keeps a prefix lookup partial when duplicate versions mask missing candidate metadata", async () => {
  const prefix = "x".repeat(200),
    startTime = new Date("2026-12-05T00:00:00Z");
  const first = { id: "first", traceId: "trace", startTime },
    second = { ...first, id: "second" };
  const metadata = {
    id: first.id,
    traceId: "trace",
    metadata: { [AGENT_NAME_KEYS[0]]: prefix + " exact" },
  };
  const reader: NativeAgentReader = {
    list: async () => ({ observations: [first, second], hasMore: false }),
    metadata: async () => [metadata, metadata],
  };
  expect(
    await confirmAgentPrefix(
      reader,
      "project",
      prefix,
      { from: startTime, to: new Date(startTime.getTime() + 1) },
      new AbortController().signal,
    ),
  ).toMatchObject({ partial: true, names: [{ name: prefix + " exact" }] });
});
