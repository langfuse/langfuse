import type { ValueProposition } from "@/src/components/ui/SplashScreen";
import type { PromptTemplate } from "@/src/features/open-in-agent/types";

/** A feature page with an empty state of its own. */
export type FeatureName = "sessions" | "users";

/** What a feature's data must carry before its page has anything to show. */
type FeatureMissing = "session-id" | "user-id";

/** A check as the page holds it: its last answer (none until the first), and whether its last ask failed. */
export type CheckResult = { answer: boolean | undefined; isError: boolean };

/** The tracing check, whose answer can be the sign-in session's until the check gives its own. */
export type TracingCheckResult = CheckResult & { isFromSession: boolean };

/** What the page knows about a feature: never "not set up" while a check is unanswered or failed. */
export type FeatureFacts =
  | { status: "loading" }
  | { status: "error" }
  | {
      status: "known";
      hasTraces: boolean;
      isSetUp: boolean;
      /** "No traces" is the sign-in session's answer; the tracing check hasn't confirmed it yet. */
      isFromSession: boolean;
    };

/** What a feature page shows. */
export type FeatureState =
  | { name: "loading" }
  | { name: "error" }
  /** The feature needs another one set up first: no traces yet. */
  | {
      name: "requiresFeature";
      requires: "tracing";
      /** Painted from the sign-in session, before the tracing check confirms it: shown, not yet a view. */
      isFromSession: boolean;
    }
  /** Traces arrive, but none carry what the feature reads. */
  | { name: "missingData"; missing: FeatureMissing }
  | { name: "ready" };

/** The states the empty state renders; while loading and when ready, the page shows its table. */
export type EmptyFeatureState = Exclude<
  FeatureState,
  { name: "loading" | "ready" }
>;

/** One feature's empty state: what it needs, its words, its prompt and its docs. */
export type FeatureEntry = {
  requires: "tracing";
  missing: FeatureMissing;
  /** Shown when the project has no traces yet: sends the user to tracing setup. */
  noTraces: {
    title: string;
    line: string;
    valuePropositions: ValueProposition[];
  };
  title: string;
  line: string;
  /** Under step 1, "Send your first trace", e.g. "Sessions group traces, so tracing comes first." */
  firstTraceLine: string;
  /** Step 1 when traces exist without the id, e.g. "Add a session id to your traces". */
  addStepTitle: string;
  /** Under the add-id step: what the coding agent does with the prompt. */
  addStepLine: string;
  /** Step 2, e.g. "Sessions appear here as soon as traces arrive with a session id". */
  appearStepTitle: string;
  /** Under step 2: what the feature shows once matching traces arrive. */
  appearStepLine: string;
  errorTitle: string;
  prompt: PromptTemplate<Record<string, never>>;
  /** The by-hand link under the prompt: the docs' setup section. */
  guideText: string;
  guideHref: string;
  /** The feature's docs page, for "Learn more" at the end of the line. */
  docsHref: string;
};
