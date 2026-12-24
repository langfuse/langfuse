import {
  addSessionIdPrompt,
  addUserIdPrompt,
} from "@/src/features/open-in-agent/constants/promptTemplates";
import type { FeatureEntry, FeatureName } from "../types";

const DOCS = "https://langfuse.com/docs/observability/features";

export const FEATURE_ENTRIES = {
  sessions: {
    requires: "tracing",
    missing: "session-id",
    noTraces: {
      title: "See the full conversation",
      line: "Set up tracing with your coding agent to group traces from the same chat automatically.",
    },
    title: "Read every chat as one conversation",
    line: "A bad answer often starts turns earlier. Sessions put every trace of a chat in order, so you can replay it, score it and share it.",
    firstTraceLine: "Sessions group traces, so tracing comes first.",
    addStepTitle: "Add a session id to your traces",
    addStepLine:
      "Your coding agent finds where a chat starts and passes its id to every trace in it.",
    appearStepTitle:
      "Sessions appear here as soon as traces arrive with a session id",
    appearStepLine:
      "Each session puts every trace of a chat in order, so you can replay it, score it, and share it.",
    waitingText: "Waiting for traces with a session id",
    errorTitle: "Couldn't load sessions",
    prompt: addSessionIdPrompt,
    guideText: "Read the guide",
    guideHref: `${DOCS}/sessions#set-up-sessions`,
    docsHref: `${DOCS}/sessions`,
  },
  users: {
    requires: "tracing",
    missing: "user-id",
    noTraces: {
      title: "See usage and cost per user",
      line: "Set up tracing with your coding agent to attribute traces, tokens and cost to each user automatically.",
    },
    title: "Find the users who cost the most",
    line: "A user id on each trace adds up tokens, cost and scores per person, so you can spot heavy users and check what one was told.",
    firstTraceLine: "User ids are attached to traces, so tracing comes first.",
    addStepTitle: "Add a user id to your traces",
    addStepLine:
      "Your coding agent passes the signed-in user's id to every trace.",
    appearStepTitle:
      "Users appear here as soon as traces arrive with a user id",
    appearStepLine:
      "Each user rolls up tokens, cost, and scores across all of their traces.",
    waitingText: "Waiting for traces with a user id",
    errorTitle: "Couldn't load users",
    prompt: addUserIdPrompt,
    guideText: "Read the guide",
    guideHref: `${DOCS}/users#set-up-user-tracking`,
    docsHref: `${DOCS}/users`,
  },
} as const satisfies Record<FeatureName, FeatureEntry>;
