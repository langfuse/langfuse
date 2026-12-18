import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import path from "node:path";

import { build } from "esbuild";
import Piscina from "piscina";

const outdir = path.resolve(".next", "standalone", "web");

await mkdir(outdir, { recursive: true });

await build({
  absWorkingDir: process.cwd(),
  entryPoints: {
    otelIngestionWorker: "src/server/otel/otelIngestionWorker.ts",
    expandPromptGraph: "../packages/shared/src/domain/expandPromptGraph.ts",
  },
  outdir,
  bundle: true,
  format: "cjs",
  platform: "node",
  target: "node26",
  tsconfig: "tsconfig.json",
  footer: { js: "module.exports = module.exports.default;" },
  sourcemap: false,
});

/** @param {string} filename */
function createPool(filename) {
  return new Piscina({
    filename: path.join(outdir, filename),
    minThreads: 1,
    maxThreads: 1,
    maxQueue: 0,
    atomics: "disabled",
  });
}

const pool = createPool("otelIngestionWorker.js");
try {
  const warmup = await pool.run({ type: "warmup" });
  if (warmup?.kind !== "warmup") {
    throw new Error(
      `Unexpected OTel worker warm-up result: ${JSON.stringify(warmup)}`,
    );
  }

  const startedAt = performance.now();
  const shadow = await pool.run({ type: "shadow", durationMs: 20 });
  if (shadow?.kind !== "shadow") {
    throw new Error(
      `Unexpected OTel worker shadow result: ${JSON.stringify(shadow)}`,
    );
  }
  if (performance.now() - startedAt < 15) {
    throw new Error("OTel worker shadow task returned without sleeping");
  }
} finally {
  await pool.destroy();
}

const promptWorker = createPool("expandPromptGraph.js");
try {
  const child = {
    id: "child",
    name: "child.v1",
    version: 1,
    labels: ["production"],
    type: "text",
    prompt: 'Use "$1" and $&',
  };
  const input = {
    parentPrompt: {
      id: "root",
      name: "root",
      version: 1,
      labels: [],
      prompt: [
        {
          role: "user",
          content:
            "@@@langfusePrompt:name=child.v1|version=1@@@ / @@@langfusePrompt:name=child.v1|label=production@@@",
        },
      ],
    },
    promptsByFetchKey: new Map([["child.v1|version|1", child]]),
    tagsByPromptId: new Map([
      ["root", [{ name: child.name, type: "version", version: 1 }]],
      ["child", []],
    ]),
  };
  const result = await promptWorker.run(input);
  assert.deepEqual(result.resolvedPrompt, [
    { role: "user", content: `${child.prompt} / ${child.prompt}` },
  ]);
  assert.deepEqual(result.graph.dependencies.root, [
    { id: child.id, name: child.name, version: child.version },
  ]);

  input.promptsByFetchKey.clear();
  assert.deepEqual(await promptWorker.run(input), {
    conflict: "Prompt dependency not found: child.v1 - version 1",
  });
} finally {
  await promptWorker.destroy();
}

console.log(
  `OTel ingestion and prompt expansion workers built and smoke tested: ${outdir}`,
);
