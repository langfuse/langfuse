import type { TopicsPipelineFixture } from "./fixture-types";
import {
  rootOnlyConversationFixture,
  rootOnlyEmptyRequestFixture,
} from "./root-only-conversation";
import {
  chatFinishReasonMessageFixture,
  langGraphPendingToolCallFixture,
  openAiFunctionToolCallFixture,
  rootGenerationStructuredOutputFixture,
} from "./chat-and-tool-shapes";

export type { TopicsPipelineFixture } from "./fixture-types";

/** Production instrumentation shapes, with invented content. */
export const topicsPipelineFixtures: TopicsPipelineFixture[] = [
  rootOnlyConversationFixture,
  rootOnlyEmptyRequestFixture,
  chatFinishReasonMessageFixture,
  rootGenerationStructuredOutputFixture,
  langGraphPendingToolCallFixture,
  openAiFunctionToolCallFixture,
];
