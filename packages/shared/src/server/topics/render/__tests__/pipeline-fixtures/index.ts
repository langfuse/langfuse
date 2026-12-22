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

import {
  pendingToolCallWithRootAnswerFixture,
  rootOnlyWithToolErrorFixture,
  rootRepeatsTranscriptFixture,
} from "./open-questions";

export type { TopicsPipelineFixture } from "./fixture-types";

/** Production instrumentation shapes, with invented content. */
export const topicsPipelineFixtures: TopicsPipelineFixture[] = [
  rootOnlyConversationFixture,
  rootOnlyEmptyRequestFixture,
  chatFinishReasonMessageFixture,
  rootGenerationStructuredOutputFixture,
  langGraphPendingToolCallFixture,
  openAiFunctionToolCallFixture,
  rootOnlyWithToolErrorFixture,
  // Shapes with an undecided rendering question (see each fixture's `openQuestion`).
  rootRepeatsTranscriptFixture,
  pendingToolCallWithRootAnswerFixture,
];
