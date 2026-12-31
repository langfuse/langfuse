import { render, screen } from "@testing-library/react";
import { PagedSettingsContainer } from "@/src/components/PagedSettingsContainer";
import { accountSettingsPath } from "@/src/features/settings/accountSettingsPath";
import { buildSettingsPages } from "@/src/features/settings/SettingsPage";

const router = vi.hoisted(() => ({
  asPath: "/account/settings",
  push: vi.fn(),
}));

vi.mock("next/router", () => ({ useRouter: () => router }));

vi.mock("@/src/features/account/AccountSettingsPage", () => ({
  useAccountSettingsPages: () => [],
}));

vi.mock("@/src/features/organizations/OrganizationSettingsPage", () => ({
  useOrganizationSettingsPages: () => [],
}));

const accountPages = [
  { title: "General", slug: "index", content: "account general" },
];

const organizationPages = [
  {
    title: "General",
    slug: "index",
    section: "Organization",
    content: "org general",
  },
  {
    title: "Billing",
    slug: "billing",
    section: "Organization",
    content: "billing",
  },
  {
    title: "Projects",
    slug: "projects",
    section: "Organization",
    href: "/organization/org-1",
  },
  {
    title: "v4 Migration",
    slug: "v4-migration",
    section: "Organization",
    href: "/v4-migration",
  },
];

const summarize = (pages: ReturnType<typeof buildSettingsPages>) =>
  pages.map((page) => ({
    section: page.section,
    slug: page.slug,
    ...("href" in page
      ? { href: page.href, internal: page.internal ?? false }
      : { content: true }),
  }));

describe("buildSettingsPages", () => {
  it("links organization pages from the account route", () => {
    const pages = buildSettingsPages({
      scope: "account",
      organizationId: "org-1",
      accountPages,
      organizationPages,
    });

    expect(summarize(pages)).toEqual([
      { section: "Account Settings", slug: "index", content: true },
      {
        section: "Organization",
        slug: "index",
        href: "/organization/org-1/settings",
        internal: true,
      },
      {
        section: "Organization",
        slug: "billing",
        href: "/organization/org-1/settings/billing",
        internal: true,
      },
      {
        section: "Organization",
        slug: "projects",
        href: "/organization/org-1",
        internal: false,
      },
      {
        section: "Organization",
        slug: "v4-migration",
        href: "/v4-migration",
        internal: false,
      },
    ]);
  });

  it("links account pages from the organization route, keeping the org", () => {
    const pages = buildSettingsPages({
      scope: "organization",
      organizationId: "org-1",
      accountPages,
      organizationPages,
    });

    expect(summarize(pages)).toEqual([
      {
        section: "Account Settings",
        slug: "index",
        href: "/account/settings?organizationId=org-1",
        internal: true,
      },
      { section: "Organization", slug: "index", content: true },
      { section: "Organization", slug: "billing", content: true },
      {
        section: "Organization",
        slug: "projects",
        href: "/organization/org-1",
        internal: false,
      },
      {
        section: "Organization",
        slug: "v4-migration",
        href: "/v4-migration",
        internal: false,
      },
    ]);
  });

  it("keeps converted links visible in the nav", () => {
    render(
      <PagedSettingsContainer
        pages={buildSettingsPages({
          scope: "account",
          organizationId: "org-1",
          accountPages,
          organizationPages,
        })}
      />,
    );

    expect(screen.getAllByRole("link", { name: "General" })).toHaveLength(2);
    expect(screen.getByRole("link", { name: "Billing" })).toHaveAttribute(
      "href",
      "/organization/org-1/settings/billing",
    );
  });

  it("renders in-page entries as focusable links and drops table query params", () => {
    router.asPath = "/organization/org-1/settings/members?search=alice";
    render(
      <PagedSettingsContainer
        pages={buildSettingsPages({
          scope: "organization",
          organizationId: "org-1",
          accountPages,
          organizationPages,
        })}
        activeSlug="billing"
      />,
    );

    const billing = screen.getByRole("link", { name: "Billing" });
    expect(billing).toHaveAttribute(
      "href",
      "/organization/org-1/settings/billing",
    );
    expect(billing).toHaveAttribute("aria-current", "page");
    billing.focus();
    expect(billing).toHaveFocus();
    expect(
      screen
        .getAllByRole("link", { name: "General" })
        .map((link) => link.getAttribute("href")),
    ).toContain("/organization/org-1/settings");
  });

  it("keeps the organization in links between account pages", () => {
    router.asPath = "/account/settings?organizationId=org-1";
    render(
      <PagedSettingsContainer
        pages={buildSettingsPages({
          scope: "account",
          organizationId: "org-1",
          accountPages: [
            ...accountPages,
            {
              title: "Authorized applications",
              slug: "authorized-applications",
              content: "authorized applications",
            },
          ],
          organizationPages,
        })}
        contentHref={(slug) => accountSettingsPath("org-1", slug)}
      />,
    );

    expect(
      screen.getByRole("link", { name: "Authorized applications" }),
    ).toHaveAttribute(
      "href",
      "/account/settings/authorized-applications?organizationId=org-1",
    );
  });
});
