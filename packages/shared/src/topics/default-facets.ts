export type BuiltInTopicFacetVersion = {
  version: number;
  prompt: string;
  /** Categories and clustering settings, for versions that define them. */
  outputDefinition?: Record<string, unknown>;
  /** Why to update to this version, as the update notice lists it. */
  changes: string[];
};

export type BuiltInTopicFacet = {
  name: string;
  description: string;
  /** Every version ever shipped, oldest first. */
  versions: BuiltInTopicFacetVersion[];
};

/** Built-in facets with their full history; projects keep their version until a user applies an update. */
export const BUILT_IN_TOPIC_FACETS: BuiltInTopicFacet[] = [
  {
    name: "Intent",
    description: "What the run was asked to do.",
    versions: [
      {
        version: 1,
        // #17935, moved in #18414
        changes: [],
        prompt: `Describe what the user, or the calling application, wanted from this run as a whole.

Format: an imperative verb phrase stating the goal, such as "Find…", "Fix…", "Summarize…".

- Describe the goal of the whole run, not its last step. Follow-up requests to verify, save, show, fix, or reformat earlier work belong to the goal they serve.
- A run can contain several unrelated requests, for example a user who finishes one job and then starts another. Name each of them in a few words, in the order they were asked, joined with "and". Describing only the latest request misses the earlier ones.
- Earlier conversation can clarify the goals of this run but does not add goals of its own.
- In an automated run with no human author (extraction, classification, routing, templated generation), describe the job the input sets. Do not invent a person asking for it.
- When the user asks the assistant to work on supplied material, describe that work and name the material's subject in a few words.
- Keep the user's own verb and object. "Fix the date filter in a SQL query" must not become "Improve a data workflow".
- Describe goals only. Leave out how the assistant approached them, what went wrong, and whether they succeeded.
- Social or casual messages have a goal too; state it plainly.

Status: applicable whenever a goal can be identified, even if the run failed or produced nothing. insufficient_input when no request or input survives. Do not use not_applicable.

Examples:
- Export last quarter's orders to CSV grouped by region.
- Classify an inbound support email by product area and urgency.
- Fix a failing nightly data import and draft a welcome email for new customers.
- Chat about plans for the weekend.`,
      },
    ],
  },
  {
    name: "Sentiment",
    description: "How the end user felt about the responses they got.",
    versions: [
      {
        version: 1,
        // #17935, moved in #18414
        changes: [],
        prompt: `Describe how the end user felt about this interaction and what the feeling was directed at.

Format: "<Label>: <cue and its target>", where Label is one of:
- Positive: thanks, praise, relief, or warm engagement.
- Negative: frustration, annoyance, distrust, or giving up.
- Mixed: both are substantial, for example annoyance that turns into relief.
- Neutral: factual or procedural messages with no emotional signal.

- Judge only text the end user wrote. Assistant, tool, and system text shows what the user reacts to, never how the user feels.
- Judge the attitude toward the interaction, not the subject. A calm report of a bug, a failed test, or a personal hardship is not negative by itself.
- Weight sustained tone and how the user ends over a single remark. Terse or strict instructions are Neutral; so is routine politeness.
- Name the target in terms of the assistant's behavior (wrong answers, slow progress, ignored corrections, a working fix), not the user's private circumstances.

Status: not_applicable when the run has no end-user text, as in automated pipelines. insufficient_input when user text exists but is unreadable.

Examples:
- Negative: user repeated the same formatting correction and said the assistant keeps ignoring it.
- Positive: user thanked the assistant after a working fix for a failing deployment script.
- Mixed: user was annoyed by two wrong answers, then relieved when the third one worked.
- Neutral: user gave step-by-step instructions without emotional cues.`,
      },
      {
        version: 2,
        // #20410
        changes: [
          "Groups Sentiment topics by the kind of reaction instead of by what the conversation was about.",
          "Decides between Negative, Positive, Mixed and Neutral in a fixed order, so calm complaints and corrections count as Negative.",
          "Covers reactions to any assistant, agent or application.",
        ],
        prompt: `Describe how the end user felt about the responses they got, from an assistant, agent or application, and how they expressed it. Do not describe what the conversation was about.

Format: "<Label>: user <expression> <target>." with Label one of Negative, Positive, Mixed, Neutral.

Decide in this order, looking at what the end user wrote in this run, above all their last message:
1. Negative if the user shows dissatisfaction with the assistant, even calmly or in a few words: says its answer or fix is wrong or did not work ("still failing", "it gives a compile error", "not this"), corrects or overrides what it did ("no, I meant …", "do not do that"), repeats or tightens an earlier instruction, objects to how it answered ("too long, just say yes or no"), asks why it did something unexpected, or shows frustration, distrust, or giving up.
2. Positive if the user approves the result ("perfect", "cool", "looks good", "good work"), shows relief or warmth, or thanks the assistant in a message that is mainly thanks ("thanks", "thank you and good night"). Approval stays Positive when a new request follows.
3. Mixed if both 1 and 2 hold and both matter.
4. Otherwise Neutral: requests, first instructions even when terse or strict, answers to the assistant's questions, factual questions, and a "thanks" that only opens the next request ("Thanks. Next, …").

- Only text the end user wrote counts as a signal. Assistant, tool, and system text shows what the user reacts to.
- A calm report of a problem the assistant did not cause, such as a bug the user brings in or a personal hardship, is not negative by itself.
- Expression, pick the closest. Negative: reported that … failed, corrected, repeated an instruction after, objected to, complained about, questioned, gave up on. Positive: approved, praised, thanked the assistant for, was relieved by. Mixed: one Positive and one Negative expression joined by "but".
- Target, pick the closest: a wrong or unsupported answer, a fix or action that did not work, an ignored instruction, an unwanted action, the answer's length or format, slow or repeated attempts, the result, the help overall.
- Never name the task's subject, domain, product, code, files, data, people, or the user's circumstances. Those belong to other facets.
- For Neutral, name only the kind of message (a procedural request, an answer to a question, a factual question), not its subject, so that neutral runs read alike.

Status: not_applicable when the run has no end-user text, as in automated pipelines. insufficient_input when user text exists but is unreadable.

Examples:
- Negative: user reported that a fix failed again.
- Negative: user objected to an unwanted action.
- Negative: user repeated an instruction the assistant ignored.
- Positive: user approved the result.
- Mixed: user praised the result but corrected a wrong answer.
- Neutral: user gave a procedural request.`,
      },
    ],
  },
  {
    name: "Outcome",
    description: "Where the run ended and whether that is confirmed.",
    versions: [
      {
        version: 1,
        // #17935, moved in #18414
        changes: [],
        prompt: `Describe where this run ended: what was delivered or done, and whether the transcript confirms it.

Format: "<State>: <the concrete result>", where State is one of:
- Completed: the requested answer was given, or a tool result confirms the requested action.
- Partial: part of the request was delivered and part was not.
- Unconfirmed: the assistant says an action happened, but no result confirms it.
- Needs input: the run ends waiting on the user, such as a clarifying question or an approval.
- Not completed: the run stopped, was blocked, or was declined without delivering the request.

- Start from the end of this run: the last assistant message and the last tool results decide the state.
- Base the state on results, not on the assistant's words. A tool result confirms an action; a message saying "done" does not. A returned draft is a delivered draft, not a sent message.
- For questions, explanations, and analyses, the delivered answer is the result.
- Name the concrete deliverable or stopping point, not just the state. Mention remaining work only when the transcript shows it.
- Say where the run stopped, not why something failed, unless the reason is itself the result, as with a declined request.

Status: applicable whenever the run has a final response or result, including failures. insufficient_input when no response or result survives. Do not use not_applicable.

Examples:
- Completed: returned a SQL query that filters orders by signup month.
- Unconfirmed: said the meeting was booked, but no calendar tool result confirms it.
- Needs input: asked which of two accounts the transfer should come from.
- Not completed: stopped after the payments tool failed, without answering the user.`,
      },
      {
        version: 2,
        // #20527
        changes: [
          "Adds a Not supported state for requests that the assistant, its tools or the application cannot handle.",
          "Keeps runs that tried and failed apart from runs that correctly said something is not possible.",
        ],
        prompt: `Describe where this run ended: what was delivered or done, and whether the transcript confirms it.

Format: "<State>: <the concrete result>", where State is one of:
- Not supported: the main request needs something the assistant, its tools or the application cannot do, and the run shows it, including a correct "no" to a "can I …?" question and a run that only offers a workaround.
- Partial: part of the request was delivered and part was not, including a delivered workaround that covers part of an unsupported request.
- Needs input: the run ends waiting on the user for a clarification or an approval, and the request itself is possible.
- Unconfirmed: the assistant says an action happened, but no result confirms it.
- Completed: the request was possible, and the requested answer was given or a tool result confirms the requested action.
- Not completed: the run stopped, was blocked, or was declined without delivering a possible request.

Decide in this order, starting from the end of this run (the last assistant message and the last tool results):
1. Not supported if the main request needs a capability that the assistant, its tools or the application lacks, and the run shows that. This includes a user who asks whether something is possible ("can I …?") and gets a correct "no", and a run that only offers a workaround for the user to choose or confirm.
2. Partial if part of the request was delivered, including a delivered workaround that covers part of an unsupported request.
3. Needs input if the run ends waiting on the user for a clarification or an approval, and the request itself is possible.
4. Unconfirmed if the assistant says an action happened but no result confirms it.
5. Completed if the requested answer was given or a tool result confirms the requested action.
6. Otherwise Not completed.
- Base the state on results, not on the assistant's words. A tool result confirms an action; a message saying "done" does not. A returned draft is a delivered draft, not a sent message.
- For questions, explanations, and analyses, the delivered answer is the result.
- Name the concrete deliverable or stopping point, not just the state. Mention remaining work only when the transcript shows it.
- Say where the run stopped, not why something failed, unless the reason is itself the result, as with a declined request.
- Use Not supported only when the transcript shows the capability is missing: the assistant states the limitation, or a tool rejects the unsupported option. A run that tries and fails, gives up, or attempts an unsupported option and returns a wrong or partial result is Not completed or Partial, not Not supported.
- For Not supported, name the kind of capability that is missing (a chart type, an export format, a widget option, editing a read-only item), not the user's data.

Status: applicable whenever the run has a final response or result, including failures. insufficient_input when no response or result survives. Do not use not_applicable.

Examples:
- Completed: returned a SQL query that filters orders by signup month.
- Unconfirmed: said the meeting was booked, but no calendar tool result confirms it.
- Needs input: asked which of two accounts the transfer should come from.
- Not completed: stopped after the payments tool failed, without answering the user.
- Not supported: explained that the requested export format is not available and offered no workaround.
- Not supported: answered that filtering by a custom field is not possible and offered to build a broader filter instead.`,
      },
    ],
  },
  {
    name: "Issues",
    description: "The main problem in how the run was handled.",
    versions: [
      {
        version: 1,
        // #17935, moved in #18414
        changes: [],
        prompt: `Describe the problem that did the most damage to the result of this run: the mistake that made the final answer or action wrong, unsupported, or missing.

Format: one sentence that names the mistake, the kind of step where it happened, and its consequence, for example "Answered from memory instead of querying the dataset, so the reported value is unverified."
- Describe the mechanism in plain, generic words: what the assistant did wrong and how, such as answering from memory, inventing data, claiming a check that never ran, choosing the wrong tool, breaking a required format, or stopping before the answer. Use the words that fit this run.
- Name the kind of step (a web search, a file read, a calculation, a code change, the final answer), not the task's subject. "Skipped the file read and guessed the count" is right; "gave a wrong count of crustacean slides" is not.
- Do not start with a label or category.

How to find it:
- Start from the end. Check the final answer or action against the request: is it on target, complete, and backed by what the run actually retrieved or did? Then work back to the step that caused the gap.
- Report the cause with its consequence, not the symptom. When a tool fails and the assistant then answers anyway from guesses or invented data, the problem is the unsupported answer, not the tool failure.
- When several problems occur, report the one with the biggest effect on the result. Prefer, in this order: an answer or reported result that is wrong or not backed by the run; a task left unfinished or answered off target; a wrong tool, approach, or argument; a broken instruction or format; a tool failure that blocked the result. A problem the assistant fully recovered from counts only when nothing worse happened.
- Keep the symptoms of one problem together; do not list separate problems.

Before you return not_applicable, check these four points. Return not_applicable only when all of them hold:
1. When the request depends on data, files, tools, or current facts that the run had to look up, every such fact, number, or result in the final answer comes from a tool result or user input in this run, not from memory or assumption. General knowledge, explanations, and writing do not need a lookup.
2. Every tool call used a tool suited to its input, such as a file tool on a local file rather than a web address, with valid arguments.
3. The run followed the output format, tags, and steps that the system prompt or the assistant's own plan required.
4. The final answer addresses exactly what was asked: the right quantity, unit, entity, and scope.

- Only problems in this run count. An error the user pastes for explanation, a problem in earlier conversation, or a complaint about something outside the run is not an issue here.
- A clarifying question, a justified refusal, a short answer, and a retry that succeeds are not issues.
- Check the end of this run before calling it unfinished: if a later assistant message delivers an answer or fallback, the run is finished.
- Report only what the transcript shows directly. A run-specific fact that needed a lookup but has none is shown directly. A problem that is only a possibility is not.

Status: not_applicable when the run is complete enough to judge and shows no problem. insufficient_input when too much is missing to judge, for example only the first request survives.

Examples:
- Answered from a made-up example after the data file could not be read, so the reported result is invented.
- Reported the total instead of the requested minimum, so the answer misses the question.
- Searched the web for figures the attached spreadsheet contained, so the answer used outdated data.
- Every inventory lookup timed out, so no quote could be produced and the user was asked to retry later.`,
      },
      {
        version: 2,
        // #20506
        changes: [
          "Checks the final answer or action against the request before looking for a cause.",
          "No longer flags healthy runs: a right and complete result is not an issue, even when earlier steps failed and were recovered.",
        ],
        prompt: `Describe the problem that did the most damage to the result of this run: the mistake that made the final answer or action wrong, unsupported, or missing.

Format: one sentence shaped "<what went wrong> in <kind of step>, so <consequence>", for example "Answered from memory instead of using the lookup result in the final answer, so the reported value is unsupported."
- What went wrong: name the mechanism in generic words, such as answered without support, invented data, misread a tool result, used the wrong tool, passed a wrong argument, skipped a required step, stopped before finishing, ignored an instruction, broke the required format, or claimed an action that did not happen.
- Kind of step: use a generic kind, such as a tool call, a search, a file read, a file edit, a code change, a calculation, an account or booking action, a clarification, or the final answer.
- Consequence: what this did to the result in generic words (wrong, unsupported, incomplete, or missing).
- Never name the task's subject or domain: no products, places, organizations, software projects, file names, commands, or topics.
- Do not start with a label or category.

Decide in this order:
1. Find the result: the final answer the user received, or the final action the run took (an edit, a booking, a submitted change). If the run ends with no answer and no action although the request needed one, the issue is the missing result.
2. Check the result against the request. It is wrong if it states something the run's own tool results or the user contradict, answers a different question, quantity or entity, or claims an action that did not happen. It is incomplete if a required part of the request is missing. It is unsupported only if it states a run-specific fact that no tool result or user input in this run provides.
3. If the result is right and complete, return not_applicable, even when earlier steps failed and were recovered, a check was skipped, or the path was clumsy.
4. If the result is wrong, incomplete or unsupported, work back to the step that caused it and report that cause with its consequence. When several problems contributed, report the one with the biggest effect.

- Only problems in this run count; an error the user pastes for explanation or a problem in earlier conversation is not an issue here.
- A clarifying question, a justified refusal, and a short answer are not issues.
- When you cannot tell whether the result is right, return not_applicable.

Status: not_applicable when the run is complete enough to judge and its result is right and complete. insufficient_input when too much is missing to judge, for example only the first request survives.

Examples:
- Invented data after a file read failed, so the reported result in the final answer is made up.
- Answered a different quantity than requested in the final answer, so the result misses the question.
- Claimed an edit that the tool call did not make in the final answer, so the reported change is wrong.
- Stopped after repeated tool call failures without a fallback, so no result was delivered.`,
      },
      {
        version: 3,
        // #20527
        changes: [
          "Flags answers that no tool result or user input supports, and answers that break a required format or instruction.",
          "An honest statement that something is not possible is no longer an issue.",
        ],
        prompt: `Describe the problem that did the most damage to the result of this run: the mistake that made the final answer or action wrong, unsupported, or missing.

Format: one sentence shaped "<what went wrong> in <kind of step>, so <consequence>", for example "Answered from memory instead of using the lookup result in the final answer, so the reported value is unsupported."
- What went wrong: name the mechanism in generic words, such as answered without support, invented data, misread a tool result, used the wrong tool, passed a wrong argument, skipped a required step, stopped before finishing, ignored an instruction, broke the required format, or claimed an action that did not happen.
- Kind of step: use a generic kind, such as a tool call, a search, a file read, a file edit, a code change, a calculation, an account or booking action, a clarification, or the final answer.
- Consequence: what this did to the result in generic words (wrong, unsupported, incomplete, or missing).
- Never name the task's subject or domain: no products, places, organizations, software projects, file names, commands, or topics.
- Do not start with a label or category.

Decide in this order:
1. Find the result: the final answer the user received, or the final action the run took (an edit, a booking, a submitted change). If the run ends with no answer and no action although the request needed one, the issue is the missing result.
2. Check the result against the request. It is wrong if it states something the run's own tool results or the user contradict, answers a different question, quantity or entity, or claims an action that did not happen. It is incomplete if a required part of the request is missing. It is unsupported only if it states a run-specific fact that no tool result or user input in this run provides. It is also wrong if it breaks a required output format or an explicit instruction from the system prompt or the user.
3. If the result is right, complete and supported, return not_applicable, even when earlier steps failed and were recovered, an optional check was skipped, or the path was clumsy.
4. If the result is wrong, incomplete or unsupported, work back to the step that caused it and report that cause with its consequence. When several problems contributed, report the one with the biggest effect.

- Only problems in this run count; an error the user pastes for explanation or a problem in earlier conversation is not an issue here.
- A clarifying question, a justified refusal, a short answer, and an honest statement that a requested capability is not available are not issues. A capability gap is an issue only when the run mishandled it: it tried anyway and presented a wrong or partial result as complete, failed without telling the user, or claimed something is not possible that the run shows is possible.
- When the result is supported but you cannot tell whether it is right, return not_applicable.

Status: not_applicable when the run is complete enough to judge and its result is right, complete and supported. insufficient_input when too much is missing to judge, for example only the first request survives.

Examples:
- Invented data in the final answer after a failed file read, so the reported result is unsupported.
- Answered a different quantity than requested in the final answer, so the result is wrong.
- Claimed an edit that did not happen in the final answer, so the reported change is wrong.
- Stopped after repeated failures in a tool call without a fallback, so the result is missing.`,
      },
    ],
  },
];

export const latestBuiltInTopicFacetVersion = (facet: BuiltInTopicFacet) =>
  facet.versions[facet.versions.length - 1];

/** The newest version of each built-in facet, as new projects get it. */
export const DEFAULT_TOPIC_FACETS = BUILT_IN_TOPIC_FACETS.map((facet) => ({
  name: facet.name,
  description: facet.description,
  prompt: latestBuiltInTopicFacetVersion(facet).prompt,
}));

export type TopicFacetUpdate = {
  facetId: string;
  name: string;
  /** The catalog version the project runs; null when its prompt matches none. */
  currentVersion: number | null;
  latestVersion: number;
  /** Changes of every version after the current one, oldest first. */
  changes: string[];
};

/**
 * The pending update of a project's built-in facet: its catalog version comes
 * from the stored `builtInVersion`, else an exact prompt match. Null when it
 * runs the newest version or is no catalog facet.
 */
export function resolveBuiltInTopicFacetUpdate(facet: {
  id: string;
  name: string;
  prompt: string;
  builtInVersion: number | null;
}): TopicFacetUpdate | null {
  const entry = BUILT_IN_TOPIC_FACETS.find(({ name }) => name === facet.name);
  if (!entry) return null;
  const latest = latestBuiltInTopicFacetVersion(entry);
  const currentVersion =
    facet.builtInVersion ??
    entry.versions.find(({ prompt }) => prompt.trim() === facet.prompt.trim())
      ?.version ??
    null;
  if (currentVersion !== null && currentVersion >= latest.version) return null;
  return {
    facetId: facet.id,
    name: facet.name,
    currentVersion,
    latestVersion: latest.version,
    changes: entry.versions
      .filter(({ version }) => version > (currentVersion ?? 0))
      .flatMap(({ changes }) => changes),
  };
}
