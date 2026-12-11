import { testFeatureFlags } from "@/src/__tests__/fixtures/feature-flags";
import { env } from "@/src/env.mjs";
import type { Session } from "next-auth";
import type { Role } from "@langfuse/shared";
import { createSession } from "@/src/__tests__/fixtures/session-factory";
import { ROUTES, type Route } from "@/src/components/layouts/routes";
import { applyNavigationFilters } from "./navigationFilters";
import type { NavigationFilterContext } from "./navigationFilters.types";

it.each([
  { flag: "sessionViewV2", enableExperimentalFeatures: false },
] as const)(
  "keeps $flag hidden without opt-in",
  ({ flag, enableExperimentalFeatures }) => {
    const route: Route = {
      title: "Preview",
      href: "/preview",
      featureFlag: flag,
    };
    const context: NavigationFilterContext = {
      routerProjectId: undefined,
      routerOrganizationId: undefined,
      session: {
        user: { featureFlags: testFeatureFlags({ [flag]: false }) },
      } as Session,
      enableExperimentalFeatures,
      internalFeaturesEnabled: false,
      entitlements: [],
      uiCustomization: null,
      isLangfuseCloud: true,
      hasActiveCloudIncident: false,
      forceV3Experience: false,
    };
    expect(applyNavigationFilters([route], context, undefined)).toEqual([]);
    context.session!.user!.featureFlags[flag] = true;
    expect(applyNavigationFilters([route], context, undefined)).toEqual([
      route,
    ]);
  },
);

it.each([
  { forceV3Experience: true, visible: false },
  { forceV3Experience: false, visible: true },
])(
  "recovery visibility is $visible when forceV3Experience is $forceV3Experience",
  ({ forceV3Experience, visible }) => {
    const route = ROUTES.find(
      (route) => route.featureFlag === "v4BetaToggleVisible",
    )!;
    const context: NavigationFilterContext = {
      routerProjectId: "project-1",
      routerOrganizationId: undefined,
      session: createSession({
        user: {
          canToggleV4: false,
          v4BetaEnabled: false,
          v4UpgradeUiAvailable: true,
        },
        environment: { v4WriteMode: "dual" },
      }),
      enableExperimentalFeatures: false,
      internalFeaturesEnabled: false,
      entitlements: [],
      uiCustomization: null,
      isLangfuseCloud: true,
      hasActiveCloudIncident: false,
      forceV3Experience,
    };

    expect(applyNavigationFilters([route], context, undefined)).toEqual(
      visible ? [route] : [],
    );

    context.routerProjectId = undefined;
    expect(applyNavigationFilters([route], context, undefined)).toEqual([]);
  },
);

it.each([
  { projectId: "project-1", visible: true },
  { projectId: "other-project", visible: false },
])(
  "shows the Topics entry only to project members ($projectId)",
  ({ projectId, visible }) => {
    const route = ROUTES.find((route) => route.title === "Topics")!;
    const session = createSession({
      user: { featureFlags: testFeatureFlags() },
      organizations: [
        {
          id: "org-1",
          role: "VIEWER",
          projects: [{ id: "project-1" }],
        },
      ],
    });
    const organization = session.user.organizations[0]!;
    const context: NavigationFilterContext = {
      routerProjectId: projectId,
      routerOrganizationId: undefined,
      session,
      enableExperimentalFeatures: false,
      internalFeaturesEnabled: false,
      entitlements: [],
      uiCustomization: null,
      isLangfuseCloud: true,
      hasActiveCloudIncident: false,
      forceV3Experience: false,
    };

    expect(applyNavigationFilters([route], context, organization)).toEqual(
      visible ? [route] : [],
    );
  },
);

it("hides Book a call only when the booking link is NONE", () => {
  const route = ROUTES.find((route) => route.title === "Book a call")!;
  const context: NavigationFilterContext = {
    routerProjectId: "project-1",
    routerOrganizationId: undefined,
    session: createSession({ user: { featureFlags: testFeatureFlags() } }),
    enableExperimentalFeatures: false,
    internalFeaturesEnabled: false,
    entitlements: ["self-host-ui-customization"],
    uiCustomization: { visibleModules: [], bookACallHref: "NONE" },
    isLangfuseCloud: false,
    hasActiveCloudIncident: false,
    forceV3Experience: false,
  };

  expect(applyNavigationFilters([route], context, undefined)).toEqual([]);
  context.uiCustomization = { visibleModules: [] };
  expect(applyNavigationFilters([route], context, undefined)).toEqual([route]);
});

it.each<{
  title: string;
  role: Role;
  projects: { id: string }[];
  visible: boolean;
}>([
  { title: "Projects", role: "AI_GATEWAY", projects: [], visible: true },
  { title: "Settings", role: "AI_GATEWAY", projects: [], visible: false },
  {
    title: "Settings",
    role: "AI_GATEWAY",
    projects: [{ id: "project-1" }],
    visible: false,
  },
  { title: "Settings", role: "NONE", projects: [], visible: true },
])(
  "shows $title to $role members with $projects.length projects: $visible",
  ({ title, role, projects, visible }) => {
    const route = ROUTES.find(
      (route) =>
        route.title === title && route.href.startsWith("/organization/"),
    )!;
    const session = createSession({
      user: { featureFlags: testFeatureFlags({}) },
      organizations: [{ id: "org-1", role, projects }],
      environment: { aiGatewayDeployed: true },
    });
    const organization = session.user.organizations[0]!;
    const context: NavigationFilterContext = {
      routerProjectId: undefined,
      routerOrganizationId: "org-1",
      session,
      enableExperimentalFeatures: false,
      internalFeaturesEnabled: false,
      entitlements: [],
      uiCustomization: null,
      isLangfuseCloud: false,
      hasActiveCloudIncident: false,
      forceV3Experience: false,
    };

    expect(applyNavigationFilters([route], context, organization)).toEqual(
      visible ? [route] : [],
    );
  },
);

it("shows the AI Gateway pages among the organization routes", () => {
  const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
  Object.assign(env, { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: "DEV" });
  onTestFinished(() => {
    Object.assign(env, { NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: originalRegion });
  });
  const session = createSession({
    user: { featureFlags: testFeatureFlags({}) },
    organizations: [
      {
        id: "org-1",
        role: "OWNER",
        featureFlags: testFeatureFlags({ aiGateway: true }),
      },
    ],
    environment: { aiGatewayDeployed: true },
  });
  const organization = session.user.organizations[0]!;
  const context: NavigationFilterContext = {
    routerProjectId: undefined,
    routerOrganizationId: "org-1",
    session,
    enableExperimentalFeatures: false,
    internalFeaturesEnabled: false,
    entitlements: [],
    uiCustomization: null,
    isLangfuseCloud: false,
    hasActiveCloudIncident: false,
    forceV3Experience: false,
  };

  expect(
    applyNavigationFilters(ROUTES, context, organization)
      .filter(
        (route) =>
          route.href.includes("[organizationId]") ||
          route.id === "gateway-ingestion-project",
      )
      .map((route) => route.title),
  ).toEqual([
    "Projects",
    "Overview",
    "Gateway keys",
    "Connections & Models",
    "MCP Gateway",
    "Budgets",
    "Guardrails",
    "Tracing",
    "Settings",
  ]);
});

it.each([
  {
    label: "Cloud US",
    cloudRegion: "US",
    previewPrUrl: undefined,
    visible: false,
  },
  {
    label: "Cloud EU",
    cloudRegion: "EU",
    previewPrUrl: undefined,
    visible: false,
  },
  {
    label: "Cloud HIPAA",
    cloudRegion: "HIPAA",
    previewPrUrl: undefined,
    visible: false,
  },
  {
    label: "Cloud JP",
    cloudRegion: "JP",
    previewPrUrl: undefined,
    visible: false,
  },
  {
    label: "Self-hosted prod",
    cloudRegion: undefined,
    previewPrUrl: undefined,
    visible: false,
  },
  {
    label: "Cloud STAGING",
    cloudRegion: "STAGING",
    previewPrUrl: undefined,
    visible: true,
  },
  {
    label: "Preview deployment",
    cloudRegion: undefined,
    previewPrUrl: "https://github.com/langfuse/langfuse/pull/123",
    visible: true,
  },
])(
  "shows MCP Gateway sidebar route in $label: $visible",
  ({ cloudRegion, previewPrUrl, visible }) => {
    const originalRegion = env.NEXT_PUBLIC_LANGFUSE_CLOUD_REGION;
    const originalPreview = env.NEXT_PUBLIC_PREVIEW_PR_URL;
    Object.assign(env, {
      NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: cloudRegion,
      NEXT_PUBLIC_PREVIEW_PR_URL: previewPrUrl,
    });
    onTestFinished(() => {
      Object.assign(env, {
        NEXT_PUBLIC_LANGFUSE_CLOUD_REGION: originalRegion,
        NEXT_PUBLIC_PREVIEW_PR_URL: originalPreview,
      });
    });

    const route = ROUTES.find((item) => item.title === "MCP Gateway")!;
    const session = createSession({
      user: { featureFlags: testFeatureFlags({}) },
      organizations: [
        {
          id: "org-1",
          role: "OWNER",
          featureFlags: testFeatureFlags({ aiGateway: true }),
        },
      ],
      environment: { aiGatewayDeployed: true },
    });
    const organization = session.user.organizations[0]!;
    const context: NavigationFilterContext = {
      routerProjectId: undefined,
      routerOrganizationId: "org-1",
      session,
      enableExperimentalFeatures: false,
      internalFeaturesEnabled: false,
      entitlements: [],
      uiCustomization: null,
      isLangfuseCloud: Boolean(cloudRegion),
      hasActiveCloudIncident: false,
      forceV3Experience: false,
    };

    expect(applyNavigationFilters([route], context, organization)).toEqual(
      visible ? [route] : [],
    );
  },
);

it.each([
  { role: "OWNER", visible: true },
  { role: "ADMIN", visible: false },
  { role: "MEMBER", visible: false },
] as const)(
  "shows Upgrade plan on a project page only to roles that manage billing ($role)",
  ({ role, visible }) => {
    const route = ROUTES.find(
      (route) =>
        route.title === "Upgrade plan" && route.href.startsWith("/project/"),
    )!;
    const session = createSession({
      organizations: [
        {
          id: "org-1",
          role,
          plan: "cloud:hobby",
          projects: [{ id: "project-1" }],
        },
      ],
    });
    const organization = session.user.organizations[0]!;
    const context: NavigationFilterContext = {
      routerProjectId: "project-1",
      routerOrganizationId: undefined,
      session,
      enableExperimentalFeatures: false,
      internalFeaturesEnabled: false,
      entitlements: ["cloud-billing"],
      uiCustomization: null,
      isLangfuseCloud: true,
      hasActiveCloudIncident: false,
      forceV3Experience: false,
    };

    expect(applyNavigationFilters([route], context, organization)).toEqual(
      visible ? [route] : [],
    );
  },
);
