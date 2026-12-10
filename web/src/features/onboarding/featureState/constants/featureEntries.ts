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
    title: "Read every chat as one conversation",
    line: "A bad answer often starts turns earlier. Sessions put every trace of a chat in order, so you can replay it, score it and share it.",
    firstTraceLine: "Sessions group traces, so tracing comes first.",
    addStepTitle: "Add a session id to your traces",
    addStepLine:
      "Your coding agent finds where a chat starts and passes its id to every trace in it.",
    appearStepTitle: "Sessions appear here as traces arrive with an id",
    errorTitle: "Couldn't load sessions",
    prompt: addSessionIdPrompt,
    guideText: "Read the guide",
    guideHref: `${DOCS}/sessions#set-up-sessions`,
    demoText: "See a demo session",
    demoHref:
      "https://langfuse.com/cloud/demo/sessions/lf.docs.conversation.TL4KDlo",
    docsHref: `${DOCS}/sessions`,
  },
  users: {
    requires: "tracing",
    missing: "user-id",
    title: "Find the users who cost the most",
    line: "A user id on each trace adds up tokens, cost and scores per person, so you can spot heavy users and check what one was told.",
    firstTraceLine: "Users are counted from traces, so tracing comes first.",
    addStepTitle: "Add a user id to your traces",
    addStepLine:
      "Your coding agent passes the signed-in user's id to every trace.",
    appearStepTitle: "Users appear here as traces arrive with an id",
    errorTitle: "Couldn't load users",
    prompt: addUserIdPrompt,
    guideText: "Read the guide",
    guideHref: `${DOCS}/users#set-up-user-tracking`,
    demoText: "See a demo user",
    demoHref: "https://langfuse.com/docs/demo",
    docsHref: `${DOCS}/users`,
  },
} as const satisfies Record<FeatureName, FeatureEntry>;
