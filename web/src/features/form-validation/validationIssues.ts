import { TRPCClientError } from "@trpc/client";

/** One input path that failed validation, with copy that is ready to show. */
export type ValidationIssue = {
  path: Array<string | number>;
  message: string;
};

/**
 * The fields Zod puts on an issue. Serialized server issues carry everything
 * except `input`; raw issues passed to an error map carry `input` but no
 * `message` yet.
 */
type ZodIssueLike = {
  code?: unknown;
  message?: unknown;
  path?: unknown;
  origin?: unknown;
  minimum?: unknown;
  maximum?: unknown;
  inclusive?: unknown;
  format?: unknown;
  expected?: unknown;
  received?: unknown;
  divisor?: unknown;
  input?: unknown;
  errors?: unknown;
};

const REQUIRED_MESSAGE = "This field is required.";
const GENERIC_INVALID_MESSAGE = "Enter a valid value.";

// Zod's built-in English, which is written for developers. Anything else was
// authored on purpose by a schema and is shown as-is.
const ZOD_DEFAULT_MESSAGE =
  /^(?:Too (?:small|big): expected |Invalid input(?:$|: expected )|Invalid option: expected |Invalid (?:string|number): |Invalid (?:email address|URL)$|Unrecognized keys? in object)/;

const LABEL_ACRONYMS: Record<string, string> = {
  api: "API",
  id: "ID",
  json: "JSON",
  llm: "LLM",
  url: "URL",
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const toFiniteNumber = (value: unknown): number | undefined => {
  const number = typeof value === "string" ? Number(value) : value;
  return typeof number === "number" && Number.isFinite(number)
    ? number
    : undefined;
};

const pluralize = (count: number, noun: string) =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

function describeTooSmall(issue: ZodIssueLike): string | undefined {
  const minimum = toFiniteNumber(issue.minimum);
  if (minimum === undefined) return undefined;
  const isInclusive = issue.inclusive !== false;
  const smallestCount = isInclusive ? minimum : minimum + 1;

  switch (issue.origin) {
    case "string":
      return smallestCount <= 1
        ? REQUIRED_MESSAGE
        : `Enter at least ${pluralize(smallestCount, "character")}.`;
    case "number":
    case "int":
    case "bigint":
      return isInclusive
        ? `Enter a number of ${minimum} or more.`
        : `Enter a number greater than ${minimum}.`;
    case "array":
    case "set":
      return smallestCount <= 1
        ? "Add at least one item."
        : `Add at least ${pluralize(smallestCount, "item")}.`;
    default:
      return undefined;
  }
}

function describeTooBig(issue: ZodIssueLike): string | undefined {
  const maximum = toFiniteNumber(issue.maximum);
  if (maximum === undefined) return undefined;
  const isInclusive = issue.inclusive !== false;
  const largestCount = isInclusive ? maximum : maximum - 1;

  switch (issue.origin) {
    case "string":
      return `Enter at most ${pluralize(largestCount, "character")}.`;
    case "number":
    case "int":
    case "bigint":
      return isInclusive
        ? `Enter a number of ${maximum} or less.`
        : `Enter a number less than ${maximum}.`;
    case "array":
    case "set":
      return `Add no more than ${pluralize(largestCount, "item")}.`;
    default:
      return undefined;
  }
}

function getReceivedType(issue: ZodIssueLike): string | undefined {
  if ("input" in issue) {
    if (issue.input === null) return "null";
    if (typeof issue.input === "number" && Number.isNaN(issue.input)) {
      return "NaN";
    }
    return typeof issue.input;
  }
  if (typeof issue.received === "string") return issue.received;
  if (typeof issue.message !== "string") return undefined;
  return /, received (\w+)$/.exec(issue.message)?.[1];
}

function describeInvalidType(issue: ZodIssueLike): string | undefined {
  const received = getReceivedType(issue);
  if (received === "undefined" || received === "null") return REQUIRED_MESSAGE;
  const expectsNumber = issue.expected === "number" || issue.expected === "int";
  if (expectsNumber && (received === "NaN" || received === "string")) {
    return "Enter a number.";
  }
  return undefined;
}

function describeInvalidFormat(issue: ZodIssueLike): string | undefined {
  switch (issue.format) {
    case "email":
      return "Enter a valid email address.";
    case "url":
      return "Enter a valid URL.";
    case "regex":
      return "Enter a value in the expected format.";
    default:
      return undefined;
  }
}

/**
 * Plain-language copy for Zod's built-in checks, or `undefined` when an issue
 * has no better wording than Zod's own.
 */
export function describeZodIssue(issue: ZodIssueLike): string | undefined {
  switch (issue.code) {
    case "too_small":
      return describeTooSmall(issue);
    case "too_big":
      return describeTooBig(issue);
    case "invalid_type":
      return describeInvalidType(issue);
    case "invalid_format":
      return describeInvalidFormat(issue);
    case "invalid_value":
      return "Select one of the available options.";
    case "not_multiple_of": {
      const divisor = toFiniteNumber(issue.divisor);
      return divisor === undefined
        ? undefined
        : `Enter a multiple of ${divisor}.`;
    }
    case "invalid_union":
    case "invalid_key":
    case "invalid_element":
    case "unrecognized_keys":
    case "custom":
      return undefined;
    default:
      return undefined;
  }
}

/** Recovers the issue fields from a default message that lost them, as in `z.flattenError` output. */
function inferIssueFromDefaultMessage(message: string): ZodIssueLike {
  const sized =
    /^Too (small|big): expected (\w+) to (?:have|be) (>=|>|<=|<)(-?[\d.]+)/.exec(
      message,
    );
  if (sized) {
    const [, size, origin, comparator, bound] = sized;
    const isInclusive = comparator === ">=" || comparator === "<=";
    return size === "small"
      ? { code: "too_small", origin, minimum: bound, inclusive: isInclusive }
      : { code: "too_big", origin, maximum: bound, inclusive: isInclusive };
  }
  const invalidType = /^Invalid input: expected (\w+), received \w+$/.exec(
    message,
  );
  if (invalidType) {
    return { code: "invalid_type", expected: invalidType[1], message };
  }
  return {};
}

/**
 * The message to show for one Zod issue: schema-authored copy as written,
 * Zod's built-in English replaced with plain language.
 */
function formatZodIssueMessage(issue: ZodIssueLike): string {
  const message = typeof issue.message === "string" ? issue.message.trim() : "";
  if (message && !ZOD_DEFAULT_MESSAGE.test(message)) return message;

  const describable =
    issue.code === undefined && message
      ? inferIssueFromDefaultMessage(message)
      : issue;
  return describeZodIssue(describable) ?? GENERIC_INVALID_MESSAGE;
}

const normalizePath = (path: unknown): Array<string | number> =>
  Array.isArray(path)
    ? path.filter(
        (part): part is string | number =>
          (typeof part === "string" && part.length > 0) ||
          typeof part === "number",
      )
    : [];

const countLiteralMismatches = (branch: ZodIssueLike[]) =>
  branch.filter((issue) => issue.code === "invalid_value").length;

const isCloserBranch = (branch: ZodIssueLike[], closest: ZodIssueLike[]) => {
  const literalMismatchDelta =
    countLiteralMismatches(branch) - countLiteralMismatches(closest);
  return literalMismatchDelta === 0
    ? branch.length < closest.length
    : literalMismatchDelta < 0;
};

/**
 * A union reports one issue list per branch. Only the branch the input most
 * nearly matched describes the fix: the one whose literals (such as a `type`
 * discriminator) match, then the one with the fewest issues.
 */
function expandUnionIssue(issue: ZodIssueLike): ZodIssueLike[] {
  if (issue.code !== "invalid_union" || !Array.isArray(issue.errors)) {
    return [issue];
  }
  const branches = issue.errors.filter(
    (branch): branch is ZodIssueLike[] =>
      Array.isArray(branch) && branch.length > 0 && branch.every(isRecord),
  );
  if (branches.length === 0) return [issue];

  const closestBranch = branches.reduce((closest, branch) =>
    isCloserBranch(branch, closest) ? branch : closest,
  );
  const unionPath = normalizePath(issue.path);
  return closestBranch.flatMap((branchIssue) =>
    expandUnionIssue({
      ...branchIssue,
      path: [...unionPath, ...normalizePath(branchIssue.path)],
    }),
  );
}

const toValidationIssue = (issue: ZodIssueLike): ValidationIssue => ({
  path: normalizePath(issue.path),
  message: formatZodIssueMessage(issue),
});

/**
 * Zod 4 serializes `ZodError.message` as a JSON array of issues, and tRPC
 * forwards it as the error message, sometimes behind a prefix such as
 * `Invalid input, [...]`.
 */
function parseIssueList(message: string): ZodIssueLike[] | null {
  const start = message.indexOf("[");
  if (start === -1) return null;
  try {
    const parsed: unknown = JSON.parse(message.slice(start));
    if (!Array.isArray(parsed) || parsed.length === 0) return null;
    const isIssueList = parsed.every(
      (item) => isRecord(item) && typeof item.message === "string",
    );
    return isIssueList ? (parsed as ZodIssueLike[]) : null;
  } catch {
    return null;
  }
}

/** The tRPC `errorFormatter` attaches `z.flattenError(cause)` as `data.zodError`. */
function parseFlattenedZodError(zodError: unknown): ZodIssueLike[] | null {
  if (!isRecord(zodError)) return null;
  const issues: ZodIssueLike[] = [];

  if (isRecord(zodError.fieldErrors)) {
    for (const [field, messages] of Object.entries(zodError.fieldErrors)) {
      if (!Array.isArray(messages)) continue;
      for (const message of messages) {
        if (typeof message === "string" && message.trim().length > 0) {
          issues.push({ path: [field], message });
        }
      }
    }
  }
  if (Array.isArray(zodError.formErrors)) {
    for (const message of zodError.formErrors) {
      if (typeof message === "string" && message.trim().length > 0) {
        issues.push({ path: [], message });
      }
    }
  }

  return issues.length > 0 ? issues : null;
}

const isZodError = (
  error: unknown,
): error is Error & { issues: ZodIssueLike[] } =>
  error instanceof Error &&
  error.name === "ZodError" &&
  "issues" in error &&
  Array.isArray(error.issues);

function getRawIssues(error: unknown): ZodIssueLike[] | null {
  if (isZodError(error)) return error.issues.filter(isRecord);
  if (!(error instanceof Error)) return null;

  const fromMessage = parseIssueList(error.message);
  if (fromMessage) return fromMessage;
  if (!(error instanceof TRPCClientError)) return null;

  const zodError = (error.data as { zodError?: unknown } | undefined)?.zodError;
  return parseFlattenedZodError(zodError);
}

/**
 * Readable validation issues from a failed request or parse: a tRPC input
 * validation error, a JSON-serialized Zod issue list, or a `ZodError`. Returns
 * `null` for every other failure.
 */
export function getValidationIssues(error: unknown): ValidationIssue[] | null {
  const rawIssues = getRawIssues(error);
  if (!rawIssues || rawIssues.length === 0) return null;
  return rawIssues.flatMap(expandUnionIssue).map(toValidationIssue);
}

/** A sentence-case label for an input path, e.g. `["scoreName"]` → `Score name`. */
export function formatValidationFieldLabel(
  path: ReadonlyArray<string | number>,
): string {
  const words = path
    .filter((part): part is string => typeof part === "string")
    .filter((part) => !/^\d+$/.test(part))
    .flatMap((part) =>
      part
        .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
        .replace(/[_-]+/g, " ")
        .toLowerCase()
        .split(/\s+/),
    )
    .filter((word) => word.length > 0)
    .map((word) => LABEL_ACRONYMS[word] ?? word);

  const label = words.join(" ");
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** `Label: message`, or the bare message when it has no path or already names the field. */
export function formatValidationIssueLine(issue: ValidationIssue): string {
  const label = formatValidationFieldLabel(issue.path);
  if (!label || issue.message.toLowerCase().startsWith(label.toLowerCase())) {
    return issue.message;
  }
  return `${label}: ${issue.message}`;
}

/**
 * True for text that is serialized data rather than prose, such as a raw Zod
 * issue array. Such text is never shown to users.
 */
export function isSerializedData(text: string): boolean {
  const trimmed = text.trim();
  return (
    (trimmed.startsWith("[") && trimmed.endsWith("]")) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}"))
  );
}
