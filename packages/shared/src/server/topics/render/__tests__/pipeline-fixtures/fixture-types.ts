import type { createObservation } from "../../../../test-utils/tracing-factory";
import type { TopicResponse } from "../../renderer";

/**
 * One trace shape as Topics sees it end to end: observations → transcript and
 * root I/O → dispatch envelope → Topics projection and text. Shapes mirror
 * instrumentation seen in production; all content is invented.
 *
 * Expectations state what the summary model must see, not the transcript's
 * exact structure (the transcript fixtures pin that).
 */
export type TopicsPipelineFixture = {
  /** Test name. Describes the instrumentation shape. */
  name: string;
  /** Which production shape this mirrors and why it is interesting. */
  description: string;
  /** Every observation of the trace, including ones Topics ignores. */
  observations: Parameters<typeof createObservation>[0][];
  topics: {
    /** Whether the trace reaches the summary model at all. */
    hasContent: boolean;
    /** Whether a transcript assembles (false: only the root's I/O carries the run). */
    transcript: boolean;
    /** The `response` the text reports (also the Topics span attribute). */
    response?: TopicResponse;
    /** Strings the model's text must contain: the request and the answer. */
    contains?: string[];
    /** Strings the model's text must not contain. */
    excludes?: string[];
    /** Substrings of the run facts and end-of-run block. */
    header?: string[];
  };
  /**
   * An undecided rendering question this shape raises. The expectations above
   * pin current behaviour; change them together with the decision.
   */
  openQuestion?: string;
};
