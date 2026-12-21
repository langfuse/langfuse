import { createServer, type Server } from "node:http";
import { type AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { withSignInSsrfGuard } from "@/src/ee/features/multi-tenant-sso/signInSsrfGuard";

vi.hoisted(() => {
  process.env.LANGFUSE_SSO_DISCOVERY_WHITELISTED_HOST = "localhost";
});

const require = createRequire(import.meta.url);
const { openidClient } = require(
  join(dirname(require.resolve("next-auth")), "core/lib/oauth/client.js"),
) as { openidClient: (options: { provider: unknown }) => Promise<Client> };

describe("withSignInSsrfGuard", () => {
  let server: Server;
  let port: number;
  const userinfoHits: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === "/userinfo") userinfoHits.push(req.headers.host ?? "");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify(discoveryDoc(port)));
    });
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve),
    );
    port = (server.address() as AddressInfo).port;
  });

  afterAll(() => {
    server.close();
  });

  it("blocks internal endpoints advertised by an allowed discovery document", async () => {
    const provider = {
      id: "acme.custom",
      type: "oauth",
      wellKnown: `http://localhost:${port}/.well-known/openid-configuration`,
      clientId: "client",
      clientSecret: "secret",
      callbackUrl: "https://langfuse.example/api/auth/callback/acme.custom",
    };

    const unguarded = await openidClient({ provider });
    await unguarded.userinfo("token").catch(() => undefined);
    expect(userinfoHits).toHaveLength(1);

    const guarded = await openidClient({
      provider: withSignInSsrfGuard(provider as never),
    });
    await expect(guarded.userinfo("token")).rejects.toThrow(
      "Blocked IP address detected",
    );
    expect(userinfoHits).toHaveLength(1);
  });
});

function discoveryDoc(port: number) {
  const internal = `http://127.0.0.1:${port}`;
  return {
    issuer: `http://localhost:${port}`,
    authorization_endpoint: `http://localhost:${port}/authorize`,
    token_endpoint: `${internal}/token`,
    jwks_uri: `${internal}/jwks`,
    userinfo_endpoint: `${internal}/userinfo`,
  };
}

type Client = { userinfo: (accessToken: string) => Promise<unknown> };
