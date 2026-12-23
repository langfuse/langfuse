import { stripTypeScriptTypes } from "node:module";
import * as vm from "node:vm";
import { env } from "../../env";
import {
  CodeEvalDispatcherError,
  CodeEvalDispatcherErrorCodes,
  parseDispatchResult,
  withCodeEvalDocs,
  type CodeEvalDispatcher,
  type DispatchInput,
  type DispatchResult,
} from "./codeEvalDispatcherTypes";

const SCRIPT_TIMEOUT_MESSAGE = "Script execution timed out";
const VM_SCRIPT_TIMEOUT_CODE = "ERR_SCRIPT_EXECUTION_TIMEOUT";
// Async evaluate() calls settle through this host timer. The symbol is not in
// the vm context, so evaluator code cannot throw an error that carries it.
const HOST_SCRIPT_TIMEOUT = Symbol("hostScriptTimeout");

export class LocalCodeEvalDispatcher implements CodeEvalDispatcher {
  public readonly name = "insecure-local";
  private readonly timeoutMs: number;

  constructor(params?: { timeoutMs?: number }) {
    this.timeoutMs =
      params?.timeoutMs ?? env.LANGFUSE_CODE_EVAL_LOCAL_TIMEOUT_MS;
  }

  async dispatch(input: DispatchInput): Promise<DispatchResult> {
    if (input.runtime.language !== "TYPESCRIPT") {
      throw new CodeEvalDispatcherError(
        "Local code eval dispatcher only supports TypeScript/JavaScript evaluators",
        { code: CodeEvalDispatcherErrorCodes.UNSUPPORTED_RUNTIME },
      );
    }

    let source: string;
    try {
      source = stripTypeScriptTypes(input.code.source, { mode: "strip" });
    } catch (error) {
      throw new CodeEvalDispatcherError(
        `Failed to strip TypeScript syntax: ${withCodeEvalDocs(formatError(error))}`,
        { code: CodeEvalDispatcherErrorCodes.INVALID_SOURCE, cause: error },
      );
    }

    const context = vm.createContext({
      payload: input.payload,
      console,
      setTimeout,
      clearTimeout,
      setInterval,
      clearInterval,
      queueMicrotask,
      structuredClone,
      TextEncoder,
      TextDecoder,
      URL,
      URLSearchParams,
    });
    try {
      vm.runInContext(
        `${source}

if (typeof evaluate !== "function") {
  throw new Error("Evaluator source must define evaluate(ctx)");
}`,
        context,
        { timeout: this.timeoutMs },
      );
    } catch (error) {
      const message = formatError(error);
      if (isVmScriptTimeout(error)) {
        throw new CodeEvalDispatcherError(message, {
          code: CodeEvalDispatcherErrorCodes.TIMEOUT,
          cause: error,
          retryable: false,
        });
      }

      throw new CodeEvalDispatcherError(
        `Failed to prepare evaluator source: ${message}`,
        { code: CodeEvalDispatcherErrorCodes.INVALID_SOURCE, cause: error },
      );
    }

    let result: unknown;
    let timeoutId: ReturnType<typeof setTimeout> | undefined;
    try {
      const evaluatorResult = vm.runInContext("evaluate(payload)", context, {
        timeout: this.timeoutMs,
      });

      result = await Promise.race([
        evaluatorResult,
        new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => {
            const error = new Error(
              `${SCRIPT_TIMEOUT_MESSAGE} after ${this.timeoutMs}ms`,
            );
            Object.defineProperty(error, HOST_SCRIPT_TIMEOUT, { value: true });
            reject(error);
          }, this.timeoutMs);
        }),
      ]);
    } catch (error) {
      const message = formatError(error);
      throw new CodeEvalDispatcherError(message, {
        code:
          isVmScriptTimeout(error) || isHostScriptTimeout(error)
            ? CodeEvalDispatcherErrorCodes.TIMEOUT
            : CodeEvalDispatcherErrorCodes.USER_CODE_ERROR,
        cause: error,
        retryable: false,
      });
    } finally {
      if (timeoutId) clearTimeout(timeoutId);
    }

    return parseDispatchResult(result);
  }
}

// Structural checks instead of `instanceof Error`: evaluator errors originate
// in the vm realm, so they fail host-realm instanceof checks.
function isVmScriptTimeout(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === VM_SCRIPT_TIMEOUT_CODE
  );
}

function isHostScriptTimeout(error: unknown): boolean {
  return (
    typeof error === "object" && error !== null && HOST_SCRIPT_TIMEOUT in error
  );
}

function formatError(error: unknown): string {
  if (typeof error === "object" && error !== null) {
    const name =
      "name" in error && typeof error.name === "string"
        ? error.name
        : undefined;
    const message =
      "message" in error && typeof error.message === "string"
        ? error.message
        : undefined;

    if (message) {
      // "Error" carries no signal; other names (TypeError, RangeError, custom
      // classes) tell the evaluator author what went wrong.
      return name && name !== "Error" ? `${name}: ${message}` : message;
    }
    if (name) return name;
  }

  return String(error);
}
