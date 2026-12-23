/** @vitest-environment node */
import {
  approve,
  authorizationUrl,
  documentClient,
  newMember,
  openConsent,
  toServer,
  tokenClient,
  useOAuthServer,
} from "@/src/__tests__/server/oauth/harness";
import { getIssuer, getMcpResource } from "@/src/features/oauth/server/utils";

vi.mock("@/src/env.mjs", async (importOriginal) =>
  (await import("./mocks")).withOAuthServerEnv(
    await importOriginal<{ env: object }>(),
  ),
);
vi.mock("@/src/server/auth", async () => (await import("./mocks")).authModule);

useOAuthServer();

describe("protocol errors", () => {
  it("sends authorization errors back to a known callback, with state and iss, and never redirects to a client or callback it does not know", async () => {
    await newMember();
    const client = documentClient();
    /** authorizeWith sends an authorization request with some parameters changed; null removes one. */
    const authorizeWith = async (changes: Record<string, string | null>) => {
      const { url } = authorizationUrl(client, {
        scope: "traces:read",
        resource: getMcpResource(),
      });
      for (const [key, value] of Object.entries(changes)) {
        if (value === null) url.searchParams.delete(key);
        else url.searchParams.set(key, value);
      }
      const response = await fetch(toServer(url), { redirect: "manual" });
      const location = response.headers.get("location");
      if (!location) return { status: response.status, back: null };
      // Responses that would carry tokens put errors in the fragment.
      const back = new URL(location);
      if (back.hash) back.search = back.hash.slice(1);
      back.hash = "";
      return { status: response.status, back };
    };

    // RFC 6749 §4.1.2.1: with a valid client and callback, errors go back to it.
    for (const [changes, error] of [
      [
        { code_challenge: null, code_challenge_method: null },
        "invalid_request",
      ],
      [{ code_challenge_method: "plain" }, "invalid_request"],
      [{ response_type: "token" }, "unsupported_response_type"],
      // Only Langfuse's MCP server and AI gateway are resources.
      [{ resource: "https://elsewhere.example/api" }, "invalid_target"],
      [{ resource: `${getIssuer()}/api/public/traces` }, "invalid_target"],
    ] as const) {
      const { back } = await authorizeWith(changes);
      expect(back?.origin + (back?.pathname ?? "")).toBe(client.redirectUri);
      expect(back?.searchParams.get("error")).toBe(error);
      expect(back?.searchParams.get("state")).toBe("state-1");
      expect(back?.searchParams.get("iss")).toBe(getIssuer());
    }

    // An unknown client or unregistered callback is never redirected to.
    const untrusted: Record<string, string>[] = [
      { client_id: "https://client.example/unknown/client.json" },
      { redirect_uri: "http://127.0.0.1/elsewhere" },
      { redirect_uri: "https://attacker.example/callback" },
    ];
    for (const changes of untrusted) {
      const { status, back } = await authorizeWith(changes);
      expect(status).toBe(400);
      expect(back).toBeNull();
    }
  });

  it("answers token requests that must fail with RFC 6749 §5.2 errors and never caches token responses", async () => {
    const { orgId } = await newMember();
    const client = documentClient();
    const consent = await openConsent(client, {
      scope: "traces:read",
      resource: getMcpResource(),
    });
    const { verifier } = consent;
    const callback = await approve(consent, { organizationId: orgId });
    const code = callback.searchParams.get("code")!;
    const { token } = tokenClient(client);
    const exchange = (changes: Record<string, string>) =>
      token({
        grant_type: "authorization_code",
        code,
        redirect_uri: client.redirectUri,
        code_verifier: verifier,
        ...changes,
      });

    for (const [response, status, error] of [
      [await exchange({ code_verifier: "x".repeat(43) }), 400, "invalid_grant"],
      [
        await exchange({ redirect_uri: "http://127.0.0.1:1/other" }),
        400,
        "invalid_grant",
      ],
      [
        await exchange({ grant_type: "client_credentials" }),
        400,
        "unsupported_grant_type",
      ],
      [
        await tokenClient(documentClient()).token({
          grant_type: "authorization_code",
          code,
          redirect_uri: client.redirectUri,
          code_verifier: verifier,
        }),
        400,
        "invalid_grant",
      ],
    ] as const) {
      expect(response.status).toBe(status);
      expect((await response.json()).error).toBe(error);
      expect(response.headers.get("cache-control")).toBe("no-store");
    }

    // A public client cannot authenticate with a secret it does not have.
    const withSecret = await fetch(toServer("/api/oauth/token"), {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        authorization: `Basic ${Buffer.from(`${encodeURIComponent(client.clientId)}:secret`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: client.redirectUri,
        code_verifier: verifier,
      }),
    });
    expect(withSecret.status).toBe(401);
    expect((await withSecret.json()).error).toBe("invalid_client");
  });
});
