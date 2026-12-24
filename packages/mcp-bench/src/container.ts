import { parseArgs } from "node:util";
import { verify } from "./verifier/grade.ts";

/**
 * Entry point inside the verifier container (mcp-bench/runtime:local), not
 * for people: `verify` grades one trial.
 */
async function main(argv: string[]): Promise<void> {
  const [command] = argv;
  if (command !== "verify") throw new Error("Usage: container.ts verify");
  const { values } = parseArgs({
    args: argv.slice(1),
    options: {
      expected: { type: "string", default: "/tests/expected.json" },
      "agent-logs": { type: "string", default: "/logs/agent" },
      out: { type: "string", default: "/logs/verifier" },
    },
  });
  return verify({
    expected: values.expected,
    agentLogs: values["agent-logs"],
    out: values.out,
  });
}

main(process.argv.slice(2)).then(
  () => process.exit(0),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
