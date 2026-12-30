import { createHash, randomUUID } from "node:crypto";
import {
  BaseError,
  LangfuseConflictError,
  ServiceUnavailableError,
} from "@langfuse/shared";
import { redis } from "@langfuse/shared/src/server";
import type { TopicRequestActor } from "@langfuse/shared/topics/server";
import { z } from "zod";

const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
const receiptSeconds = 24 * 60 * 60;
type ReceiptActor = TopicRequestActor & { projectId: string };
type ReceiptAction = "createFacet" | "createMap" | "refreshMap";

function receiptKey(
  actor: ReceiptActor,
  action: ReceiptAction,
  requestId: string,
) {
  // Halo issues a new key per run, and an OAuth connection acts for its user. Keep the user namespace distinct from ordinary keys.
  // Its "halo" label is part of stored receipt keys.
  const owner = actor.userId ? ["halo", actor.userId] : actor.apiKeyId;
  return `topics:request:${digest([actor.projectId, owner, action, requestId])}`;
}

export async function readRefreshReceipt<T>(
  actor: ReceiptActor,
  requestId: string,
  schema: z.ZodType<T>,
) {
  if (!redis)
    throw new ServiceUnavailableError("Topics requests require Redis.");
  const value = await redis.get(receiptKey(actor, "refreshMap", requestId));
  if (!value) return null;
  return (
    z.object({ result: schema.optional() }).parse(JSON.parse(value)).result ??
    null
  );
}

/** A lost response must not start another paid job. Fail closed on an ambiguous outcome. */
export async function withTopicReceipt<T>(
  actor: ReceiptActor,
  action: ReceiptAction,
  input: { requestId: string },
  schema: z.ZodType<T>,
  run: () => Promise<T>,
): Promise<T> {
  if (!redis)
    throw new ServiceUnavailableError("Topics requests require Redis.");
  const key = receiptKey(actor, action, input.requestId);
  const fingerprint = digest(input);
  const claim = JSON.stringify({ fingerprint, owner: randomUUID() });
  const claimed = await redis.set(key, claim, "EX", receiptSeconds, "NX");
  if (!claimed) {
    const value = await redis.get(key);
    if (value) {
      const receipt = z
        .object({ fingerprint: z.string(), result: schema.optional() })
        .parse(JSON.parse(value));
      if (receipt.fingerprint !== fingerprint)
        throw new LangfuseConflictError(
          "This requestId was used with different inputs.",
        );
      if (receipt.result !== undefined) return receipt.result;
    }
    throw new LangfuseConflictError(
      "This request is in progress or its outcome is unknown. Check the project before retrying.",
    );
  }
  let result: T;
  try {
    result = schema.parse(await run());
  } catch (error) {
    // A validation rejection or cooldown is safe to retry. Leave the claim
    // intact if the write may have succeeded but the response was lost.
    if (error instanceof BaseError && error.httpCode < 500) {
      await redis.eval(
        "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('DEL',KEYS[1]) end",
        1,
        key,
        claim,
      );
    }
    throw error;
  }
  await redis.eval(
    "if redis.call('GET',KEYS[1]) == ARGV[1] then return redis.call('SET',KEYS[1],ARGV[2],'KEEPTTL') end",
    1,
    key,
    claim,
    JSON.stringify({ fingerprint, result }),
  );
  return result;
}
