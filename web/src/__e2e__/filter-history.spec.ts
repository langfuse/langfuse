import { expect, test } from "@playwright/test";
import { type NextRouter } from "next/router";
import { signIn } from "./utils/auth";

test("Back during a dashboard filter write restores the previous filters", async ({
  page,
}) => {
  const path = "/project/7a88fb47-b4e2-43b8-a06c-a5ce950dc53a";
  const original = "user;string;;=;original";
  const current = "user;string;;=;current";
  const edited = "user;string;;=;edited";
  const originalUrl = `${path}?${new URLSearchParams({ filter: original })}`;

  await page.goto("/auth/sign-in");
  await signIn(page);
  // The Home dashboard and its filter bar are what a project without Halo
  // shows, so the session reports Halo as off on this instance.
  await page.route("**/api/auth/session", async (route) => {
    const response = await route.fetch();
    const session = await response.json();
    if (session?.environment) session.environment.inAppAgentEnabled = false;
    await route.fulfill({ response, json: session });
  });
  await page.goto(originalUrl);
  await page.getByRole("button", { name: "Filters (1)", exact: true }).click();
  const value = page.getByRole("textbox", { name: "Value", exact: true });
  await expect(value).toHaveValue("original");

  await page.evaluate(
    async ({ path, current, edited }) => {
      const router = (window as Window & { next?: { router: NextRouter } }).next
        ?.router;
      if (!router) throw new Error("Expected the Next.js Pages Router");
      await router.push(
        `${path}?${new URLSearchParams({ filter: current })}`,
        undefined,
        { shallow: true },
      );

      // Request real browser Back from inside the edit's navigation, before
      // Next writes its history entry. Leave the router implementation intact.
      const onRouteStart = (url: string) => {
        if (new URL(url, location.href).searchParams.get("filter") !== edited) {
          return;
        }
        router.events.off("routeChangeStart", onRouteStart);
        history.back();
      };
      router.events.on("routeChangeStart", onRouteStart);
    },
    { path, current, edited },
  );
  await expect(value).toHaveValue("current");
  await value.fill("edited");

  await expect(page).toHaveURL(originalUrl);
  await expect(value).toHaveValue("original");
});
