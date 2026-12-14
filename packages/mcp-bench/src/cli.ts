import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseArgs, type ParseArgsConfig } from "node:util";
import { bench, listJobs } from "./bench/bench.ts";
import { startViewer, stopViewer } from "./bench/harbor.ts";
import { listExperimentIds, loadExperiment } from "./experiment/registry.ts";
import { Tier } from "./experiment/types.ts";
import { paths } from "./paths.ts";
import { gate, reportJob } from "./report.ts";
import { ensureSeeded, seededProjectName } from "./seed/seed.ts";
import { down, up } from "./stack.ts";
import { loadTarget } from "./target.ts";

const log = (msg: string) => console.log(msg);

const HELP = `mcp-bench: benchmark agents answering questions through the Langfuse MCP server, run by Harbor

Usage: pnpm --filter @repo/mcp-bench run <command> -- [flags]

  up      Start the local Langfuse stack and the Harbor viewer, and make sure
          every experiment has a seeded project per tier
          --build (web and worker from this checkout), --image-tag 4 (released
          version), --fresh (delete the stack's data first), --tier tiny
          (repeatable), --no-seed, --no-view, --port 3100, --view-port 8080.
          Halo uses ANTHROPIC_AUTH_TOKEN or ANTHROPIC_API_KEY, ANTHROPIC_BASE_URL
          and MCP_BENCH_HALO_MODEL from the shell running up
  down    Stop the stack and the viewer; --volumes also deletes the data
  seed    seed [<experiment>...]: seed more tiers of the given experiments
          (default: all), one project each, named <dataProject>-<tier>:
          --tier small --tier medium (tiny|small|medium|full)
  bench   bench <experiment> --job <name>: run the experiment's questions with
          Harbor against the tier's seeded project (seeded first when missing).
          Without an experiment or a job, bench lists them and runs nothing.
          --job is repeatable (a config in harbor/jobs/ or a path), --question <id>
          (repeatable), --samples <n>, --concurrency <n>, --tier tiny,
          --no-telemetry, --dry-run, extra \`harbor run\` flags after a second \`--\`
  report  Summarize a job: report <job>; compare with --base <job> and exit 1 on
          a regression (--max-accuracy-drop 0, --max-cost-increase 0.15)

seed and bench also take --target local (.mcp-bench/targets/<name>.env).
Experiments: ${listExperimentIds().join(", ") || "(none)"}
`;

type Options = NonNullable<ParseArgsConfig["options"]>;

function flags<O extends Options>(argv: string[], options: O) {
  return parseArgs({ args: argv, options, allowPositionals: true });
}

const targetOptions = {
  target: { type: "string", default: "local" },
  tier: { type: "string", default: "tiny" },
} satisfies Options;

/** The experiments named on the command line, checked against experiments/. */
function experimentIds(positionals: string[]): string[] {
  const known = listExperimentIds();
  const unknown = positionals.filter((id) => !known.includes(id));
  if (unknown.length > 0) {
    throw new Error(
      `Unknown experiment(s): ${unknown.join(", ")}. Available: ${known.join(", ") || "(none)"}`,
    );
  }
  return positionals.length > 0 ? positionals : known;
}

function jobDir(arg: string | undefined): string {
  if (!arg) throw new Error("Missing Harbor job directory or name");
  if (existsSync(arg)) return arg;
  const inJobs = join(paths.jobs, arg);
  if (existsSync(inJobs)) return inJobs;
  throw new Error(`No Harbor job at ${arg} or ${inJobs}`);
}

const table = (rows: [string, string][]) => {
  const width = Math.max(...rows.map(([name]) => name.length));
  return rows.map(([name, text]) => `  ${name.padEnd(width)}  ${text}`);
};

/** What bench needs but was not given: the experiments, the jobs, or both. */
async function printBenchOptions(given: {
  experiment: string | undefined;
  jobs: string[];
}) {
  const lines: string[] = [];
  if (given.experiment === undefined) {
    const experiments = await Promise.all(
      listExperimentIds().map(loadExperiment),
    );
    lines.push(
      "Pick an experiment: bench -- <experiment>. Available experiments:",
      "",
      ...table(
        experiments.map((e) => [
          e.id,
          // First sentence only; the full description is in experiment.ts.
          `${e.description.split(/(?<=\.)\s/)[0]} (${e.questions.length} questions)`,
        ]),
      ),
      "",
    );
  } else {
    experimentIds([given.experiment]);
  }
  if (given.jobs.length === 0) {
    lines.push(
      "Pick a job: --job <name> (repeatable). Available jobs:",
      "",
      ...table(
        listJobs().map((j) => [
          j.name,
          j.models.length > 0
            ? `${j.description} (${j.models.join(", ")})`
            : j.description,
        ]),
      ),
      "",
    );
  }
  const example = listExperimentIds()[0] ?? "<experiment>";
  lines.push(
    `Example: ANTHROPIC_API_KEY=... pnpm --filter @repo/mcp-bench run bench -- ${given.experiment ?? example} --job ${given.jobs[0] ?? "claude-code"}`,
  );
  log(lines.join("\n"));
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  // A second `--` separates flags for `harbor run`.
  const split = rest.indexOf("--");
  const own = split === -1 ? rest : rest.slice(0, split);
  if (
    !command ||
    ["help", "--help", "-h"].includes(command) ||
    own.includes("--help")
  ) {
    console.log(HELP);
    return 0;
  }
  switch (command) {
    case "up": {
      const { values } = flags(rest, {
        build: { type: "boolean", default: false },
        "image-tag": { type: "string" },
        fresh: { type: "boolean", default: false },
        tier: { type: "string", multiple: true },
        "no-seed": { type: "boolean", default: false },
        "no-view": { type: "boolean", default: false },
        port: { type: "string", default: "3100" },
        "view-port": { type: "string", default: "8080" },
      });
      const tiers = (
        values.tier !== undefined && values.tier.length > 0
          ? values.tier
          : ["tiny"]
      ).map((t) => Tier.parse(t));
      if (values.fresh) await down({ volumes: true });
      const target = await up({
        build: values.build,
        imageTag: values["image-tag"],
        port: Number(values.port),
        log,
      });
      if (!values["no-view"])
        await startViewer(Number(values["view-port"]), log);
      const seeded: string[] = [];
      if (!values["no-seed"]) {
        for (const id of listExperimentIds()) {
          const experiment = await loadExperiment(id);
          for (const tier of tiers) {
            await ensureSeeded({ target, experiment, tier, log });
            seeded.push(seededProjectName(experiment, tier));
          }
        }
      }
      log(
        [
          "",
          `Ready. Langfuse: ${target.host}`,
          `Projects: mcp-bench-telemetry (bench results)${seeded.map((s) => `, ${s}`).join("")}`,
          ...(values["no-view"]
            ? []
            : [`Harbor viewer: http://localhost:${values["view-port"]}`]),
          "Next: pnpm --filter @repo/mcp-bench run bench:check (no model key needed)",
        ].join("\n"),
      );
      return 0;
    }
    case "down": {
      const { values } = flags(rest, {
        volumes: { type: "boolean", default: false },
      });
      await stopViewer();
      await down({ volumes: values.volumes });
      return 0;
    }
    case "seed": {
      const { values, positionals } = flags(rest, {
        ...targetOptions,
        tier: { type: "string", multiple: true },
      });
      const target = loadTarget(values.target);
      const tiers = (
        values.tier !== undefined && values.tier.length > 0
          ? values.tier
          : ["tiny"]
      ).map((t) => Tier.parse(t));
      for (const id of experimentIds(positionals)) {
        const experiment = await loadExperiment(id);
        for (const tier of tiers) {
          await ensureSeeded({ target, experiment, tier, log });
        }
      }
      return 0;
    }
    case "bench": {
      const { values, positionals } = flags(own, {
        ...targetOptions,
        job: { type: "string", multiple: true },
        question: { type: "string", multiple: true },
        samples: { type: "string" },
        concurrency: { type: "string" },
        "no-telemetry": { type: "boolean", default: false },
        "dry-run": { type: "boolean", default: false },
      });
      // Without an experiment or a job, list the options and run nothing.
      const jobs = values.job ?? [];
      if (positionals.length !== 1 || jobs.length === 0) {
        if (positionals.length > 1) {
          throw new Error("bench runs one experiment: bench <experiment>.");
        }
        await printBenchOptions({
          experiment: positionals[0],
          jobs,
        });
        return 0;
      }
      const [experiment] = experimentIds(positionals);
      await bench({
        target: values.target,
        experiment: experiment!,
        tier: Tier.parse(values.tier),
        jobs,
        questions: values.question ?? [],
        samples: values.samples ? Number(values.samples) : undefined,
        concurrency: values.concurrency
          ? Number(values.concurrency)
          : undefined,
        telemetry: !values["no-telemetry"],
        dryRun: values["dry-run"],
        harborArgs: split === -1 ? [] : rest.slice(split + 1),
        log,
      });
      return 0;
    }
    case "report": {
      const { values, positionals } = flags(rest, {
        base: { type: "string" },
        "max-accuracy-drop": { type: "string", default: "0" },
        "max-cost-increase": { type: "string", default: "0.15" },
      });
      const head = jobDir(positionals[0]);
      if (!values.base) {
        log(reportJob(head));
        return 0;
      }
      const result = gate(jobDir(values.base), head, {
        maxAccuracyDrop: Number(values["max-accuracy-drop"]),
        maxCostIncrease: Number(values["max-cost-increase"]),
      });
      log(result.markdown);
      return result.regressions.length > 0 ? 1 : 0;
    }
    default:
      console.error(`Unknown command "${command}".\n\n${HELP}`);
      return 2;
  }
}

// `pnpm run <script> -- <flags>` passes its `--` through, after any arguments
// the script itself sets, so the first `--` is pnpm's. A second `--` is
// bench's separator for `harbor run` flags.
const args = process.argv.slice(2);
const pnpmSeparator = args.indexOf("--");
if (pnpmSeparator !== -1) args.splice(pnpmSeparator, 1);
main(args).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
