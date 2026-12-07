import { createHash } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fetchWithRetry } from "../../../src/http.ts";
import { ensureDir, paths } from "../../../src/paths.ts";
import { ResultsFile, type Conversation } from "./types.ts";

/**
 * Published result exports of tau2-bench (MIT licence), pinned to one commit
 * and verified by sha256 so every machine seeds byte-identical data.
 * One file per (agent model, domain); the user simulator is gpt-4.1 in all.
 */
export const TAU2_REPO = "sierra-research/tau2-bench";
export const TAU2_COMMIT = "eb922f20204e3ed2e639699c87c6844f294d48e2";
export const TAU2_RESULTS_DIR = "data/tau2/results/final";

export const TAU2_FILES: readonly { name: string; sha256: string }[] = [
  {
    name: "claude-3-7-sonnet-20250219_airline_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "40a2c6a246eab27db5cdefda895fbe7f44be78a23d300817248534aa606d66de",
  },
  {
    name: "claude-3-7-sonnet-20250219_retail_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "ed41dbd18c080154156484e3a0122c095e324a11367a640d88e15956daed7b9d",
  },
  {
    name: "claude-3-7-sonnet-20250219_telecom_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "f49e540896fe91ab8631647f02eb777ef6fed5a6ebec545f43e71d0504e227b2",
  },
  {
    name: "gpt-4.1-2025-04-14_airline_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "31d19e79b8ddc5934a60701f913ff5fefb41dee5e68f7b813c26254ab2e2d5c8",
  },
  {
    name: "gpt-4.1-2025-04-14_retail_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "5fc5b96ada0fe46a463eaed98d1bfed9947fe073bac052290162dae18d71394e",
  },
  {
    name: "gpt-4.1-2025-04-14_telecom_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "8e1793f57a9e216514dbce1f93b44b0592d5904f1c5b97ab711906782107a1f2",
  },
  {
    name: "gpt-4.1-mini-2025-04-14_airline_base_gpt-4.1-2025-04-14_4trials.json",
    sha256: "41788956547a100fb8e34baf159f36dd1f07f0765798a5fdaf917576c5dba9d0",
  },
  {
    name: "gpt-4.1-mini-2025-04-14_retail_base_gpt-4.1-2025-04-14_4trials.json",
    sha256: "6d6badb43b716adca31591b0b40e15fd493b49adddaa8e2c47035bb557549257",
  },
  {
    name: "gpt-4.1-mini-2025-04-14_telecom_base_gpt-4.1-2025-04-14_4trials.json",
    sha256: "04fad1a6fb3ff8804be31c54cf5a993b64868e37683c226e014e7adbf60841d9",
  },
  {
    name: "o4-mini-2025-04-16_airline_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "6a3a354c9bce42b52905af096e9cea6f555548acbb17b567fd403c356df7b4ec",
  },
  {
    name: "o4-mini-2025-04-16_retail_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "7135f38bbbbd46d6babe830574c8623bb276d8fd6da316580b905cf513853f98",
  },
  {
    name: "o4-mini-2025-04-16_telecom_default_gpt-4.1-2025-04-14_4trials.json",
    sha256: "1f46a6f296694bdb3ae203e6b379cdada0b8f17b648a4cf90d6343de1f1fb070",
  },
];

function cacheDir(): string {
  return join(paths.cache, "tau2-support", TAU2_COMMIT);
}

function sha256(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

/** Download missing files into the cache and verify every file's hash. */
async function ensureSourceFiles(
  log: (msg: string) => void,
): Promise<string[]> {
  const dir = ensureDir(cacheDir());
  const out: string[] = [];
  for (const file of TAU2_FILES) {
    const dest = join(dir, file.name);
    if (!existsSync(dest)) {
      const url = `https://raw.githubusercontent.com/${TAU2_REPO}/${TAU2_COMMIT}/${TAU2_RESULTS_DIR}/${file.name}`;
      log(`  downloading ${file.name}`);
      const res = await fetchWithRetry(url, {}, { timeoutMs: 300_000 });
      if (!res.ok) throw new Error(`Download failed (${res.status}): ${url}`);
      const buf = Buffer.from(await res.arrayBuffer());
      const got = sha256(buf);
      if (got !== file.sha256) {
        throw new Error(
          `sha256 mismatch for ${file.name}: expected ${file.sha256}, got ${got}`,
        );
      }
      writeFileSync(`${dest}.tmp`, buf);
      renameSync(`${dest}.tmp`, dest);
    } else {
      const got = sha256(readFileSync(dest));
      if (got !== file.sha256) {
        throw new Error(
          `Cached ${dest} has sha256 ${got}, expected ${file.sha256}. Delete it to re-download.`,
        );
      }
    }
    out.push(dest);
  }
  return out;
}

export function parseResultsFile(name: string, raw: unknown): Conversation[] {
  const parsed = ResultsFile.parse(raw);
  return parsed.simulations.map((sim) => ({
    sim,
    domain: parsed.info.environment_info.domain_name,
    agentModel: parsed.info.agent_info.llm,
    userModel: parsed.info.user_info.llm,
    sourceFile: name,
  }));
}

export async function loadAllConversations(
  log: (msg: string) => void,
): Promise<Conversation[]> {
  const files = await ensureSourceFiles(log);
  const all: Conversation[] = [];
  for (const [i, file] of files.entries()) {
    const name = TAU2_FILES[i]!.name;
    all.push(...parseResultsFile(name, JSON.parse(readFileSync(file, "utf8"))));
  }
  return all;
}
