import { existsSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { eeLicenseKey } from "./config/license.ts";
import {
  AGENTS,
  commonOptions,
  parseFlags,
  parseRunFlags,
  Tier,
} from "./config/flags.ts";
import {
  baseUrl,
  loadTarget,
  projectKeys,
  projectSlug,
  TELEMETRY_PROJECT,
  targetFile,
} from "./config/targets.ts";
import {
  dataProjectName,
  listExperimentIds,
  loadExperiment,
} from "./experiment/registry.ts";
import { listMcpTools, toolsHash } from "./mcp.ts";
import { paths } from "./paths.ts";
import { compareRuns } from "./report/compare.ts";
import { writeSummary } from "./report/summarize.ts";
import { agents } from "./runner/agents/index.ts";
import { cliVersion, run } from "./runner/run.ts";
import { readFixture } from "./seed/manifest.ts";
import { PublicApi } from "./seed/public-api.ts";
import { projectCreationMode } from "./seed/project.ts";
import { seed } from "./seed/seed.ts";
import { countsMatch, describeCounts, liveCounts } from "./seed/verify.ts";
import { compose, composeOrThrow } from "./stack.ts";

const log = (msg: string) => console.log(msg);

const HELP = `mcp-bench: benchmark agents answering questions through the Langfuse MCP server

Usage: pnpm --filter @repo/mcp-bench cli <command> [flags]

Commands:
  up       Start the local Langfuse stack (demo login and project, telemetry project)
           and seed every experiment, ready for \`run\`
           --langfuse release|build (default release), --port 3100, --image-tag 4,
           --tier tiny (seeded tier), --no-seed
  down     Stop the local stack (--volumes also deletes its data)
  reset    Delete the local stack's data, then do what \`up\` does (same flags)
  status   Show the target, its health and whether each experiment is seeded
  seed     Seed an experiment's data project (created if missing)
           --tier tiny|small|medium|full, --anchor <iso>, --force, --timeout-s 900
  run      Run the benchmark (fresh agent session per question, MCP only)
           --agent ${AGENTS.join("|")}, --model, --repeats 3, --timeout-s 600, --max-turns 40,
           --concurrency 1, --question <id> (repeatable), --runner docker|host,
           --resume <run dir or id>, --no-telemetry, --skip-verify, --langfuse-commit <sha>
  report   Rebuild and print the summary of a run: report <run dir or id>
  compare  Compare two runs: compare <base> <head> [--max-cost-increase 0.15] [--max-accuracy-drop 0]
  doctor   Check keys, seeded data, MCP tools/list and agent CLIs

Common flags: --target local (or .mcp-bench/targets/<name>.env), --experiment tau2-support
Experiments: ${listExperimentIds().join(", ") || "(none)"}
`;

/** The stack's data is gone: drop its keys and seed fixtures too. */
function forgetLocalStack(): void {
  rmSync(join(paths.fixtures, "local"), { recursive: true, force: true });
  rmSync(targetFile("local"), { force: true });
}

function resolveRunDir(arg: string | undefined): string {
  if (!arg) throw new Error("Missing run directory or id");
  if (existsSync(arg)) return arg;
  const inResults = join(paths.results, arg);
  if (existsSync(inResults)) return inResults;
  throw new Error(`No run at ${arg} or ${inResults}`);
}

async function main(argv: string[]): Promise<number> {
  const [command, ...rest] = argv;
  if (
    !command ||
    command === "help" ||
    command === "--help" ||
    command === "-h"
  ) {
    console.log(HELP);
    return 0;
  }

  switch (command) {
    case "up":
      return upAndSeed(rest, { reset: false });
    case "down": {
      const { values } = parseFlags(rest, {
        volumes: { type: "boolean", default: false },
      });
      await composeOrThrow(["down", ...(values.volumes ? ["--volumes"] : [])]);
      if (values.volumes) forgetLocalStack();
      return 0;
    }
    case "reset":
      return upAndSeed(rest, { reset: true });
    case "status": {
      const { values } = parseFlags(rest, commonOptions);
      const target = loadTarget(values.target);
      log(
        `Target ${target.name}: ${target.host}${target.commit ? ` (commit ${target.commit})` : ""}`,
      );
      for (const id of listExperimentIds()) {
        const { experiment } = await loadExperiment(id);
        const slug = projectSlug(dataProjectName(experiment));
        if (!target.projects[slug]) {
          log(
            `  ${id}: data project ${dataProjectName(experiment)} not created yet (seed creates it)`,
          );
          continue;
        }
        const api = new PublicApi(
          baseUrl(target),
          projectKeys(target, dataProjectName(experiment)),
        );
        const health = await api.health().catch((e) => ({
          status: `unreachable (${String(e).slice(0, 80)})`,
        }));
        const fixture = readFixture(target.name, id);
        if (!fixture) {
          log(`  ${id}: not seeded (Langfuse ${health.status})`);
          continue;
        }
        const live = await liveCounts(api, {
          fromMs: Date.parse(fixture.window.from),
          toMs: Date.parse(fixture.window.to),
        }).catch(() => undefined);
        log(
          `  ${id}: tier ${fixture.tier}, cohort ${fixture.cohortHash}, anchor ${fixture.anchor}\n` +
            `    fixture ${describeCounts(fixture.counts)}\n` +
            `    live    ${live ? describeCounts(live) : "unavailable"} ${live && countsMatch(fixture.counts, live) ? "(match)" : "(MISMATCH)"}`,
        );
      }
      return 0;
    }
    case "seed": {
      const { values } = parseFlags(rest, {
        ...commonOptions,
        anchor: { type: "string" },
        force: { type: "boolean", default: false },
        "timeout-s": { type: "string", default: "900" },
      });
      await seed({
        target: values.target,
        experiment: values.experiment,
        tier: Tier.parse(values.tier),
        anchor: values.anchor,
        force: values.force,
        timeoutS: Number(values["timeout-s"]),
        log,
      });
      return 0;
    }
    case "run": {
      await run(parseRunFlags(rest), log);
      return 0;
    }
    case "report": {
      const { positionals } = parseFlags(rest, {});
      const dir = resolveRunDir(positionals[0]);
      writeSummary(dir);
      console.log(readFileSync(join(dir, "summary.md"), "utf8"));
      return 0;
    }
    case "compare": {
      const { values, positionals } = parseFlags(rest, {
        "max-cost-increase": { type: "string", default: "0.15" },
        "max-accuracy-drop": { type: "string", default: "0" },
      });
      const result = compareRuns(
        resolveRunDir(positionals[0]),
        resolveRunDir(positionals[1]),
        {
          maxCostIncrease: Number(values["max-cost-increase"]),
          maxAccuracyDrop: Number(values["max-accuracy-drop"]),
        },
      );
      console.log(result.markdown);
      return result.regressions.length ? 1 : 0;
    }
    case "doctor":
      return doctor(rest);
    default:
      console.error(`Unknown command "${command}".\n\n${HELP}`);
      return 2;
  }
}

/**
 * `up` / `reset`: start the local stack (from scratch with `reset`), then seed
 * every experiment's data project, so the stack is ready for `run`.
 */
async function upAndSeed(
  rest: string[],
  opts: { reset: boolean },
): Promise<number> {
  const { values } = parseFlags(rest, {
    langfuse: { type: "string", default: "release" },
    port: { type: "string", default: "3100" },
    "image-tag": { type: "string" },
    tier: { type: "string", default: "tiny" },
    "no-seed": { type: "boolean", default: false },
  });
  const mode = z.enum(["release", "build"]).parse(values.langfuse);
  const tier = Tier.parse(values.tier);
  if (opts.reset) {
    await composeOrThrow(["down", "--volumes"]);
    forgetLocalStack();
  }
  const { up } = await import("../stack/bootstrap.ts");
  await up({
    build: mode === "build",
    port: Number(values.port),
    imageTag: values["image-tag"],
    log,
  });
  if (values["no-seed"]) return 0;
  const seeded: string[] = [];
  for (const id of listExperimentIds()) {
    const { experiment } = await loadExperiment(id);
    seeded.push(`${dataProjectName(experiment)} (${tier} seeded)`);
    await seed({
      target: "local",
      experiment: id,
      tier,
      force: false,
      timeoutS: 900,
      log,
    });
  }
  const target = loadTarget("local");
  log(
    [
      "",
      `Ready. Langfuse UI: ${target.host} (login demo@langfuse.com / password, org Seed Org)`,
      `Projects: llm-app, mcp-bench-telemetry, ${seeded.join(", ")}`,
      "Next: pnpm --filter @repo/mcp-bench run run:smoke -- --runner host",
    ].join("\n"),
  );
  return 0;
}

async function doctor(rest: string[]): Promise<number> {
  const { values } = parseFlags(rest, {
    ...commonOptions,
    agent: { type: "string" },
  });
  let failures = 0;
  const check = (ok: boolean, label: string, detail = "") => {
    if (!ok) failures++;
    log(`${ok ? "✓" : "✗"} ${label}${detail ? ` — ${detail}` : ""}`);
  };

  let target;
  try {
    target = loadTarget(values.target);
    check(true, `target ${target.name}`, target.host);
    const mode = projectCreationMode(target);
    log(
      `  project creation: ${
        mode === "org-key"
          ? "organization API key, no restarts"
          : mode === "headless-init"
            ? `headless init, restarts langfuse-web per new project (${eeLicenseKey() ? "licence key found but no organization key yet: rerun `up`" : "no LANGFUSE_EE_LICENSE_KEY in the shell or .mcp-bench/.env"})`
            : "manual (add project keys to the target file, or an organization API key)"
      }`,
    );
  } catch (err) {
    check(
      false,
      `target ${values.target}`,
      String(err instanceof Error ? err.message : err),
    );
    return 1;
  }
  const { experiment } = await loadExperiment(values.experiment);
  for (const project of [TELEMETRY_PROJECT, dataProjectName(experiment)]) {
    try {
      const keys = projectKeys(target, project);
      const p = await new PublicApi(baseUrl(target), keys).project();
      check(true, `keys for ${project}`, `project ${p.name} (${p.id})`);
    } catch (err) {
      check(
        false,
        `keys for ${project}`,
        String(err instanceof Error ? err.message : err).slice(0, 200),
      );
    }
  }
  const fixture = readFixture(target.name, experiment.id);
  if (!fixture) {
    check(
      false,
      "seed fixture",
      "not seeded; run `pnpm --filter @repo/mcp-bench cli seed`",
    );
  } else {
    try {
      const api = new PublicApi(
        baseUrl(target),
        projectKeys(target, dataProjectName(experiment)),
      );
      const live = await liveCounts(api, {
        fromMs: Date.parse(fixture.window.from),
        toMs: Date.parse(fixture.window.to),
      });
      check(
        countsMatch(fixture.counts, live),
        `seed ${fixture.tier} matches live data`,
        `fixture ${describeCounts(fixture.counts)}; live ${describeCounts(live)}`,
      );
    } catch (err) {
      check(false, "live counts", String(err).slice(0, 200));
    }
  }
  try {
    const tools = await listMcpTools(
      baseUrl(target),
      projectKeys(target, dataProjectName(experiment)),
    );
    check(
      tools.length > 0,
      "MCP tools/list",
      `${tools.length} tools, hash ${toolsHash(tools)}`,
    );
  } catch (err) {
    check(false, "MCP tools/list", String(err).slice(0, 200));
  }
  const which = values.agent ? [z.enum(AGENTS).parse(values.agent)] : AGENTS;
  for (const id of which) {
    const adapter = agents[id];
    try {
      const version = await cliVersion(adapter);
      const auth = await adapter.authStatus();
      check(auth.ok, `${id} CLI`, `${version}; ${auth.detail}`);
    } catch (err) {
      check(
        false,
        `${id} CLI`,
        String(err instanceof Error ? err.message : err),
      );
    }
  }
  log(failures ? `${failures} check(s) failed.` : "All checks passed.");
  return failures ? 1 : 0;
}

// `pnpm run <script> -- <flags>` passes the `--` through; it carries no meaning here.
main(process.argv.slice(2).filter((arg) => arg !== "--")).then(
  (code) => process.exit(code),
  (err) => {
    console.error(err instanceof Error ? err.message : err);
    process.exit(1);
  },
);
