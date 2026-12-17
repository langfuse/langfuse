#!/usr/bin/env node
// Prints a Langfuse OAuth access token for the AI gateway, signing you in
// through the browser the first time and refreshing it afterwards. Made to be
// a credential helper: stdout carries the token and nothing else.
//
//   node langfuse-gateway-token.mjs           print a valid access token
//   node langfuse-gateway-token.mjs login     sign in again (pick another organization)
//   node langfuse-gateway-token.mjs status    show who is signed in, without the token
//   node langfuse-gateway-token.mjs logout    revoke the grant and forget it
//
// Options (flag or environment variable):
//   --host        LANGFUSE_HOST              Langfuse URL, default https://cloud.langfuse.com
//   --client-id   LANGFUSE_OAUTH_CLIENT_ID   the OAuth application to sign in with,
//                                            default Langfuse's built-in langfuse-ai-gateway
//   --port        LANGFUSE_OAUTH_PORT        loopback port of the callback, default 8976
//   --no-browser                             print the sign-in URL instead of opening it
//
// Another application must be registered with the redirect URI
// http://127.0.0.1:<port>/callback and the scope gateway:invoke.
//
// Claude Code, in ~/.claude/settings.json:
//   {
//     "apiKeyHelper": "node /path/to/langfuse-gateway-token.mjs",
//     "env": { "ANTHROPIC_BASE_URL": "https://<gateway>/anthropic" }
//   }
import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import {
  chmodSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";

const SCOPE = "gateway:invoke";
// Every Langfuse instance knows this client; see BUILT_IN_CLIENTS in web/src/features/oauth/server/clients.ts.
const BUILT_IN_CLIENT_ID = "langfuse-ai-gateway";
// Claude Code asks again after five minutes by default, so a token handed out
// must outlive that; one closer to expiry than this is refreshed first.
const REFRESH_BEFORE_EXPIRY_MS = 10 * 60 * 1000;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;
const LOCK_STALE_MS = 60 * 1000;

const args = process.argv.slice(2);
const VALUE_FLAGS = ["--host", "--client-id", "--port"];
// The first word that is neither a flag nor a flag's value.
const command =
  args.find(
    (arg, i) => !arg.startsWith("--") && !VALUE_FLAGS.includes(args[i - 1]),
  ) ?? "token";
const flag = (name) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] && !args[i + 1].startsWith("--")
    ? args[i + 1]
    : undefined;
};

const host = (
  flag("host") ??
  process.env.LANGFUSE_HOST ??
  "https://cloud.langfuse.com"
).replace(/\/+$/, "");
/** clientIdFor picks the application: a flag, the environment, the saved sign-in's, or the built-in one. */
const clientIdFor = (state) =>
  flag("client-id") ??
  process.env.LANGFUSE_OAUTH_CLIENT_ID ??
  state?.clientId ??
  BUILT_IN_CLIENT_ID;
const port = Number(flag("port") ?? process.env.LANGFUSE_OAUTH_PORT ?? 8976);
const redirectUri = `http://127.0.0.1:${port}/callback`;

const stateDir = join(
  process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"),
  "langfuse",
  "gateway-oauth",
);
// One sign-in per Langfuse host.
const stateFile = join(
  stateDir,
  `${createHash("sha256").update(host).digest("hex").slice(0, 16)}.json`,
);
const lockDir = `${stateFile}.lock`;

const say = (message) => process.stderr.write(`${message}\n`);
let holdsLock = false;
const fail = (message) => {
  say(`langfuse-gateway-token: ${message}`);
  if (holdsLock) rmSync(lockDir, { recursive: true, force: true });
  process.exit(1);
};

function readState() {
  try {
    return JSON.parse(readFileSync(stateFile, "utf8"));
  } catch {
    return null;
  }
}

function writeState(state) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  writeFileSync(stateFile, JSON.stringify(state, null, 2), { mode: 0o600 });
  chmodSync(stateFile, 0o600);
}

/**
 * withLock runs one refresh or sign-in at a time. Refresh tokens rotate, so
 * two helpers refreshing at once would have the second present a used token.
 */
async function withLock(fn) {
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const deadline = Date.now() + LOGIN_TIMEOUT_MS + LOCK_STALE_MS;
  for (;;) {
    try {
      mkdirSync(lockDir);
      holdsLock = true;
      break;
    } catch {
      let age = 0;
      try {
        age = Date.now() - statSync(lockDir).mtimeMs;
      } catch {
        continue;
      }
      // Left behind by a helper that was killed, unless it is waiting on a sign-in.
      if (age > LOGIN_TIMEOUT_MS + LOCK_STALE_MS)
        rmSync(lockDir, { recursive: true, force: true });
      if (Date.now() > deadline) fail("another sign-in is still running");
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  try {
    return await fn();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
    holdsLock = false;
  }
}

async function discover() {
  const response = await fetch(
    `${host}/.well-known/oauth-authorization-server`,
  ).catch((error) => fail(`cannot reach ${host}: ${error.message}`));
  if (!response.ok) {
    fail(`${host} has no OAuth server (HTTP ${response.status})`);
  }
  const metadata = await response.json();
  // RFC 8414 §3.3: the document must name the server it came from, and its
  // endpoints must live there, or another server could collect the code.
  const { origin } = new URL(host);
  const endpoints = [
    metadata.authorization_endpoint,
    metadata.token_endpoint,
    metadata.revocation_endpoint,
  ].filter((endpoint) => endpoint !== undefined);
  if (
    metadata.issuer !== host ||
    endpoints.some((endpoint) => URL.parse(endpoint)?.origin !== origin)
  ) {
    fail(`${host} published OAuth metadata for another server`);
  }
  return metadata;
}

async function tokenRequest(metadata, params) {
  const response = await fetch(metadata.token_endpoint, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
  const body = await response.json().catch(() => ({}));
  return { ok: response.ok, body };
}

function toState(clientId, metadata, tokens) {
  return {
    host,
    clientId,
    issuer: metadata.issuer,
    accessToken: tokens.access_token,
    refreshToken: tokens.refresh_token ?? null,
    expiresAt: Date.now() + tokens.expires_in * 1000,
  };
}

function openBrowser(url) {
  const [bin, binArgs] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : ["xdg-open", [url]];
  try {
    spawn(bin, binArgs, { stdio: "ignore", detached: true })
      .on("error", () => {})
      .unref();
  } catch {
    // The URL is printed as well.
  }
}

/** login runs the authorization code flow with PKCE, receiving the code on a loopback port. */
async function login(clientId) {
  const metadata = await discover();
  const verifier = randomBytes(48).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  const authorizeUrl = `${metadata.authorization_endpoint}?${new URLSearchParams(
    {
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      scope: SCOPE,
      resource: `${metadata.issuer}/ai-gateway`,
      state,
      code_challenge: createHash("sha256").update(verifier).digest("base64url"),
      code_challenge_method: "S256",
    },
  )}`;

  const code = await new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url, redirectUri);
      if (url.pathname !== "/callback") {
        res.writeHead(404).end();
        return;
      }
      const error = url.searchParams.get("error");
      // RFC 9207: the answer must come from the server this sign-in started at.
      const ok =
        !error &&
        url.searchParams.get("state") === state &&
        url.searchParams.get("iss") === metadata.issuer;
      res
        .writeHead(ok ? 200 : 400, {
          "content-type": "text/html; charset=utf-8",
        })
        .end(
          `<!doctype html><meta charset="utf-8"><title>Langfuse</title><body style="font-family:sans-serif;max-width:30rem;margin:4rem auto"><h1>${ok ? "Signed in" : "Sign-in failed"}</h1><p>${ok ? "You can close this tab and go back to your terminal." : "Go back to your terminal and try again."}</p>`,
        );
      server.close();
      clearTimeout(timer);
      if (ok) resolve(url.searchParams.get("code"));
      else {
        reject(
          new Error(
            error
              ? `${error}: ${url.searchParams.get("error_description") ?? ""}`
              : "the answer does not belong to this sign-in",
          ),
        );
      }
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error("timed out waiting for the browser"));
    }, LOGIN_TIMEOUT_MS);
    server.on("error", (error) =>
      reject(new Error(`cannot listen on ${redirectUri}: ${error.message}`)),
    );
    server.listen(port, "127.0.0.1", () => {
      say(`Sign in to Langfuse to use the AI gateway:\n\n  ${authorizeUrl}\n`);
      if (!args.includes("--no-browser")) openBrowser(authorizeUrl);
    });
  }).catch((error) => fail(`sign-in failed: ${error.message}`));

  const { ok, body } = await tokenRequest(metadata, {
    grant_type: "authorization_code",
    code,
    redirect_uri: redirectUri,
    client_id: clientId,
    code_verifier: verifier,
  });
  if (!ok || !body.access_token) {
    fail(
      `sign-in failed: ${body.error_description ?? body.error ?? "no token"}`,
    );
  }
  const next = toState(clientId, metadata, body);
  writeState(next);
  return next;
}

/** validToken returns a token that outlives the helper's refresh interval, refreshing or signing in when needed. */
async function validToken() {
  const fresh = (state) =>
    state?.accessToken &&
    state.expiresAt - Date.now() > REFRESH_BEFORE_EXPIRY_MS;

  const cached = readState();
  if (fresh(cached)) return cached.accessToken;

  return withLock(async () => {
    // Another helper may have refreshed while this one waited.
    const state = readState();
    if (fresh(state)) return state.accessToken;

    const clientId = clientIdFor(state);
    if (state?.refreshToken && state.clientId === clientId) {
      const metadata = await discover();
      const { ok, body } = await tokenRequest(metadata, {
        grant_type: "refresh_token",
        refresh_token: state.refreshToken,
        client_id: clientId,
      });
      if (ok && body.access_token) {
        const next = toState(clientId, metadata, {
          ...body,
          refresh_token: body.refresh_token ?? state.refreshToken,
        });
        writeState(next);
        return next.accessToken;
      }
      // Revoked, expired, or the user lost access: sign in again.
      say(`The saved sign-in no longer works (${body.error ?? "refused"}).`);
    }
    return (await login(clientId)).accessToken;
  });
}

async function logout() {
  const state = readState();
  if (!state) return say("Not signed in.");
  const metadata = await discover();
  const token = state.refreshToken ?? state.accessToken;
  if (metadata.revocation_endpoint && token) {
    await fetch(metadata.revocation_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ token, client_id: state.clientId }),
    }).catch(() => {});
  }
  rmSync(stateFile, { force: true });
  say("Signed out: the grant is revoked and the saved tokens are deleted.");
}

function status() {
  const state = readState();
  if (!state) return say(`Not signed in to ${host}.`);
  const minutes = Math.round((state.expiresAt - Date.now()) / 60000);
  say(
    [
      `Signed in to ${state.host} with application ${state.clientId}.`,
      minutes > 0
        ? `The access token is valid for ${minutes} more minute(s).`
        : "The access token has expired; the next run refreshes it.",
      state.refreshToken
        ? "A refresh token is saved."
        : "No refresh token is saved.",
      `Saved in ${stateFile}`,
    ].join("\n"),
  );
}

switch (command) {
  case "token":
    process.stdout.write(`${await validToken()}\n`);
    break;
  case "login":
    await withLock(() => login(clientIdFor(readState())));
    say("Signed in.");
    break;
  case "status":
    status();
    break;
  case "logout":
    await logout();
    break;
  default:
    fail(`unknown command "${command}" (use login, status or logout)`);
}
