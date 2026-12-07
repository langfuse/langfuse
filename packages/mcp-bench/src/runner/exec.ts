import { spawn } from "node:child_process";
import type {
  AgentAdapter,
  AgentTrace,
  CommandSpec,
  TimedEvent,
} from "./agents/types.ts";

export interface ExecResult {
  events: TimedEvent[];
  stderr: string;
  exitCode: number | null;
  startedAt: number;
  endedAt: number;
  stopReason: "exited" | "timeout" | "max_turns";
  trace: AgentTrace;
}

/**
 * Run one agent CLI invocation, stamping each stdout JSON line with its
 * arrival time. Stops the process on timeout or once it exceeds `maxTurns`.
 */
export function execAgent(opts: {
  adapter: AgentAdapter;
  spec: CommandSpec;
  cwd: string;
  timeoutMs: number;
  maxTurns: number;
}): Promise<ExecResult> {
  const { adapter, spec } = opts;
  return new Promise((resolve, reject) => {
    const startedAt = Date.now();
    const child = spawn(spec.cmd, spec.args, {
      cwd: opts.cwd,
      env: { ...process.env, ...spec.env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    const events: TimedEvent[] = [];
    let stderr = "";
    let buffer = "";
    let stopReason: ExecResult["stopReason"] = "exited";
    let sinceCheck = 0;

    const stop = (reason: ExecResult["stopReason"]) => {
      if (stopReason !== "exited") return;
      stopReason = reason;
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 5000).unref();
    };
    const timer = setTimeout(() => stop("timeout"), opts.timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        try {
          events.push({ t: Date.now(), data: JSON.parse(line) });
        } catch {
          events.push({ t: Date.now(), data: { type: "non_json", line } });
        }
        if (++sinceCheck >= 5) {
          sinceCheck = 0;
          const partial = adapter.parse(events, startedAt, Date.now());
          if (partial.turns.length > opts.maxTurns) stop("max_turns");
        }
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      if (stderr.length < 200_000) stderr += chunk;
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      reject(new Error(`Failed to start ${spec.cmd}: ${err.message}`));
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      if (buffer.trim()) {
        try {
          events.push({ t: Date.now(), data: JSON.parse(buffer.trim()) });
        } catch {
          events.push({
            t: Date.now(),
            data: { type: "non_json", line: buffer.trim() },
          });
        }
      }
      const endedAt = Date.now();
      resolve({
        events,
        stderr,
        exitCode: code,
        startedAt,
        endedAt,
        stopReason,
        trace: adapter.parse(events, startedAt, endedAt),
      });
    });
    if (spec.stdin !== undefined) child.stdin.end(spec.stdin);
    else child.stdin.end();
  });
}
