import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";

import { expect, test, type Page } from "@playwright/test";

import { signIn } from "./utils/auth";

/*
 * The consent page and Authorized applications in a real browser, with the
 * built-in AI gateway client: an app on this device that signs in through a
 * loopback callback, which the test answers in place of the app.
 */

const CLIENT_ID = "langfuse-ai-gateway";
const CONSENT_URL = /\/oauth\/consent\/[^/?#]+$/;

test.describe.configure({ mode: "serial" });

/** startSignIn opens the authorize URL a gateway credential helper would, and returns its PKCE verifier and state. */
async function startSignIn(page: Page, redirectUri: string) {
  const verifier = randomBytes(32).toString("base64url");
  const state = randomBytes(16).toString("base64url");
  const url = new URL("/api/oauth/authorize", "http://localhost:3000");
  url.search = new URLSearchParams({
    client_id: CLIENT_ID,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "gateway:invoke",
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    state,
  }).toString();
  await page.goto(url.toString());
  return { verifier, state };
}

/**
 * catchCallback listens on a loopback port like the app does and collects the
 * callbacks it receives. Loopback callbacks may use any port (RFC 8252).
 */
async function catchCallback() {
  const received: URL[] = [];
  const server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    // Browsers also ask the app for its favicon.
    if (url.pathname === "/callback") received.push(url);
    res.end("Signed in. You can close this tab.");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const redirectUri = `http://127.0.0.1:${port}/callback`;
  return {
    received,
    redirectUri,
    /** finish waits until the browser has loaded the callback, so the page can navigate again, and stops listening. */
    finish: async (page: Page) => {
      await page.waitForURL((url) => url.href.startsWith(redirectUri));
      expect(received).toHaveLength(1);
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * pickSeedOrg checks the seed organization is the one named, when it is the
 * user's only one, or picks it, when other specs have created organizations as
 * the demo user.
 */
async function pickSeedOrg(page: Page) {
  const named = page.getByRole("group", { name: "Organization" });
  const picker = page.getByRole("combobox", { name: "Organization" });
  await expect(named.or(picker)).toBeVisible();
  if (await named.isVisible()) {
    await expect(named).toContainText("Seed Org");
    return;
  }
  if ((await picker.textContent())?.includes("Seed Org")) return;
  await picker.click();
  await page.getByRole("option", { name: "Seed Org", exact: true }).click();
  await expect(picker).toContainText("Seed Org");
}

async function redeem(
  page: Page,
  {
    code,
    verifier,
    redirectUri,
  }: { code: string; verifier: string; redirectUri: string },
) {
  const response = await page.request.post("/api/oauth/token", {
    form: {
      grant_type: "authorization_code",
      client_id: CLIENT_ID,
      redirect_uri: redirectUri,
      code,
      code_verifier: verifier,
    },
  });
  expect(response.status()).toBe(200);
  return (await response.json()) as { refresh_token: string };
}

/** signInWithGateway runs one approved sign-in for an already signed-in user and returns the app's tokens. */
async function signInWithGateway(page: Page) {
  const app = await catchCallback();
  const { verifier } = await startSignIn(page, app.redirectUri);
  await expect(page).toHaveURL(CONSENT_URL);
  await pickSeedOrg(page);
  await page
    .getByRole("button", { name: "Authorize Langfuse AI gateway" })
    .click();
  await app.finish(page);
  return redeem(page, {
    code: app.received[0].searchParams.get("code")!,
    verifier,
    redirectUri: app.redirectUri,
  });
}

test("a signed-out user signs in, sees who is asking and sends the code back to the app", async ({
  page,
}) => {
  const app = await catchCallback();
  const { state } = await startSignIn(page, app.redirectUri);
  await expect(page).toHaveURL(/\/auth\/sign-in\?targetPath=/);
  await signIn(page, { expectedUrl: CONSENT_URL });

  await expect(
    page.getByRole("heading", { name: "Authorize Langfuse AI gateway" }),
  ).toHaveClass(/ph-no-capture/);
  // Langfuse's own app, but one a program on this device could pose as.
  await expect(page.getByText("Langfuse app", { exact: true })).toBeVisible();
  await expect(
    page.getByText(
      "is a Langfuse app running on this device. Continue only if you started this sign-in yourself.",
    ),
  ).toBeVisible();
  await expect(page.getByText("demo@langfuse.com")).toBeVisible();
  await expect(
    page.getByText(new URL(app.redirectUri).host, { exact: true }),
  ).toHaveClass(/ph-no-capture/);

  const consentUrl = page.url();

  // A double click answers once.
  await pickSeedOrg(page);
  const decisions: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/decision")) decisions.push(request.url());
  });
  await page
    .getByRole("button", { name: "Authorize Langfuse AI gateway" })
    .dblclick();
  await app.finish(page);
  expect(decisions).toHaveLength(1);
  const [callback] = app.received;
  expect(callback.searchParams.get("state")).toBe(state);
  expect(callback.searchParams.get("iss")).toBe("http://localhost:3000");
  expect(callback.searchParams.get("code")).toBeTruthy();

  // Returning to an answered request, as with Back, explains that it is over.
  await page.goto(consentUrl);
  await expect(page.getByText("Request expired")).toBeVisible();
});

test("cancelling tells the app the user declined", async ({ page }) => {
  await page.goto("/auth/sign-in");
  await signIn(page);
  const app = await catchCallback();
  const { state } = await startSignIn(page, app.redirectUri);
  await expect(page).toHaveURL(CONSENT_URL);
  await page.getByRole("button", { name: "Cancel" }).click();
  await app.finish(page);
  expect(app.received[0].searchParams.get("error")).toBe("access_denied");
  expect(app.received[0].searchParams.get("state")).toBe(state);
});

test("an unknown or expired request says so instead of showing a form", async ({
  page,
}) => {
  await page.goto("/auth/sign-in");
  await signIn(page);
  await page.goto("/oauth/consent/not-a-request");
  await expect(page.getByText("Request expired")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Authorize/ })).toHaveCount(0);
});

test("Authorized applications groups an app's sign-ins and revoking ends all of them", async ({
  page,
}) => {
  await page.goto("/auth/sign-in");
  await signIn(page);
  const settings = "/account/settings/authorized-applications";
  const gatewayRow = () =>
    page.getByRole("row").filter({ hasText: "Langfuse AI gateway" });

  /** revokeGateway revokes the gateway's access with the row's button. */
  const revokeGateway = async () => {
    await gatewayRow().getByRole("button", { name: "Revoke" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "Revoke" })
      .click();
    // The dialog closes once the server has revoked the access.
    await expect(page.getByRole("dialog")).toBeHidden();
    await expect(gatewayRow()).toHaveCount(0);
  };

  // Start with the gateway not authorized, whatever earlier tests left.
  await page.goto(settings);
  await expect(
    page.getByRole("heading", { name: "Authorized applications" }),
  ).toBeVisible();
  await expect(
    page
      .getByRole("button", { name: "Revoke" })
      .first()
      .or(page.getByText("No applications are authorized")),
  ).toBeVisible();
  if ((await gatewayRow().count()) > 0) await revokeGateway();

  const first = await signInWithGateway(page);
  const second = await signInWithGateway(page);

  await page.goto(settings);
  await expect(gatewayRow()).toHaveCount(1);
  await expect(gatewayRow()).toContainText("Seed Org");
  await expect(gatewayRow()).toContainText("Use models");

  await revokeGateway();
  for (const { refresh_token } of [first, second]) {
    const response = await page.request.post("/api/oauth/token", {
      form: {
        grant_type: "refresh_token",
        client_id: CLIENT_ID,
        refresh_token,
      },
    });
    expect((await response.json()).error).toBe("invalid_grant");
  }
});
