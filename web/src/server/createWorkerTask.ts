import { existsSync } from "node:fs";
import path from "node:path";

import { logger } from "@langfuse/shared/src/server";
import Piscina from "piscina";

// Each task type owns a lazy, single-thread pool so a long-running task
// cannot occupy another type's admission slot.
export function createWorkerTask<Request, Result>(
  filename: string,
  maxQueue: number,
) {
  let pool: Piscina<Request, Result> | undefined;
  return async (
    request: Request,
    options?: Parameters<Piscina<Request, Result>["run"]>[1],
  ): Promise<Result> => {
    if (!pool) {
      pool = new Piscina({
        filename: getWorkerFilename(filename),
        minThreads: 1,
        maxThreads: 1,
        maxQueue,
        atomics: "disabled",
      });
      pool.on("error", (error) => {
        logger.error(`Worker pool error: ${filename}`, error);
      });
    }
    return pool.run(request, options);
  };
}

function getWorkerFilename(filename: string) {
  const serverEntry = process.argv[1];
  const candidates = [
    ...(serverEntry
      ? [path.join(path.dirname(path.resolve(serverEntry)), filename)]
      : []),
    path.join(process.cwd(), "web", filename),
    path.join(process.cwd(), ".next", "standalone", "web", filename),
  ];
  const resolved = candidates.find((candidate) => existsSync(candidate));
  if (!resolved) {
    throw new Error(
      `Worker artifact ${filename} is missing; run the web build`,
    );
  }
  return resolved;
}
