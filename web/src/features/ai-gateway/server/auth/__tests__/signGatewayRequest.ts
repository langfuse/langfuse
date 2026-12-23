import { createHash } from "node:crypto";

import { signHmacSha256 } from "@/src/server/utils/hmac";

function sha256(value: string) {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function signGatewayAuthorization(input: {
  secret: string;
  credential: string;
  timestamp: number;
  method?: string;
  pathAndQuery?: string;
  body?: string;
  version?: 1 | 2;
}) {
  if (input.version === 1) {
    const message = [
      "gateway-web-v1",
      input.timestamp.toString(),
      sha256(input.credential),
    ].join("\n");
    return `HMAC timestamp=${input.timestamp},signature=${signHmacSha256(message, input.secret)}`;
  }

  const message = [
    "gateway-web-v2",
    input.timestamp.toString(),
    (input.method ?? "POST").toUpperCase(),
    input.pathAndQuery ?? "/api/internal/ai-gateway/v1/resolve",
    sha256(input.credential),
    sha256(input.body ?? ""),
  ].join("\n");
  return `HMAC v=2,timestamp=${input.timestamp},signature=${signHmacSha256(message, input.secret)}`;
}
