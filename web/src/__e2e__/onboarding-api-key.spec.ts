import { test, expect, type Page } from "@playwright/test";
import { prisma } from "@langfuse/shared/src/db";
import { signIn } from "./utils/auth";

/**
 * Creating the first API key from the tracing setup is the first thing a new
 * project does. The setup and `/traces/setup` pick their create input from the
 * session: the Developer role where key roles are on, no role otherwise. If that input
 * carries a role the server refuses, or leaves a default role it refuses,
 * onboarding breaks while the settings dialog and
 * every server test that passes its own role keep passing. That is how
 * #18419's regression reached main.
 *
 * This spec therefore drives the real flow — new organization, new project,
 * pick a path, read the keys off the screen — rather than calling the
 * router, and it deliberately runs under the default env: no
 * `API_KEY_*_ROLES_ENABLE`, so key roles are on.
 */

const UNIQUE = Date.now().toString(36);

// `sk-lf-` plus a UUID, per `generateKeySet` in
// packages/shared/src/server/auth/apiKeys.ts. Anchored so it matches the
// element holding the bare key and never the `.env` line that quotes it.
const SECRET_KEY_PATTERN = /^sk-lf-[0-9a-f-]{36}$/;

/**
 * Signs in and creates a brand new organization with one project, so its
 * traces page lands on the tracing setup instead of a populated table.
 */
async function createFirstProject(page: Page, label: string): Promise<string> {
  await page.goto("/auth/sign-in");
  await signIn(page);

  await page.goto("/setup");
  const orgForm = page.getByTestId("new-org-form");
  await expect(orgForm).toBeVisible();
  await page
    .getByTestId("new-org-name-input")
    .fill(`e2e onboarding api key org ${UNIQUE} ${label}`);
  await orgForm.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(
    /\/organization\/.*\/setup\?orgstep=create-project/,
    { timeout: 15000 },
  );

  const projectForm = page.getByTestId("new-project-form");
  await expect(projectForm).toBeVisible();
  await page
    .getByTestId("new-project-name-input")
    .fill(`e2e onboarding api key project ${UNIQUE} ${label}`);
  await projectForm.locator('button[type="submit"]').click();
  await expect(page).toHaveURL(/\/project\/.*\/traces/, { timeout: 15000 });

  const projectId = new URL(page.url()).pathname.split("/")[2];
  expect(projectId).toBeTruthy();
  return projectId;
}

/**
 * Asserts the displayed key is a real, usable one — a project-scoped row on
 * the project, not a value the client made up — and a named Developer key that
 * never expires.
 */
async function expectOnboardingKey(secretKeyValue: string, projectId: string) {
  const persistedKeys = await prisma.apiKey.findMany({
    where: { projectId },
  });
  expect(persistedKeys).toHaveLength(1);
  const persistedKey = persistedKeys[0]!;
  expect(persistedKey.scope).toBe("PROJECT");
  expect(persistedKey.displaySecretKey).toBe(
    `sk-lf-...${secretKeyValue.slice(-4)}`,
  );
  expect(persistedKey.note).toBe("onboarding-setup-key");
  expect(persistedKey.expiresAt).toBeNull();
  const roleAssignment = await prisma.roleAssignment.findFirstOrThrow({
    where: { apiKeyId: persistedKey.id },
  });
  expect(roleAssignment.systemRole).toBe("MEMBER");
}

test("Create the first project, then its API key from the tracing setup", async ({
  page,
}) => {
  const projectId = await createFirstProject(page, "setup");

  // Picking a path makes the key for a project without keys; no extra click.
  await page.getByRole("button", { name: "Set up tracing" }).click();

  // Failing here is the regression: the mutation rejects, a "Failed to create
  // API keys" toast shows instead, and the user leaves onboarding with no keys.
  const secretKey = page.getByText(SECRET_KEY_PATTERN);
  await expect(page.getByRole("button", { name: "Show secret" })).toBeVisible();

  // The examples use the project id as the public key, so the setup never
  // shows the key's own public key.
  await expect(page.getByText(/pk-lf-/)).toHaveCount(0);

  // The secret stays masked until asked for.
  await expect(secretKey).toHaveCount(0);
  await page.getByRole("button", { name: "Show secret" }).click();
  await expect(secretKey).toBeVisible();

  const secretKeyValue = (await secretKey.innerText()).trim();

  // The `.env` lines are what the user pastes: the secret key and the project id.
  const envLine = (name: string) =>
    page.getByRole("listitem").filter({ hasText: name });
  await expect(envLine("LANGFUSE_SECRET_KEY")).toContainText(secretKeyValue);
  await expect(envLine("LANGFUSE_PUBLIC_KEY")).toContainText(projectId);

  await expectOnboardingKey(secretKeyValue, projectId);
});

test("Create the first API key from /traces/setup", async ({ page }) => {
  const projectId = await createFirstProject(page, "setup page");

  await page.goto(`/project/${projectId}/traces/setup`);
  await page.getByRole("button", { name: "Create new API key" }).click();

  const showKeyButtons = page.getByRole("button", { name: "Show key" });
  await expect(showKeyButtons.first()).toBeVisible();
  await expect(page.getByText(/pk-lf-/)).toHaveCount(0);
  await showKeyButtons.first().click();

  const secretKey = page.getByText(SECRET_KEY_PATTERN);
  await expect(secretKey).toBeVisible();
  await expectOnboardingKey((await secretKey.innerText()).trim(), projectId);
});
