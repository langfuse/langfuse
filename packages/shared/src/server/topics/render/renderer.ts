/* eslint-disable @repo/no-length-as-boolean */
/* eslint-disable @typescript-eslint/no-use-before-define */
import type { Observation } from "../../../domain/observations";
import type {
  NormalizedMessage,
  NormalizedMessagePart,
} from "../../../utils/normalized-io";
import { normalizeIO } from "../../normalized-io/parser";
import { isExecutionIssue } from "../../transcript/context";
import type { Transcript } from "../../transcript/types";
import {
  transcriptRenderConfigSchema,
  type TranscriptRenderConfig,
} from "./renderer-config";

const transcriptBlockTypes = [
  "user",
  "assistant",
  "system",
  "reasoning",
  "tool_calls",
  "tool_results",
  "tool_definitions",
  "errors",
  "run_io",
  "observations",
] as const;

export type TranscriptBlockType = (typeof transcriptBlockTypes)[number];
// Shorter blocks (names, "ok") repeat by nature and are not counted.
const MIN_REPEAT_CHARS = 40;
// Containment is checked only between long blocks, against the first 200 of them.
const MIN_CONTAINED_CHARS = 200;
const MAX_CONTAINED_BLOCKS = 200;
type BlockCharacters = { raw: number; clipped: number };
type Line = { text: string; removable: boolean; history?: boolean };
type PartEvent = {
  kind: "part";
  thread: number;
  message: NormalizedMessage;
  part: NormalizedMessagePart;
  observationIndex: number;
  sequence: number;
  history: boolean;
  callNumber?: number;
  toolName?: string;
  finalOutput?: boolean;
};
type ErrorEvent = {
  kind: "error";
  observation: Observation;
  observationIndex: number;
  thread: number | null;
};
type ObservationEvent = {
  kind: "observation";
  observation: Observation;
  observationIndex: number;
  thread: number | null;
};
type CurrentEvent = PartEvent | ErrorEvent | ObservationEvent;
type RenderedEvent = { event: CurrentEvent; text: string };

const redactInlineMedia = (text: string): string =>
  text.replace(/data:[^:;,\s]+;base64,[A-Za-z0-9+/=_-]+/g, "[media omitted]");

/**
 * Scrubs a JSON payload for model input: media data, nested reasoning and opaque
 * provider blobs are replaced or dropped (the Topics JSON projection's rules).
 */
export function redactModelPayload(value: unknown, field?: string): unknown {
  if (typeof value === "string") return redactInlineMedia(value);
  if (Array.isArray(value))
    return value.map((item) => redactModelPayload(item, field));
  if (value === null || typeof value !== "object") return value;
  const record = value as Record<string, unknown>;
  if (
    ["reasoning", "thinking", "redacted_thinking"].includes(
      String(record.type),
    ) ||
    record.thought === true
  )
    return "[reasoning omitted]";
  const isMedia =
    record.type === "base64" ||
    typeof record.mimeType === "string" ||
    typeof record.mime_type === "string" ||
    field === "audio" ||
    field === "input_audio";
  return Object.fromEntries(
    Object.entries(record)
      .filter(([key]) => !OPAQUE_PAYLOAD_KEYS.has(key))
      .map(([key, nested]) => [
        key,
        key === "data" && isMedia
          ? "[media omitted]"
          : redactModelPayload(nested, key),
      ]),
  );
}

const OPAQUE_PAYLOAD_KEYS = new Set([
  "reasoning",
  "reasoning_content",
  "thinking",
  "signature",
  "thoughtSignature",
  "encrypted_content",
  "providerMetadata",
  "toolDefinitions",
  "tool_definitions",
]);

/** What a run responded with, as the `response:` line states it; also reported on the Topics summary span. */
export type TopicResponse =
  | "assistant_text"
  | "assistant_audio"
  | "structured_output"
  | "application_output"
  | "reasoning_only"
  | "no_text"
  // No line: the transcript cannot tell what the run returned. An unanswered call is often the app's output
  // (a reply or decision tool, structured output) or a tool whose run is not traced, rarely a wait.
  | "pending_tool_call"
  | "tool_result"
  | "no_assistant_message"
  | "unreadable";
const TOPIC_RESPONSE_TEXT: Partial<Record<TopicResponse, string>> = {
  assistant_text: "assistant text",
  assistant_audio: "assistant audio",
  structured_output: "structured output",
  application_output: "application output",
  reasoning_only: "none, answer only in reasoning",
  no_text: "none, final message has no text",
};

/**
 * Render an assembled trace for Topics without assembling it a second time.
 * Observations provide root I/O and operation context omitted by assembly.
 */
export function renderTranscript(
  transcript: Transcript | null,
  observations: Observation[],
  configInput: TranscriptRenderConfig,
  countTokens?: (text: string) => number,
): {
  text: string;
  response: TopicResponse;
  tokens: number | null;
  stats: {
    blocksCut: number;
    messagesOmitted: number;
    blockCharacters: Record<TranscriptBlockType, BlockCharacters>;
    historyCharacters: number;
    currentTurnCharacters: number;
    /** Rendered characters that repeat earlier content, by sorted block pair (e.g. `run_io+user`). */
    duplicateCharacters: Record<string, number>;
  };
} {
  const config = transcriptRenderConfigSchema.parse(configInput);
  let blocksCut = 0;
  const blockCharacters = Object.fromEntries(
    transcriptBlockTypes.map((block) => [block, { raw: 0, clipped: 0 }]),
  ) as Record<TranscriptBlockType, BlockCharacters>;

  // Repeats: exact after whitespace normalization, or a long block inside another long block (bounded).
  const firstBlock = new Map<string, TranscriptBlockType>();
  const longBlocks: { content: string; block: TranscriptBlockType }[] = [];
  const duplicateCharacters: Record<string, number> = {};
  const trackRepeat = (
    content: string,
    characters: number,
    block: TranscriptBlockType,
  ) => {
    if (content.length < MIN_REPEAT_CHARS) return;
    let match: { block: TranscriptBlockType; characters: number } | undefined;
    const exact = firstBlock.get(content);
    if (exact) match = { block: exact, characters };
    else {
      firstBlock.set(content, block);
      if (content.length >= MIN_CONTAINED_CHARS) {
        const earlier = longBlocks.find(
          (long) =>
            long.content.includes(content) || content.includes(long.content),
        );
        if (earlier)
          match = {
            block: earlier.block,
            characters: Math.min(characters, earlier.content.length),
          };
        if (longBlocks.length < MAX_CONTAINED_BLOCKS)
          longBlocks.push({ content, block });
      }
    }
    if (!match) return;
    const pair = [match.block, block].sort().join("+");
    duplicateCharacters[pair] =
      (duplicateCharacters[pair] ?? 0) + match.characters;
  };

  const clip = (raw: string, maxChars: number, block: TranscriptBlockType) => {
    let text = redactInlineMedia(raw);
    if (config.collapseWhitespace) text = text.replace(/\s+/g, " ").trim();
    const content = text.replace(/\s+/g, " ").trim();
    blockCharacters[block].raw += text.length;
    if (text.length > maxChars) {
      blocksCut++;
      const head = Math.round(maxChars * config.headRatio);
      const tail = maxChars - head;
      const omitted = (text.length - maxChars).toLocaleString("en-US");
      text =
        `${text.slice(0, head)} … [${omitted} chars omitted] … ${tail ? text.slice(-tail) : ""}`.trim();
    }
    blockCharacters[block].clipped += text.length;
    trackRepeat(content, text.length, block);
    return text;
  };
  const json = (value: unknown) =>
    typeof value === "string"
      ? value
      : (JSON.stringify(redactModelPayload(value)) ?? "");
  const labeled = (
    label: string,
    content: string,
    maxChars: number,
    block: TranscriptBlockType,
  ) =>
    maxChars === 0
      ? `[${label}]`
      : `[${label}] ${clip(content, maxChars, block)}`.trimEnd();
  // Audio replies keep their spoken words in the provider transcript.
  const fileContent = (
    part: Extract<NormalizedMessagePart, { type: "file" }>,
  ) => {
    const spoken = part.providerMetadata?.transcript;
    return `[${part.mediaType ?? "file"} omitted]${typeof spoken === "string" ? ` transcript: ${spoken}` : ""}`;
  };
  const partContent = (part: NormalizedMessagePart): string => {
    switch (part.type) {
      case "text":
        return part.text;
      case "reasoning":
        return part.content.kind === "text" ? part.content.text : "";
      case "tool-call":
        return `${part.toolName} ${json(part.input)}`;
      case "tool-result":
        return part.output.type === "content"
          ? toolResultContent(part.output.value)
          : json(part.output.value);
      case "file":
        return fileContent(part);
      case "data":
        return json(part.value);
      case "custom":
        return json({ [part.kind]: part.value });
    }
  };
  const toolResultContent = (parts: NormalizedMessagePart[]): string =>
    parts
      .map((part) => {
        if (part.type === "reasoning" && !config.reasoning.include) return "";
        if (part.type === "file" && part.reasoning) return "";
        return partContent(part);
      })
      .filter(Boolean)
      .join("\n");
  const rootContent = (
    observation: Observation,
    source: "input" | "output",
  ) => {
    const value = observation[source];
    const messages = normalizeIO({
      kind: "io",
      io: {
        input: source === "input" ? value : undefined,
        output: source === "output" ? value : undefined,
        metadata: observation.metadata,
      },
    }).messages.filter((message) => message.source === source);
    const parts = messages
      .flatMap((message) => message.parts.map(partContent))
      .filter(Boolean);
    if (parts.length) return parts.join("\n");
    // Messages without content (e.g. an empty user text) render nothing rather than their raw JSON.
    return messages.length ? null : json(value);
  };

  /** The root's messages of one side, each as its rendered parts; empty when normalizeIO finds none. */
  const rootMessageContents = (
    observation: Observation,
    source: "input" | "output",
  ) =>
    normalizeIO({
      kind: "io",
      io: {
        input: source === "input" ? observation.input : undefined,
        output: source === "output" ? observation.output : undefined,
        metadata: observation.metadata,
      },
    })
      .messages.filter((message) => message.source === source)
      .map((message) =>
        message.parts.map(partContent).filter(Boolean).join("\n"),
      )
      .filter(Boolean);

  const observationIndices = new Map(
    observations.map((observation, index) => [observation.id, index]),
  );
  const observationById = new Map(
    observations.map((observation) => [observation.id, observation]),
  );
  const threads = transcript?.threads ?? [];
  const historyEvents: PartEvent[] = [];
  const currentEvents: PartEvent[] = [];
  let sequence = 0;
  threads.forEach((thread, threadIndex) => {
    for (const message of config.history === "include"
      ? thread.conversationHistory
      : []) {
      for (const part of message.parts)
        historyEvents.push({
          kind: "part",
          thread: threadIndex,
          message,
          part,
          observationIndex: -1,
          sequence: sequence++,
          history: true,
        });
    }
    for (const message of thread.currentTurn.messages) {
      for (const part of message.parts)
        currentEvents.push({
          kind: "part",
          thread: threadIndex,
          message,
          part,
          observationIndex:
            observationIndices.get(message.observationId) ??
            Number.MAX_SAFE_INTEGER,
          sequence: sequence++,
          history: false,
        });
    }
  });
  currentEvents.sort(
    (a, b) =>
      a.observationIndex - b.observationIndex || a.sequence - b.sequence,
  );

  // Match each result to a preceding call in its thread. Replayed calls can
  // share IDs with current calls, so an ID match uses the most recent call.
  const allPartEvents = [...historyEvents, ...currentEvents];
  let nextCallNumber = 0;
  const callsById = new Map<string, PartEvent[]>();
  const callsByName = new Map<string, PartEvent[]>();
  const callKey = (thread: number, value: string) => `${thread}:${value}`;
  const matchedCalls = new Set<PartEvent>();
  const resultMessages = new WeakMap<NormalizedMessage, number | null>();
  const takeCall = (
    calls: PartEvent[] | undefined,
    newest: boolean,
    history: boolean,
  ) => {
    const available = calls?.filter(
      (candidate) => !matchedCalls.has(candidate),
    );
    const sameSection = available?.filter(
      (candidate) => candidate.history === history,
    );
    const candidates = sameSection?.length ? sameSection : available;
    const call = newest ? candidates?.at(-1) : candidates?.[0];
    if (call) matchedCalls.add(call);
    return call?.callNumber;
  };
  for (const event of allPartEvents) {
    if (event.part.type === "tool-call" && config.toolCalls.include) {
      if (!event.history) event.callNumber = ++nextCallNumber;
      const name = callKey(event.thread, event.part.toolName);
      callsByName.set(name, [...(callsByName.get(name) ?? []), event]);
      if (event.part.toolCallId) {
        const id = callKey(event.thread, event.part.toolCallId);
        callsById.set(id, [...(callsById.get(id) ?? []), event]);
      }
      continue;
    }
    const isResult =
      event.part.type === "tool-result" || event.message.role === "tool";
    if (!isResult) continue;
    event.toolName =
      (event.part.type === "tool-result" ? event.part.toolName : undefined) ??
      ("observationId" in event.message
        ? observationById.get(event.message.observationId as string)?.name
        : undefined) ??
      event.message.senderName ??
      "";
    if (event.message.role === "tool" && resultMessages.has(event.message)) {
      event.callNumber = resultMessages.get(event.message) ?? undefined;
      continue;
    }
    const id = event.part.type === "tool-result" ? event.part.toolCallId : null;
    event.callNumber = id
      ? takeCall(callsById.get(callKey(event.thread, id)), true, event.history)
      : takeCall(
          callsByName.get(callKey(event.thread, event.toolName)),
          false,
          event.history,
        );
    if (event.message.role === "tool")
      resultMessages.set(event.message, event.callNumber ?? null);
  }

  const comparable = (value: string) => value.replace(/\s+/g, " ").trim();
  const firstResponse = currentEvents.findIndex(
    (event) =>
      event.message.role === "assistant" || event.part.type === "tool-result",
  );
  const requestMessage = (
    firstResponse < 0 ? currentEvents : currentEvents.slice(0, firstResponse)
  )
    .filter((event) => event.message.role === "user")
    .at(-1)?.message;
  const root = observations.find(
    (observation) =>
      observation.parentObservationId === null ||
      !observationById.has(observation.parentObservationId),
  );
  const rootInputValue =
    config.runIO.include && root?.input != null
      ? rootContent(root, "input")
      : null;
  let rootInput = rootInputValue;
  if (rootInput) {
    const comparableRootInput = comparable(rootInput);
    const inputMessages = [
      ...new Set(
        [...historyEvents, ...currentEvents]
          .filter((event) => event.message.source === "input")
          .map((event) => event.message),
      ),
    ];
    const inputContents = inputMessages
      .map((message) =>
        message.parts.map(partContent).filter(Boolean).join("\n"),
      )
      .filter(Boolean);
    if (
      inputContents.some(
        (content) => comparable(content) === comparableRootInput,
      ) ||
      comparable(inputContents.join("\n")) === comparableRootInput
    )
      rootInput = null;
  }
  const rootOutput =
    config.runIO.include && root?.output != null
      ? rootContent(root, "output")
      : null;
  const finalEvent = [...currentEvents]
    .reverse()
    .find(
      (event) =>
        event.part.type === "tool-result" ||
        ((event.message.role === "assistant" ||
          event.message.role === "tool") &&
          (event.part.type === "text" ||
            event.part.type === "data" ||
            event.part.type === "custom")),
    );
  const finalMessageText = finalEvent?.message.parts
    .filter(
      (part) =>
        part.type === "text" ||
        part.type === "data" ||
        part.type === "custom" ||
        part.type === "tool-result",
    )
    .map(partContent)
    .join("\n");
  const outputMatchesMessage =
    !!rootOutput &&
    !!finalMessageText &&
    comparable(rootOutput) === comparable(finalMessageText);
  if (outputMatchesMessage && finalEvent) finalEvent.finalOutput = true;
  const partLine = (event: PartEvent): string | null => {
    const { message, part } = event;
    const role =
      message.role === "tool" ? config.toolResults : config[message.role];
    const roleLabel = message.senderName
      ? `${message.role} (${message.senderName})`
      : message.role;
    let userLabel = roleLabel;
    if (message.role === "user" && message === requestMessage)
      userLabel = `${roleLabel} · request`;
    else if (event.finalOutput && message.role === "assistant")
      userLabel = `${roleLabel} · final output`;
    const resultLabel =
      `tool ${event.toolName ?? ""}${event.callNumber ? ` #${event.callNumber}` : ""} ←${event.finalOutput ? " FINAL OUTPUT" : ""}`
        .replace(/\s+/g, " ")
        .trim();
    if (message.role === "tool" && part.type !== "tool-result") {
      return role.include && !(part.type === "file" && part.reasoning)
        ? labeled(resultLabel, partContent(part), role.maxChars, "tool_results")
        : null;
    }
    switch (part.type) {
      case "text":
        return role.include
          ? labeled(
              userLabel,
              part.text,
              role.maxChars,
              message.role === "tool" ? "tool_results" : message.role,
            )
          : null;
      case "reasoning":
        return config.reasoning.include && part.content.kind === "text"
          ? labeled(
              `${roleLabel} · reasoning`,
              part.content.text,
              config.reasoning.maxChars,
              "reasoning",
            )
          : null;
      case "tool-call":
        return config.toolCalls.include
          ? labeled(
              `${roleLabel} → ${part.toolName}${event.callNumber ? ` #${event.callNumber}` : ""}${part.invalid ? " (invalid)" : ""}`,
              json(part.input),
              config.toolCalls.maxChars,
              "tool_calls",
            )
          : null;
      case "tool-result":
        return config.toolResults.include
          ? labeled(
              `${resultLabel}${part.isError ? " ERROR" : ""}`,
              partContent(part),
              config.toolResults.maxChars,
              "tool_results",
            )
          : null;
      case "file":
        return role.include && !part.reasoning
          ? `[${userLabel}] ${fileContent(part)}`
          : null;
      case "data":
      case "custom":
        return role.include
          ? labeled(
              userLabel,
              partContent(part),
              role.maxChars,
              message.role === "tool" ? "tool_results" : message.role,
            )
          : null;
    }
  };

  const history = historyEvents
    .map((event): RenderedEvent | null => {
      const text = partLine(event);
      return text ? { event, text } : null;
    })
    .filter((event): event is RenderedEvent => event !== null);
  const currentWithErrors: CurrentEvent[] = [...currentEvents];
  const threadByObservation = new Map(
    currentEvents.map((event) => [event.observationIndex, event.thread]),
  );
  const representedTools = new Set(
    currentEvents
      .filter(
        (event) =>
          event.message.role === "tool" || event.part.type === "tool-result",
      )
      .flatMap((event) =>
        "observationId" in event.message
          ? [event.message.observationId as string]
          : [],
      ),
  );
  if (config.observations.include) {
    observations.forEach((observation, observationIndex) => {
      if (observation.type === "TOOL" && representedTools.has(observation.id))
        return;
      currentWithErrors.push({
        kind: "observation",
        observation,
        observationIndex,
        thread: threadByObservation.get(observationIndex) ?? null,
      });
    });
  }
  if (config.errors.include) {
    observations.forEach((observation, observationIndex) => {
      if (isExecutionIssue(observation))
        currentWithErrors.push({
          kind: "error",
          observation,
          observationIndex,
          thread: threadByObservation.get(observationIndex) ?? null,
        });
    });
  }
  currentWithErrors.sort(
    (a, b) =>
      a.observationIndex - b.observationIndex ||
      { observation: 0, part: 1, error: 2 }[a.kind] -
        { observation: 0, part: 1, error: 2 }[b.kind] ||
      (a.kind === "part" && b.kind === "part" ? a.sequence - b.sequence : 0),
  );
  const current = currentWithErrors
    .map((event): RenderedEvent | null => {
      let text: string | null;
      if (event.kind === "part") text = partLine(event);
      else if (event.kind === "observation")
        text = labeled(
          event.observation.type.toLowerCase(),
          event.observation.name ?? "",
          config.observations.maxChars,
          "observations",
        );
      else
        text = labeled(
          `${event.observation.level === "WARNING" ? "warning" : "error"} ${event.observation.type} ${event.observation.name ?? ""}`.trim(),
          event.observation.statusMessage ?? "",
          config.errors.maxChars,
          "errors",
        );
      return text ? { event, text } : null;
    })
    .filter((event): event is RenderedEvent => event !== null);

  const rootInputLine = rootInput
    ? labeled(
        requestMessage ? "trace input · context" : "input · request",
        rootInput,
        requestMessage
          ? Math.min(config.runIO.maxChars, config.user.maxChars)
          : config.runIO.maxChars,
        "run_io",
      )
    : null;
  // One line per root output message, so intermediate messages do not read as the answer; the last is the final output.
  let rootOutputTexts: string[] = [];
  if (rootOutput && !outputMatchesMessage) {
    const messages = root ? rootMessageContents(root, "output") : [];
    rootOutputTexts = messages.length ? messages : [rootOutput];
  }
  const rootOutputLines = rootOutputTexts.map((text, index, all) =>
    labeled(
      index === all.length - 1 ? "final output" : "output",
      text,
      config.runIO.maxChars,
      "run_io",
    ),
  );
  const rootOutputLine = rootOutputLines.length
    ? rootOutputLines.join("\n")
    : null;

  const errorObservations = new Set(
    currentWithErrors
      .filter((event): event is ErrorEvent => event.kind === "error")
      .map((event) => event.observation.id),
  );
  for (const event of currentEvents) {
    if (
      config.toolResults.include &&
      event.part.type === "tool-result" &&
      event.part.isError
    ) {
      if ("observationId" in event.message)
        errorObservations.add(event.message.observationId as string);
    }
  }
  const userMessages = new Set(
    config.user.include
      ? currentEvents
          .filter((event) => event.message.role === "user")
          .map((event) => event.message)
      : [],
  );
  const runToolCalls = config.toolCalls.include
    ? currentEvents.filter((event) => event.part.type === "tool-call").length
    : 0;
  // Without a transcript, the root's I/O is the run: say so, and count its request as a user entry.
  const rootOnly =
    threads.length === 0 && Boolean(rootInputLine || rootOutputLine);
  const userEntries =
    userMessages.size + (rootInputLine && !requestMessage ? 1 : 0);
  const facts = (omitted: number) =>
    `${rootOnly ? "source: application input/output · " : ""}threads: ${threads.length} · rendered user entries: ${userEntries} · rendered tool calls: ${runToolCalls} · error signals: ${errorObservations.size} · omitted lines: ${omitted}`;

  const lines: Line[] = [];
  const header = (text: string) => lines.push({ text, removable: false });
  header("<run_facts>");
  const factsLine: Line = { text: facts(0), removable: false };
  lines.push(factsLine);
  header("</run_facts>");

  if (config.toolDefinitions.include) {
    const definitions = new Map<string, string>();
    for (const observation of observations) {
      if (observation.type !== "GENERATION") continue;
      const io = {
        input: observation.input,
        output: undefined,
        metadata: observation.metadata,
      };
      for (const definition of normalizeIO({ kind: "io", io })
        .toolDefinitions) {
        if (!definitions.has(definition.name))
          definitions.set(
            definition.name,
            definition.description?.split(/(?<=\.)\s/)[0] ?? "",
          );
      }
    }
    if (definitions.size) {
      header("<tools>");
      for (const [name, description] of definitions)
        header(
          labeled(
            name,
            description,
            config.toolDefinitions.maxChars,
            "tool_definitions",
          ).replace(/^\[(.*?)\]/, "- $1:"),
        );
      header("</tools>");
    }
  }

  const addEvents = (events: RenderedEvent[], historySection: boolean) => {
    let activeThread: number | null = null;
    for (const { event, text } of events) {
      const thread = event.thread;
      // An error without a thread (run-level, or placed by time across threads) belongs to no thread block.
      // Operation markers without a thread stay inside the active thread.
      const leavesThread = thread === null && event.kind === "error";
      if (
        threads.length > 1 &&
        thread !== activeThread &&
        (thread !== null || leavesThread)
      ) {
        if (activeThread !== null) header("</thread>");
        if (thread !== null) header(`<thread n="${thread + 1}">`);
        activeThread = thread;
      }
      lines.push({
        text,
        removable: event.kind === "part",
        history: historySection,
      });
    }
    if (threads.length > 1 && activeThread !== null) header("</thread>");
  };
  if (history.length) {
    header('<earlier_conversation source="replayed input">');
    addEvents(history, true);
    header("</earlier_conversation>");
  }
  if (rootInputLine || current.length || rootOutputLine) {
    header("<this_run>");
    if (rootInputLine)
      lines.push({ text: rootInputLine, removable: false, history: false });
    addEvents(current, false);
    for (const text of rootOutputLines)
      lines.push({ text, removable: false, history: false });
    header("</this_run>");
  }

  const parts = current.flatMap(({ event }) =>
    event.kind === "part" ? [event] : [],
  );
  // Blank assistant text is not a reply, so it does not decide how the run ended.
  const lastPart =
    [...parts]
      .reverse()
      .find(
        ({ message, part }) =>
          !(
            message.role === "assistant" &&
            part.type === "text" &&
            !part.text.trim()
          ),
      ) ?? parts.at(-1);
  let lastAction = "none";
  // A final call without a traced result: telemetry only. It is often the run's answer (an output or reply tool)
  // or a tool whose execution is not traced, so the rendered text does not call it unanswered.
  const pendingCall =
    config.toolCalls.include &&
    lastPart?.kind === "part" &&
    lastPart.part.type === "tool-call" &&
    !matchedCalls.has(lastPart);
  if (lastPart?.kind === "part") {
    if (lastPart.part.type === "tool-call") lastAction = "assistant tool call";
    else if (
      lastPart.part.type === "tool-result" ||
      lastPart.message.role === "tool"
    )
      lastAction = "tool result";
    else if (lastPart.message.role === "user") lastAction = "user message";
    else if (lastPart.part.type === "reasoning")
      lastAction = "assistant reasoning";
    else if (lastPart.message.role !== "assistant")
      lastAction = `${lastPart.message.role} message`;
    else if (lastPart.part.type === "text") lastAction = "assistant text";
    else if (lastPart.part.type === "data")
      lastAction = "assistant structured output";
    else if (lastPart.part.type === "file") lastAction = "assistant file";
    else lastAction = "assistant message";
  }
  // Reasoning and tool calls are not a response; non-blank text, spoken audio, structured data or the root output are.
  const assistantParts = current.flatMap(({ event }) =>
    event.kind === "part" && event.message.role === "assistant"
      ? [event.part]
      : [],
  );
  // States only what the transcript shows; an ending the renderer cannot read gets no line.
  let response: TopicResponse;
  if (assistantParts.some((part) => part.type === "text" && part.text.trim()))
    response = "assistant_text";
  else if (
    assistantParts.some(
      (part) =>
        part.type === "file" &&
        !part.reasoning &&
        typeof part.providerMetadata?.transcript === "string" &&
        part.providerMetadata.transcript.trim() !== "",
    )
  )
    response = "assistant_audio";
  else if (assistantParts.some((part) => part.type === "data"))
    response = "structured_output";
  // The root output reached the user even when it repeats the final message.
  else if (rootOutput) response = "application_output";
  else if (pendingCall) response = "pending_tool_call";
  else if (lastAction === "tool result" || lastAction === "assistant tool call")
    response = "tool_result";
  else if (
    lastPart?.kind === "part" &&
    lastPart.message.role === "assistant" &&
    (lastPart.part.type === "reasoning" || lastPart.part.type === "text") &&
    // Custom parts and files without a spoken transcript may be what the user got.
    !assistantParts.some(
      (part) =>
        part.type === "custom" || (part.type === "file" && !part.reasoning),
    )
  )
    response =
      lastPart.part.type === "reasoning" ? "reasoning_only" : "no_text";
  else response = assistantParts.length ? "unreadable" : "no_assistant_message";
  const responseText = TOPIC_RESPONSE_TEXT[response];
  header("<end_of_run>");
  // Without a transcript, the root output is the run's only (and last) action.
  header(
    `last action: ${rootOnly && rootOutputLine ? "application output" : lastAction}`,
  );
  if (responseText) header(`response: ${responseText}`);
  if (rootOutputLine) header("final output: application output");
  else if (outputMatchesMessage)
    header(
      `final output: ${finalEvent?.part.type === "tool-result" || finalEvent?.message.role === "tool" ? "tool result" : "assistant"}`,
    );
  header("</end_of_run>");

  // Keep headings and trace-level I/O; drop ordinary lines from the middle.
  const removable = lines.filter((line) => line.removable);
  const select = (keep: number): Line[] => {
    const kept = new Set([
      ...removable.slice(0, Math.ceil(keep / 2)),
      ...removable.slice(removable.length - Math.floor(keep / 2)),
    ]);
    const selected: Line[] = [];
    let marked = false;
    for (const line of lines) {
      if (!line.removable || kept.has(line)) selected.push(line);
      else if (!marked) {
        selected.push({
          text: `[… ${removable.length - keep} lines omitted …]`,
          removable: false,
        });
        marked = true;
      }
    }
    return selected.map((line) =>
      line === factsLine
        ? { ...line, text: facts(removable.length - keep) }
        : line,
    );
  };
  const tokensOf = (keep: number) =>
    countTokens!(
      select(keep)
        .map((line) => line.text)
        .join("\n"),
    );
  let keep = removable.length;
  if (
    countTokens &&
    config.maxTokens !== null &&
    tokensOf(keep) > config.maxTokens
  ) {
    let low = 0;
    let high = keep - 1;
    while (low < high) {
      const middle = low + Math.ceil((high - low) / 2);
      if (tokensOf(middle) <= config.maxTokens) low = middle;
      else high = middle - 1;
    }
    keep = low;
  }
  const selected = select(keep);
  const text = selected.map((line) => line.text).join("\n");
  const historyCharacters = selected
    .filter((line) => line.history === true)
    .reduce((sum, line) => sum + line.text.length, 0);
  const currentTurnCharacters = selected
    .filter((line) => line.history === false)
    .reduce((sum, line) => sum + line.text.length, 0);
  return {
    text,
    response,
    tokens: countTokens ? countTokens(text) : null,
    stats: {
      blocksCut,
      messagesOmitted: removable.length - keep,
      blockCharacters,
      historyCharacters,
      currentTurnCharacters,
      duplicateCharacters,
    },
  };
}
