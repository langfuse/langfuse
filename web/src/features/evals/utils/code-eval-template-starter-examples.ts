import { EvalTargetObject, type ToolCallForEval } from "@langfuse/shared";

// Compact contract metadata drives editor completions and type-checks hover-doc
// coverage. Keep the executable declarations below readable for users.
const SCORE_DATA_TYPE_VALUES = [
  "NUMERIC",
  "BOOLEAN",
  "CATEGORICAL",
  "TEXT",
] as const;

export const CODE_EVAL_COMPLETION_CONTRACT = {
  TYPESCRIPT: {
    pathProperties: {
      ctx: [
        { label: "observation", detail: 'EvaluationContext["observation"]' },
        {
          label: "experiment",
          detail: 'EvaluationContext["experiment"]',
        },
      ],
      "ctx.observation": [
        { label: "input", detail: "any" },
        { label: "output", detail: "any" },
        { label: "metadata", detail: "any" },
        { label: "toolCalls", detail: "ToolCall[]" },
      ],
      "ctx.experiment": [
        { label: "itemExpectedOutput", detail: "any" },
        { label: "itemMetadata", detail: "any" },
      ],
    },
    toolCallProperties: [
      { label: "id", detail: "string" },
      { label: "name", detail: "string" },
      { label: "arguments", detail: "unknown" },
      { label: "type", detail: "string" },
      { label: "index", detail: "number" },
    ],
    resultType: { label: "EvaluationResult", detail: "{ scores: Score[] }" },
    resultProperties: [{ label: "scores", detail: "Score[]" }],
    scoreProperties: [
      { label: "name", detail: "string" },
      { label: "value", detail: "number | string | boolean" },
      {
        label: "dataType",
        detail: '"NUMERIC" | "BOOLEAN" | "CATEGORICAL" | "TEXT"',
      },
      { label: "comment", detail: "string | undefined" },
      { label: "configId", detail: "string | null | undefined" },
      {
        label: "metadata",
        detail: "Record<string, unknown> | undefined",
      },
    ],
    dataTypeValues: SCORE_DATA_TYPE_VALUES,
  },
  PYTHON: {
    pathProperties: {
      ctx: [
        { label: "observation", detail: "ObservationContext" },
        { label: "experiment", detail: "ExperimentContext | None" },
      ],
      "ctx.observation": [
        { label: "input", detail: "Any" },
        { label: "output", detail: "Any" },
        { label: "metadata", detail: "Any" },
        { label: "tool_calls", detail: "list[ToolCall]" },
      ],
      "ctx.experiment": [
        { label: "item_expected_output", detail: "Any" },
        { label: "item_metadata", detail: "Any" },
      ],
    },
    toolCallProperties: [
      { label: "id", detail: "str" },
      { label: "name", detail: "str" },
      { label: "arguments", detail: "Any" },
      { label: "type", detail: "str" },
      { label: "index", detail: "int" },
    ],
    resultConstructors: [
      { label: "EvaluationResult", detail: "dataclass" },
      { label: "Score", detail: "dataclass" },
    ],
    constructorParameters: {
      EvaluationResult: [{ label: "scores", detail: "list[Score]" }],
      Score: [
        { label: "value", detail: "int | float | str | bool" },
        { label: "name", detail: "str" },
        { label: "data_type", detail: "str | None" },
        { label: "comment", detail: "str | None" },
        { label: "config_id", detail: "str | None" },
        { label: "metadata", detail: "dict[str, Any] | None" },
      ],
    },
    dataTypeValues: SCORE_DATA_TYPE_VALUES,
  },
} as const;

type Labels<T> = T extends readonly { label: infer Label extends string }[]
  ? Label
  : never;

type TypeScriptCompletionContract =
  (typeof CODE_EVAL_COMPLETION_CONTRACT)["TYPESCRIPT"];
type TypeScriptPathProperties =
  TypeScriptCompletionContract["pathProperties"][keyof TypeScriptCompletionContract["pathProperties"]];

export type TypeScriptCodeEvalCompletionName =
  | Labels<TypeScriptPathProperties>
  | Labels<TypeScriptCompletionContract["toolCallProperties"]>
  | TypeScriptCompletionContract["resultType"]["label"]
  | Labels<TypeScriptCompletionContract["resultProperties"]>
  | Labels<TypeScriptCompletionContract["scoreProperties"]>;

type PythonCompletionContract =
  (typeof CODE_EVAL_COMPLETION_CONTRACT)["PYTHON"];
type PythonPathProperties =
  PythonCompletionContract["pathProperties"][keyof PythonCompletionContract["pathProperties"]];
type PythonConstructorParameters =
  PythonCompletionContract["constructorParameters"][keyof PythonCompletionContract["constructorParameters"]];

export type PythonCodeEvalCompletionName =
  | Labels<PythonPathProperties>
  | Labels<PythonCompletionContract["toolCallProperties"]>
  | Labels<PythonCompletionContract["resultConstructors"]>
  | Labels<PythonConstructorParameters>;

// Merged into pathProperties above only when trace evals are available.
export const CODE_EVAL_TRACE_COMPLETION_PATHS = {
  TYPESCRIPT: {
    ctx: [{ label: "trace", detail: 'TraceEvaluationContext["trace"]' }],
    "ctx.trace": [{ label: "threads", detail: "Thread[]" }],
  },
  PYTHON: {
    ctx: [{ label: "trace", detail: "TraceContext | None" }],
    "ctx.trace": [{ label: "threads", detail: "list[dict[str, Any]]" }],
  },
} as const;

type TraceCompletionPaths = typeof CODE_EVAL_TRACE_COMPLETION_PATHS;

export type TypeScriptTraceCodeEvalCompletionName = Labels<
  TraceCompletionPaths["TYPESCRIPT"][keyof TraceCompletionPaths["TYPESCRIPT"]]
>;

export type PythonTraceCodeEvalCompletionName = Labels<
  TraceCompletionPaths["PYTHON"][keyof TraceCompletionPaths["PYTHON"]]
>;

// Merged on top of the trace paths only when session evals are available.
export const CODE_EVAL_SESSION_COMPLETION_PATHS = {
  TYPESCRIPT: {
    ctx: [{ label: "session", detail: 'SessionEvaluationContext["session"]' }],
    "ctx.session": [{ label: "threads", detail: "Thread[]" }],
  },
  PYTHON: {
    ctx: [{ label: "session", detail: "SessionContext | None" }],
    "ctx.session": [{ label: "threads", detail: "list[dict[str, Any]]" }],
  },
} as const;

type MutuallyExtends<A, B> = [A] extends [B]
  ? [B] extends [A]
    ? true
    : false
  : false;
type Expect<T extends true> = T;

// Compile-time lockstep with the runtime evaluator payload: adding or
// removing a field on ToolCallForEval breaks the web build until the editor
// completions (and, via the hover-doc Record checks, the hover docs) follow.
type _TypeScriptToolCallCompletionsMatchRuntime = Expect<
  MutuallyExtends<
    Labels<TypeScriptCompletionContract["toolCallProperties"]>,
    keyof ToolCallForEval
  >
>;
type _PythonToolCallCompletionsMatchRuntime = Expect<
  MutuallyExtends<
    Labels<PythonCompletionContract["toolCallProperties"]>,
    keyof ToolCallForEval
  >
>;

const TYPESCRIPT_TOOL_CALL_CONTRACT = `type ToolCall = {
  id: string;
  name: string;
  arguments: unknown;
  type: string;
  index: number;
};`;

const TYPESCRIPT_RESULT_CONTRACT = `type ScoreBase = {
  name: string;
  comment?: string;
  configId?: string | null;
  metadata?: Record<string, unknown>;
};

type NumericScore = ScoreBase & { dataType: "NUMERIC"; value: number };
type BooleanScore = ScoreBase & { dataType: "BOOLEAN"; value: boolean };
type CategoricalScore = ScoreBase & { dataType: "CATEGORICAL"; value: string };
type TextScore = ScoreBase & { dataType: "TEXT"; value: string };

type Score = NumericScore | BooleanScore | CategoricalScore | TextScore;

type EvaluationResult = {
  scores: Score[];
};
`;

export const TYPESCRIPT_CODE_EVAL_CONTRACT = `${TYPESCRIPT_TOOL_CALL_CONTRACT}

type EvaluationContext = {
  observation: {
    input: any;
    output: any;
    metadata: any;
    toolCalls: ToolCall[];
  };
  experiment:
    | {
        itemExpectedOutput: any;
        itemMetadata: any;
      }
    | undefined;
};

${TYPESCRIPT_RESULT_CONTRACT}`;

/**
 * Transcript types shared by the trace and session contracts. `TraceThread`
 * and `TraceMessage` stay aliases of `Thread` and `Message` so evaluators that
 * annotate them keep validating; starters and completions only name `Thread`
 * and `Message`.
 */
const TYPESCRIPT_THREAD_CONTRACT = `type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

type TextPart = { type: "text"; text: string; refusal?: true };

type ReasoningPart = {
  type: "reasoning";
  content:
    | { kind: "text"; text: string; signature?: string }
    | { kind: "redacted"; data: string }
    | { kind: "encrypted"; data: string }
    | { kind: "data"; value: JsonValue };
};

type FilePart = {
  type: "file";
  mediaType?: string;
  filename?: string;
  reasoning?: true;
  content:
    | { kind: "url"; url: string }
    | { kind: "base64"; data: string }
    | { kind: "reference"; id: string };
};

type DataPart = { type: "data"; name?: string; value: JsonValue };

type CustomPart = { type: "custom"; kind: string; value: JsonValue };

type ToolCallPart = {
  type: "tool-call";
  toolCallId: string | null;
  toolName: string;
  input: JsonValue;
  toolType?: string;
  providerExecuted?: boolean;
  invalid?: true;
};

type ToolResultPart = {
  type: "tool-result";
  toolCallId: string | null;
  toolName?: string;
  isError?: boolean;
  output:
    | { type: "text"; value: string }
    | { type: "json"; value: JsonValue }
    | {
        type: "content";
        value: (TextPart | ReasoningPart | FilePart | DataPart | CustomPart)[];
      };
};

type MessagePart =
  | TextPart
  | ReasoningPart
  | ToolCallPart
  | ToolResultPart
  | FilePart
  | DataPart
  | CustomPart;

type Message = {
  role: "system" | "user" | "assistant" | "tool";
  parts: MessagePart[];
};

type Thread = { messages: Message[] };

type TraceMessage = Message;

type TraceThread = Thread;`;

/** The contract when trace evals are available: EvaluationContext also covers trace targets. */
export const TRACE_TYPESCRIPT_CODE_EVAL_CONTRACT = `${TYPESCRIPT_TOOL_CALL_CONTRACT}

${TYPESCRIPT_THREAD_CONTRACT}

type ObservationEvaluationContext = {
  targetType: "observation";
  observation: {
    input: any;
    output: any;
    metadata: any;
    toolCalls: ToolCall[];
  };
  experiment:
    | {
        itemExpectedOutput: any;
        itemMetadata: any;
      }
    | undefined;
};

type TraceEvaluationContext = {
  targetType: "trace";
  trace: {
    threads: Thread[];
  };
};

type EvaluationContext<T extends "observation" | "trace" = "observation"> =
  Extract<
    ObservationEvaluationContext | TraceEvaluationContext,
    { targetType: T }
  >;

${TYPESCRIPT_RESULT_CONTRACT}`;

/** The contract when session evals are available: EvaluationContext also covers session targets. */
export const SESSION_TYPESCRIPT_CODE_EVAL_CONTRACT = `${TYPESCRIPT_TOOL_CALL_CONTRACT}

${TYPESCRIPT_THREAD_CONTRACT}

type ObservationEvaluationContext = {
  targetType: "observation";
  observation: {
    input: any;
    output: any;
    metadata: any;
    toolCalls: ToolCall[];
  };
  experiment:
    | {
        itemExpectedOutput: any;
        itemMetadata: any;
      }
    | undefined;
};

type TraceEvaluationContext = {
  targetType: "trace";
  trace: {
    threads: Thread[];
  };
};

type SessionEvaluationContext = {
  targetType: "session";
  session: {
    threads: Thread[];
  };
};

type EvaluationContext<
  T extends "observation" | "trace" | "session" = "observation",
> = Extract<
  | ObservationEvaluationContext
  | TraceEvaluationContext
  | SessionEvaluationContext,
  { targetType: T }
>;

${TYPESCRIPT_RESULT_CONTRACT}`;

// Keep in sync with the Prettier output so the Format button is a no-op on
// the untouched starter code.
/** @internal */
export const DEFAULT_TYPESCRIPT_CODE_EVAL_SOURCE = `function evaluate(ctx: EvaluationContext): EvaluationResult {
  const input = ctx.observation.input;
  const matchesOutput = input !== undefined && ctx.observation.output === input;

  return {
    scores: [
      {
        name: "Exact match",
        value: matchesOutput,
        dataType: "BOOLEAN",
        comment: matchesOutput
          ? "Output exactly matches the input."
          : "Output does not match the input.",
      },
    ],
  };
}`;

export const PYTHON_CODE_EVAL_CONTRACT = `from dataclasses import dataclass, field
from typing import Any


@dataclass
class ToolCall:
    id: str = ""
    name: str = ""
    arguments: Any = None
    type: str = ""
    index: int = 0


@dataclass
class ObservationContext:
    input: Any = None
    output: Any = None
    metadata: Any = None
    tool_calls: list[ToolCall] = field(default_factory=list)


@dataclass
class ExperimentContext:
    item_expected_output: Any = None
    item_metadata: Any = None


@dataclass
class EvaluationContext:
    observation: ObservationContext
    experiment: ExperimentContext | None = None


@dataclass
class Score:
    value: int | float | str | bool
    name: str
    data_type: str | None = None
    comment: str | None = None
    config_id: str | None = None
    metadata: dict[str, Any] | None = None


@dataclass
class EvaluationResult:
    scores: list[Score]
`;

/** @internal */
export const DEFAULT_PYTHON_CODE_EVAL_SOURCE = `def evaluate(ctx: EvaluationContext) -> EvaluationResult:
  """Evaluates one observation and returns one or more Langfuse scores."""
  input = ctx.observation.input
  matches_output = input is not None and ctx.observation.output == input

  return EvaluationResult(
    scores=[
      Score(
        name="Exact match",
        value=matches_output,
        data_type="BOOLEAN",
        comment=(
          "Output exactly matches the input."
          if matches_output
          else "Output does not match the input."
        ),
      )
    ]
  )`;

export const TRACE_PYTHON_CODE_EVAL_CONTRACT = `from dataclasses import dataclass, field
from typing import Any


@dataclass
class ToolCall:
    id: str = ""
    name: str = ""
    arguments: Any = None
    type: str = ""
    index: int = 0


@dataclass
class ObservationContext:
    input: Any = None
    output: Any = None
    metadata: Any = None
    tool_calls: list[ToolCall] = field(default_factory=list)


@dataclass
class ExperimentContext:
    item_expected_output: Any = None
    item_metadata: Any = None


@dataclass
class TraceContext:
    threads: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class EvaluationContext:
    observation: ObservationContext | None = None
    experiment: ExperimentContext | None = None
    trace: TraceContext | None = None
    target_type: str = "observation"


@dataclass
class Score:
    value: int | float | str | bool
    name: str
    data_type: str | None = None
    comment: str | None = None
    config_id: str | None = None
    metadata: dict[str, Any] | None = None


@dataclass
class EvaluationResult:
    scores: list[Score]
`;

export const SESSION_PYTHON_CODE_EVAL_CONTRACT = `from dataclasses import dataclass, field
from typing import Any


@dataclass
class ToolCall:
    id: str = ""
    name: str = ""
    arguments: Any = None
    type: str = ""
    index: int = 0


@dataclass
class ObservationContext:
    input: Any = None
    output: Any = None
    metadata: Any = None
    tool_calls: list[ToolCall] = field(default_factory=list)


@dataclass
class ExperimentContext:
    item_expected_output: Any = None
    item_metadata: Any = None


@dataclass
class TraceContext:
    threads: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class SessionContext:
    threads: list[dict[str, Any]] = field(default_factory=list)


@dataclass
class EvaluationContext:
    observation: ObservationContext | None = None
    experiment: ExperimentContext | None = None
    trace: TraceContext | None = None
    target_type: str = "observation"
    session: SessionContext | None = None


@dataclass
class Score:
    value: int | float | str | bool
    name: str
    data_type: str | None = None
    comment: str | None = None
    config_id: str | None = None
    metadata: dict[str, Any] | None = None


@dataclass
class EvaluationResult:
    scores: list[Score]
`;

const TRACE_TYPESCRIPT_CODE_EVAL_SOURCE = `function evaluate(ctx: EvaluationContext<"trace">): EvaluationResult {
  const messageCount = ctx.trace.threads.reduce(
    (count, thread) => count + thread.messages.length,
    0,
  );

  return {
    scores: [
      {
        name: "Message count",
        value: messageCount,
        dataType: "NUMERIC",
        comment: "Messages across all threads of the trace transcript.",
      },
    ],
  };
}`;

const TRACE_PYTHON_CODE_EVAL_SOURCE = `def evaluate(ctx: EvaluationContext) -> EvaluationResult:
  """Evaluates one trace transcript and returns one or more Langfuse scores."""
  message_count = sum(len(thread["messages"]) for thread in ctx.trace.threads)

  return EvaluationResult(
    scores=[
      Score(
        name="Message count",
        value=message_count,
        data_type="NUMERIC",
        comment="Messages across all threads of the trace transcript.",
      )
    ]
  )`;

const SESSION_TYPESCRIPT_CODE_EVAL_SOURCE = `function evaluate(ctx: EvaluationContext<"session">): EvaluationResult {
  const messageCount = ctx.session.threads.reduce(
    (count, thread) => count + thread.messages.length,
    0,
  );

  return {
    scores: [
      {
        name: "Message count",
        value: messageCount,
        dataType: "NUMERIC",
        comment: "Messages across all threads of the session transcript.",
      },
    ],
  };
}`;

const SESSION_PYTHON_CODE_EVAL_SOURCE = `def evaluate(ctx: EvaluationContext) -> EvaluationResult:
  """Evaluates one session transcript and returns one or more Langfuse scores."""
  message_count = sum(len(thread["messages"]) for thread in ctx.session.threads)

  return EvaluationResult(
    scores=[
      Score(
        name="Message count",
        value=message_count,
        data_type="NUMERIC",
        comment="Messages across all threads of the session transcript.",
      )
    ]
  )`;

// Contract versions previously shipped and possibly embedded verbatim in
// stored template sources (the public API stores sourceCode as-is, and full
// docs examples get pasted into the editor). When changing a contract above,
// append the outgoing text here so sources saved under it keep stripping
// cleanly in the editor.
/** @internal */
export const PREVIOUS_TYPESCRIPT_CODE_EVAL_CONTRACTS: string[] = [
  // trace contract that named the thread types TraceThread and TraceMessage
  `type ToolCall = {
  id: string;
  name: string;
  arguments: unknown;
  type: string;
  index: number;
};

type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

type TextPart = { type: "text"; text: string; refusal?: true };

type ReasoningPart = {
  type: "reasoning";
  content:
    | { kind: "text"; text: string; signature?: string }
    | { kind: "redacted"; data: string }
    | { kind: "encrypted"; data: string }
    | { kind: "data"; value: JsonValue };
};

type FilePart = {
  type: "file";
  mediaType?: string;
  filename?: string;
  reasoning?: true;
  content:
    | { kind: "url"; url: string }
    | { kind: "base64"; data: string }
    | { kind: "reference"; id: string };
};

type DataPart = { type: "data"; name?: string; value: JsonValue };

type CustomPart = { type: "custom"; kind: string; value: JsonValue };

type ToolCallPart = {
  type: "tool-call";
  toolCallId: string | null;
  toolName: string;
  input: JsonValue;
  toolType?: string;
  providerExecuted?: boolean;
  invalid?: true;
};

type ToolResultPart = {
  type: "tool-result";
  toolCallId: string | null;
  toolName?: string;
  isError?: boolean;
  output:
    | { type: "text"; value: string }
    | { type: "json"; value: JsonValue }
    | {
        type: "content";
        value: (TextPart | ReasoningPart | FilePart | DataPart | CustomPart)[];
      };
};

type MessagePart =
  | TextPart
  | ReasoningPart
  | ToolCallPart
  | ToolResultPart
  | FilePart
  | DataPart
  | CustomPart;

type TraceMessage = {
  role: "system" | "user" | "assistant" | "tool";
  parts: MessagePart[];
};

type TraceThread = { messages: TraceMessage[] };

type ObservationEvaluationContext = {
  targetType: "observation";
  observation: {
    input: any;
    output: any;
    metadata: any;
    toolCalls: ToolCall[];
  };
  experiment:
    | {
        itemExpectedOutput: any;
        itemMetadata: any;
      }
    | undefined;
};

type TraceEvaluationContext = {
  targetType: "trace";
  trace: {
    threads: TraceThread[];
  };
};

type EvaluationContext<T extends "observation" | "trace" = "observation"> =
  Extract<
    ObservationEvaluationContext | TraceEvaluationContext,
    { targetType: T }
  >;

type ScoreBase = {
  name: string;
  comment?: string;
  configId?: string | null;
  metadata?: Record<string, unknown>;
};

type NumericScore = ScoreBase & { dataType: "NUMERIC"; value: number };
type BooleanScore = ScoreBase & { dataType: "BOOLEAN"; value: boolean };
type CategoricalScore = ScoreBase & { dataType: "CATEGORICAL"; value: string };
type TextScore = ScoreBase & { dataType: "TEXT"; value: string };

type Score = NumericScore | BooleanScore | CategoricalScore | TextScore;

type EvaluationResult = {
  scores: Score[];
};
`,
  // pre-ToolCall (before tool calls were passed to code evaluators)
  `type EvaluationContext = {
  observation: {
    input: any;
    output: any;
    metadata: any;
  };
  experiment:
    | {
        itemExpectedOutput: any;
        itemMetadata: any;
      }
    | undefined;
};

type ScoreBase = {
  name: string;
  comment?: string;
  configId?: string | null;
  metadata?: Record<string, unknown>;
};

type NumericScore = ScoreBase & { dataType: "NUMERIC"; value: number };
type BooleanScore = ScoreBase & { dataType: "BOOLEAN"; value: boolean };
type CategoricalScore = ScoreBase & { dataType: "CATEGORICAL"; value: string };
type TextScore = ScoreBase & { dataType: "TEXT"; value: string };

type Score = NumericScore | BooleanScore | CategoricalScore | TextScore;

type EvaluationResult = {
  scores: Score[];
};
`,
  // original code-eval release (JSDoc-annotated contract, cf24ee840)
  `/**
 * The data Langfuse passes to a code evaluator.
 */
type EvaluationContext = {
  /**
   * The observation selected by the evaluator target.
   */
  observation: {
    /**
     * The input recorded on the observation.
     */
    input: any;
    /**
     * The output recorded on the observation.
     */
    output: any;
    /**
     * The metadata recorded on the observation.
     */
    metadata: any;
  };
  /**
   * Experiment item data. Present when the evaluator runs on an experiment.
   */
  experiment:
    | {
        /**
         * The expected output from the experiment item.
         */
        itemExpectedOutput: any;
        /**
         * The metadata from the experiment item.
         */
        itemMetadata: any;
      }
    | undefined;
};

/**
 * A Langfuse score returned by a code evaluator.
 */
type ScoreBase = {
  /**
   * The score name.
   */
  name: string;
  /**
   * The reasoning or explanation stored with the score.
   */
  comment?: string;
  /**
   * The score config id to attach to the score.
   */
  configId?: string | null;
  /**
   * Extra metadata stored with the score.
   */
  metadata?: Record<string, unknown>;
};

type NumericScore = ScoreBase & {
  /**
   * The Langfuse score data type.
   */
  dataType: "NUMERIC";
  /**
   * The score value.
   */
  value: number;
};

type BooleanScore = ScoreBase & {
  /**
   * The Langfuse score data type.
   */
  dataType: "BOOLEAN";
  /**
   * The score value.
   */
  value: boolean;
};

type CategoricalScore = ScoreBase & {
  /**
   * The Langfuse score data type.
   */
  dataType: "CATEGORICAL";
  /**
   * The score value.
   */
  value: string;
};

type TextScore = ScoreBase & {
  /**
   * The Langfuse score data type.
   */
  dataType: "TEXT";
  /**
   * The score value.
   */
  value: string;
};

type Score = NumericScore | BooleanScore | CategoricalScore | TextScore;

/**
 * The value returned by evaluate.
 */
type EvaluationResult = {
  /**
   * One or more Langfuse scores to create for the target observation.
   */
  scores: Score[];
};
`,
];

/** @internal */
export const PREVIOUS_PYTHON_CODE_EVAL_CONTRACTS: string[] = [
  // pre-ToolCall (before tool calls were passed to code evaluators)
  `from dataclasses import dataclass
from typing import Any


@dataclass
class ObservationContext:
    input: Any = None
    output: Any = None
    metadata: Any = None


@dataclass
class ExperimentContext:
    item_expected_output: Any = None
    item_metadata: Any = None


@dataclass
class EvaluationContext:
    observation: ObservationContext
    experiment: ExperimentContext | None = None


@dataclass
class Score:
    value: int | float | str | bool
    name: str
    data_type: str | None = None
    comment: str | None = None
    config_id: str | None = None
    metadata: dict[str, Any] | None = None


@dataclass
class EvaluationResult:
    scores: list[Score]
`,
];

export type CodeEvalSourceCodeLanguage = "PYTHON" | "TYPESCRIPT";

export function getDefaultCodeEvalSource(
  sourceCodeLanguage: CodeEvalSourceCodeLanguage,
  targetObject: EvalTargetObject = EvalTargetObject.EVENT,
) {
  if (targetObject === EvalTargetObject.TRACE_TRANSCRIPT) {
    return sourceCodeLanguage === "PYTHON"
      ? TRACE_PYTHON_CODE_EVAL_SOURCE
      : TRACE_TYPESCRIPT_CODE_EVAL_SOURCE;
  }
  if (targetObject === EvalTargetObject.SESSION_TRANSCRIPT) {
    return sourceCodeLanguage === "PYTHON"
      ? SESSION_PYTHON_CODE_EVAL_SOURCE
      : SESSION_TYPESCRIPT_CODE_EVAL_SOURCE;
  }
  return sourceCodeLanguage === "PYTHON"
    ? DEFAULT_PYTHON_CODE_EVAL_SOURCE
    : DEFAULT_TYPESCRIPT_CODE_EVAL_SOURCE;
}

/** @internal */
export function isDefaultCodeEvalSource(sourceCode: string) {
  return (
    sourceCode === DEFAULT_TYPESCRIPT_CODE_EVAL_SOURCE ||
    sourceCode === DEFAULT_PYTHON_CODE_EVAL_SOURCE
  );
}

// The contract type declarations are not shown in the editor; they are
// documented at
// https://langfuse.com/docs/evaluation/evaluation-methods/code-evaluators#function-contract
// and only prepended behind the scenes for validation.
//
// Stripping is still required because sources can contain the contract via
// two paths the UI does not control: templates created through the public
// API (sourceCode is stored verbatim) and full docs examples pasted into the
// editor.
function stripCodeEvalContract({
  sourceCode,
  sourceCodeLanguage,
}: {
  sourceCode: string;
  sourceCodeLanguage: CodeEvalSourceCodeLanguage;
}) {
  // Sources stored before a contract bump embed the outgoing contract text,
  // so try every shipped version, newest first.
  const contracts =
    sourceCodeLanguage === "PYTHON"
      ? [
          TRACE_PYTHON_CODE_EVAL_CONTRACT,
          PYTHON_CODE_EVAL_CONTRACT,
          ...PREVIOUS_PYTHON_CODE_EVAL_CONTRACTS,
        ]
      : [
          TRACE_TYPESCRIPT_CODE_EVAL_CONTRACT,
          TYPESCRIPT_CODE_EVAL_CONTRACT,
          ...PREVIOUS_TYPESCRIPT_CODE_EVAL_CONTRACTS,
        ];
  const source = sourceCode.trimStart();
  const matchedContract = contracts.find((contract) =>
    source.startsWith(contract),
  );

  return matchedContract
    ? source.slice(matchedContract.length).trimStart()
    : source;
}

export function getCodeEvalSourceForEditor({
  sourceCode,
  sourceCodeLanguage,
}: {
  sourceCode?: string | null;
  sourceCodeLanguage: CodeEvalSourceCodeLanguage;
}) {
  if (!sourceCode?.trim()) return getDefaultCodeEvalSource(sourceCodeLanguage);

  return stripCodeEvalContract({ sourceCode, sourceCodeLanguage });
}

async function formatTypeScriptSource(source: string): Promise<string> {
  // babel-ts instead of the typescript plugin: the latter embeds the
  // TypeScript compiler, which the SWC minifier miscompiles (dropped
  // bindings — LFE-10645, caught by scripts/scan-client-bundle.mjs).
  const [{ format }, babelPlugin, estreePlugin] = await Promise.all([
    import("prettier/standalone"),
    import("prettier/plugins/babel"),
    import("prettier/plugins/estree"),
  ]);

  return format(source, {
    parser: "babel-ts",
    plugins: [babelPlugin, estreePlugin],
  });
}

async function formatPythonSource(source: string): Promise<string> {
  const ruffModule = await import("@astral-sh/ruff-wasm-web");
  await ruffModule.default();

  const workspace = new ruffModule.Workspace(
    {
      "line-length": 88,
      "indent-width": 2,
    },
    ruffModule.PositionEncoding.Utf16,
  );

  return workspace.format(source);
}

/**
 * Formats the source code for submission and strips the contract types in
 * case they were pasted into the editor.
 */
export async function formatAndStripCodeEvalSourceForSubmit({
  sourceCode,
  sourceCodeLanguage,
}: {
  sourceCode: string;
  sourceCodeLanguage: CodeEvalSourceCodeLanguage;
}): Promise<string> {
  const strippedSource = stripCodeEvalContract({
    sourceCode,
    sourceCodeLanguage,
  }).trim();

  try {
    const formattedSource =
      sourceCodeLanguage === "PYTHON"
        ? await formatPythonSource(strippedSource)
        : await formatTypeScriptSource(strippedSource);

    return formattedSource.trimEnd();
  } catch {
    return strippedSource;
  }
}
