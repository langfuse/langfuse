import baseConfig from "@repo/oxlint-config/next";
import { globSync } from "node:fs";
import { defineConfig } from "oxlint";

// These external entry points support presentation without requiring app data
// or services. Review additions at the entry-point level, not the package level.
const PURE_TRUSTED_IMPORTS = [
  "react",
  "react-dom",
  "react/jsx-runtime",
  "next/link",
  "next/image",
  "clsx",
  "tailwind-merge",
  "class-variance-authority",
  "react-hook-form",
  "react-responsive",
  "@floating-ui/react",
  "prism-react-renderer",
  "@radix-ui/react-accordion",
  "@radix-ui/react-avatar",
  "@radix-ui/react-checkbox",
  "@radix-ui/react-dialog",
  "@radix-ui/react-dismissable-layer",
  "@radix-ui/react-popover",
  "@radix-ui/react-progress",
  "@radix-ui/react-radio-group",
  "@radix-ui/react-select",
  "@radix-ui/react-slot",
  "@radix-ui/react-switch",
  "@radix-ui/react-tabs",
  "@radix-ui/react-toggle",
  "@tanstack/react-table",
  "@tanstack/react-virtual",
  "@dnd-kit/core",
  "@dnd-kit/modifiers",
  "@dnd-kit/sortable",
  "@dnd-kit/utilities",
  "@ferrucc-io/emoji-picker",
  "cmdk",
  "d3-scale",
  "d3-shape",
  "date-fns",
  "react-day-picker",
  "react-dropzone",
  "highlight.js/lib/core",
  "highlight.js/lib/languages/css",
  "highlight.js/lib/languages/javascript",
  "highlight.js/lib/languages/json",
  "highlight.js/lib/languages/markdown",
  "highlight.js/lib/languages/python",
  "highlight.js/lib/languages/sql",
  "highlight.js/lib/languages/typescript",
  "highlight.js/lib/languages/xml",
  "highlight.js/lib/languages/yaml",
  "refractor/bash",
  "refractor/toml",
  "@radix-ui/react-dropdown-menu",
  "@radix-ui/react-label",
  "decimal.js",
  "react18-json-view",
  "react18-json-view/src/dark.css",
];

const PURE_FILES = "**/*.pure.{ts,tsx}";
const STORY_FILES = "**/*.{story,stories}.{ts,tsx,js,jsx,mjs,cjs}";

// A `.pure` module should be usable with fixture data and explicit callbacks,
// without booting the app or loading its data-fetching, authentication, or other
// services. Check every pure module's runtime imports so that a chain of pure
// modules cannot silently pull those dependencies into a story.
//
// Runtime imports must resolve to another checked pure module, a CSS module, or
// an approved package entry point. Reject unknown and out-of-web local targets
// because their purity is not checked here. Type-only imports are exempt because
// they disappear at runtime.
//
// Storybook story purity is deferred.
const PURITY_POLICIES = [
  {
    from: { file: { categories: "pure" } },
    disallow: [
      {
        // Workspace exports resolve to local paths. Only the configured entry
        // points are exempt; a pure-looking file outside web is not linted here.
        dependency: {
          kind: "value",
          source: "!@langfuse/icons",
        },
        to: [
          { module: { origin: "local" }, file: { isUnknown: true } },
          { module: { origin: "local" }, file: { path: ["/**", "../**"] } },
          {
            module: { origin: "local" },
            file: { categories: { noneOf: ["pure", "css-module"] } },
          },
        ],
      },
      {
        dependency: {
          kind: "value",
          source: `!{${[...PURE_TRUSTED_IMPORTS, "@langfuse/icons"].join(",")}}`,
        },
        to: { module: { origin: ["external", "core"] } },
      },
    ],
    message:
      "Runtime dependencies must resolve to pure modules or approved entry points.",
  },
];

// Component privacy. A PascalCase directory is a component (`Foo/`). Folders
// named fns, hooks, utils, types, constants, contexts, stores, or lib under it
// are private. A file placed directly in `components/` is private too. A
// PascalCase directory under `components/` is a child component: the element
// pattern `[A-Z]*{,/components}` treats that folder as part of the name and
// the element path stops at the PascalCase segment, so `Foo` is `Bar`'s parent.
//
// `Foo/Foo.tsx -> Foo/hooks/useX.ts` is child, allowed.
// `Foo/hooks/useX.ts -> Foo/fns/format.ts` is sibling, allowed.
// `Foo/components/Bar/Bar.tsx -> Foo/hooks/useX.ts` is sibling, allowed.
// `Foo/Bar/hooks/useY.ts -> Foo/Baz/Baz.tsx` is uncle, allowed.
// `Foo/components/Bar/components/Qux/Qux.tsx -> Foo/hooks/useX.ts` is uncle, allowed.
// `Foo/hooks/useX.ts -> Foo/components/helper.ts` is parent, allowed.
// `Foo/Foo.tsx -> Foo/components/Bar/Bar.tsx` is child, allowed.
// `Foo/Foo.tsx -> Foo/components/Bar/components/helper.ts` is the child element
// but the file is private to `Bar`, so it stays an error.
// `Other/Other.tsx -> Foo/hooks/useX.ts` is an error.
// `Other/Other.tsx -> Foo/components/Bar/Bar.tsx` is an error.
// `Other/Other.tsx -> Foo/components/helper.ts` is an error.
// `Foo/Foo.tsx -> Foo/components/Bar/hooks/useY.ts` is descendant, an error.
//
// Extend `componentPrivacyRoots` to cover more of the app. Policies are
// target-scoped, plus one importer-scoped policy: dropping that second policy
// leaves `TraceSessionNavigation.clienttest.tsx` importing
// `ObservabilityEntityDetailHeader/fns/createPeekHeaderActions` unflagged.
// No other current import depends on it.
const componentPrivacyRoots = [
  "src/features/traces",
  "src/features/sessions",
  "src/components/ui",
  "src/components/design-system",
];

// Explicit allowlist of files permitted to import or call `showSuccessToast`.
// New code must render success inline (visible state update or micro-confirmation
// like `CopyIconButton`); see `web/docs/error-feedback.md`. Only off-screen or
// destructive-exit results belong here, and legacy entries should be removed as
// their surfaces move to inline feedback.
const SHOW_SUCCESS_TOAST_ALLOWLIST = [
  // Destructive exits & full-page reloads
  "src/ee/features/billing/components/StripeCancellationButton.tsx", // subscription cancel/reactivate triggers full reload
  "src/ee/features/billing/hooks/usePlanChange.ts", // Stripe plan change/keep/reactivate triggers full reload
  "src/features/account/AccountSettingsPage.tsx", // account delete & revoke all sessions sign out (also retains display-name save toast)
  "src/features/evals/v2/pages/EvaluatorSetupPage.tsx", // evaluator delete navigates back to evals list
  "src/features/organizations/useDeleteOrganization.ts", // org delete redirects to `/`
  "src/features/projects/components/TransferProjectDialogController.tsx", // project transfer redirects to `/`

  // Off-screen async jobs with a destination link
  "src/ee/features/audit-log-viewer/AuditLogsTable/ConnectedAuditLogsTable.tsx", // queued audit log export with "View exports" link
  "src/features/batch-exports/hooks/useBatchExportAction.ts", // unmounted fallback for queued batch export with "View exports" link
  "src/features/events/hooks/useEventsTableData.ts", // queued observation batch add to annotation queue with "View queue" link
  "src/features/sessions/SessionsTable.tsx", // queued session batch add to annotation queue with "View queue" link
  "src/features/traces/TracesTable.tsx", // queued trace batch add to annotation queue with "View queue" link
  "src/features/tracing-tables/observations/ObservationsTable.tsx", // queued observation batch add to annotation queue with "View queue" link

  // External side effects, async propagation, & dismissed-dialog fallbacks
  "src/ee/features/billing/components/BillingDiscountCodeDialogController.tsx", // Stripe promotion code applied after dialog closes
  "src/ee/features/billing/components/EnterpriseTrialPage.tsx", // Enterprise trial activation shows end date while refreshing session
  "src/ee/features/sso-settings/components/SsoConfigsTable/ConnectedSsoConfigsTable.tsx", // SSO config communicates async IdP activation ("within 1 hour")
  "src/features/ai-gateway/components/GatewayApiKeysPage/components/TeamInviteDialogController/fns/showInviteOutcome.ts", // team invite emails sent after dialog closes
  "src/features/ai-gateway/components/GatewayFeedbackSidebarCard/GatewayFeedbackSidebarCard.tsx", // feedback submitted after dialog closes
  "src/features/background-migrations/components/RetryBackgroundMigrationPopoverController.tsx", // async worker migration retry scheduled as popover closes
  "src/features/blobstorage-integration/components/BlobStorageIntegrationContainer.tsx", // external blob storage validation reports generated test filename
  "src/features/evals/components/EvalTemplateForm.tsx", // reports off-screen updates to other running evaluators (`updatedConfigCount > 0`)
  "src/features/feature-enablement-requests/hooks/useRequestFeatureFromAdmins.ts", // admin feature-enablement request email sent
  "src/features/monitors/automations/NewMonitorAutomationDialogController.tsx", // fallback only when caller has no visible on-screen outcome (`!hasVisibleOutcome`)
  "src/features/pagerduty/hooks/usePagerDutyTestEvent.ts", // external PagerDuty test alert triggered or resolved
  "src/features/rbac/components/ConnectedCreateProjectMemberDialog.tsx", // member invite emails sent from non-settings surfaces
  "src/features/slack/components/SlackDisconnectDialogController.tsx", // external Slack workspace disconnected
  "src/features/slack/hooks/useSlackConnect.ts", // external Slack OAuth popup completed
  "src/features/slack/hooks/useSlackTestMessage.ts", // test message posted to an external Slack channel
  "src/features/web-callouts/components/useWebCalloutAction.ts", // outbound customer webhook callout completed with user-configured copy

  // Legacy call sites (shrink over time as surfaces adopt inline feedback; do not copy)
  "src/components/table/peek/TablePeekViewEvaluatorConfigDetail.tsx", // legacy evals v1 peek form update
  "src/ee/features/external-media-storage/ExternalMediaStoragePage.tsx", // external media storage settings save/delete
  "src/ee/features/sso-settings/components/DeleteSsoConfigDialogController.tsx", // SSO disable confirmation dialog
  "src/ee/features/verified-domains/components/VerifiedDomainsSettings.tsx", // domain add dialog with DNS verification next step
  "src/ee/features/verified-domains/components/VerifiedDomainsSettingsTable/ConnectedVerifiedDomainsSettingsTable.tsx", // domain DNS verify/remove
  "src/features/ai-gateway/components/GatewaySetupPage/components/IngestionDialogController/IngestionDialogController.tsx", // gateway ingestion dialog save
  "src/features/annotation-queues/hooks/useQueueUserAssignments.ts", // queue user assignment removal
  "src/features/dashboard/DashboardDetailPage.tsx", // dashboard JSON import widget count summary
  "src/features/datasets/components/DatasetVersionHistoryPanel.tsx", // copy version timestamp from closing dropdown menu
  "src/features/evals/components/DeleteEvalTemplateDialogController.tsx", // legacy evals v1 template delete dialog
  "src/features/evals/components/EvalsTemplateTable.tsx", // legacy evals v1 template clone dialog
  "src/features/evals/components/SelectEvaluatorList.tsx", // legacy evals v1 template create form
  "src/features/experiments/components/RemoteExperimentUpsertForm.tsx", // remote experiment setup/delete form
  "src/features/in-app-agent/lib/useCopyAdminRequest.ts", // copy admin request confirmation
  "src/features/reports/components/ReportDetailPage/components/ReportReader/hooks/useReportExport.ts", // async Markdown fetch-and-copy from closing dropdown menu
  "src/features/web-callouts/components/WebCalloutSettingsPage.tsx", // web callout endpoint upsert dialog
  "src/features/web-callouts/components/WebCalloutSettingsTable/ConnectedWebCalloutSettingsTable.tsx", // web callout endpoint delete dialog
  "src/features/widgets/components/WidgetTable/ConnectedDashboardWidgetTable.tsx", // widget clone in paginated/sorted table
];

const componentPrivacyPathPatterns = componentPrivacyRoots.map(
  (root) => `${root}/**`,
);

const componentPrivacyMessage =
  "Component internals are private. Import that component's entry file, or move the shared code to the nearest common ancestor.";

const designSystemInternalPolicies = globSync(
  "src/components/design-system/**/internal/",
  { cwd: import.meta.dirname },
)
  .sort()
  .flatMap((directory) => {
    const internalPath = directory.replace(/\/$/, "");
    const ownerPath = internalPath.slice(0, -"/internal".length);
    const to = { file: { path: `${internalPath}/**` } };

    return [
      {
        disallow: { to },
        message:
          "Design-system internals are private to their owning folder. Move shared helpers to the nearest common internal folder.",
      },
      {
        from: { file: { path: `${ownerPath}/**` } },
        allow: { to },
      },
    ];
  });

const componentPrivacyPolicies = [
  {
    disallow: {
      to: [
        {
          element: {
            parent: { type: "component" },
            path: componentPrivacyPathPatterns,
          },
        },
        {
          file: {
            categories: "component-loose-private",
            path: componentPrivacyPathPatterns,
          },
        },
      ],
    },
    message: componentPrivacyMessage,
  },
  {
    from: { file: { path: componentPrivacyPathPatterns } },
    disallow: {
      to: [
        { element: { parent: { type: "component" } } },
        { file: { categories: "component-loose-private" } },
      ],
    },
    message: componentPrivacyMessage,
  },
  {
    // A later policy wins, so this re-allows what the privacy policies blocked.
    // It also matches a parent importing a child element. Loose files live on
    // that element, so the policies below close them again. A part inside the
    // owner is `parent` and is re-opened last.
    allow: {
      dependency: {
        relationship: { to: ["child", "sibling", "uncle", "parent"] },
      },
    },
  },
  {
    disallow: {
      to: {
        file: {
          categories: "component-loose-private",
          path: componentPrivacyPathPatterns,
        },
      },
    },
    message: componentPrivacyMessage,
  },
  {
    from: { file: { path: componentPrivacyPathPatterns } },
    disallow: {
      to: { file: { categories: "component-loose-private" } },
    },
    message: componentPrivacyMessage,
  },
  {
    allow: {
      to: { file: { categories: "component-loose-private" } },
      dependency: { relationship: { to: "parent" } },
    },
  },
  // Privacy historically skips imports within the same element. Purity still checks them.
  { allow: { dependency: { relationship: { to: "internal" } } } },
  ...designSystemInternalPolicies,
];

export default defineConfig({
  ...baseConfig,
  ignorePatterns: [
    "**/storybook-static/",
    "**/.next/",
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    "**/node_modules/",
    "**/dist/",
    "**/coverage/",
    "**/generated/",
    "oxlint.config.*",
  ],
  // Oxlint settings are global; consuming rules retain their original file scopes.
  settings: {
    react: { version: "19.3.1" },
    "import/resolver": { typescript: { project: "./tsconfig.json" } },
    clientTestStoryFiles: [
      ...globSync("src/**/*.stories.{ts,tsx}", { cwd: import.meta.dirname }),
    ].sort(),
    tailwindcss: { cssConfigPath: "src/styles/globals.css" },
    // A declaration with only inline type specifiers has no runtime dependency.
    "boundaries/dependency-nodes": ["require", "dynamic-import"],
    "boundaries/additional-dependency-nodes": [
      {
        selector:
          "ImportDeclaration:matches([importKind=type], :has(ImportSpecifier):not(:has(ImportDefaultSpecifier, ImportNamespaceSpecifier, ImportSpecifier:not([importKind=type])))) > Literal",
        name: "import",
        kind: "type",
      },
      {
        selector:
          "ImportDeclaration:not([importKind=type], :has(ImportSpecifier):not(:has(ImportDefaultSpecifier, ImportNamespaceSpecifier, ImportSpecifier:not([importKind=type])))) > Literal",
        name: "import",
        kind: "value",
      },
      {
        selector:
          ":matches(ExportAllDeclaration, ExportNamedDeclaration):matches([exportKind=type], :has(ExportSpecifier):not(:has(ExportSpecifier:not([exportKind=type])))) > Literal",
        name: "export",
        kind: "type",
      },
      {
        selector:
          ":matches(ExportAllDeclaration, ExportNamedDeclaration):not([exportKind=type], :has(ExportSpecifier):not(:has(ExportSpecifier:not([exportKind=type])))) > Literal",
        name: "export",
        kind: "value",
      },
    ],
    "boundaries/files": [
      { category: "pure", pattern: PURE_FILES },
      { category: "story", pattern: STORY_FILES },
      { category: "css-module", pattern: "**/*.module.css" },
      { category: "design-system", pattern: "src/components/design-system/**" },
      { category: "app-component", pattern: "src/components/**" },
      { category: "feature", pattern: "src/features/**" },
      {
        category: "component-loose-private",
        pattern: "**/[A-Z]*/components/*.{ts,tsx,js,jsx}",
      },
    ],
    "boundaries/elements": [
      { type: "component", pattern: "[A-Z]*{,/components}" },
      {
        type: "component-private",
        pattern: "{fns,hooks,utils,types,constants,contexts,stores,lib}",
      },
    ],
  },
  overrides: [
    ...baseConfig.overrides,
    {
      files: ["**/fns/**/*"],
      excludeFiles: [
        "**/*.{test,spec,clienttest,servertest,stories,story}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}",
        "**/{__tests__,__mocks__,tests,test,__stories__,stories}/**",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/export-rules": [
          "error",
          {
            allow: [
              { kind: "function", max: 1, name: ["matchesFilename"] },
              "type",
            ],
          },
        ],
      },
    },
    {
      files: ["src/fns/formatting/**/*"],
      rules: {
        "@repo/export-rules": [
          "error",
          {
            allow: [
              {
                kind: "function",
                max: 1,
                name: ["^format[A-Z]", "matchesFilename"],
              },
              "type",
            ],
          },
        ],
      },
    },
    {
      files: [
        "**/fns/**/*.{test,spec,clienttest,servertest,stories,story}.{js,jsx,mjs,cjs,ts,tsx,mts,cts}",
        "**/fns/**/{__tests__,__mocks__,tests,test,__stories__,stories}/**",
      ],
      rules: { "@repo/export-rules": "off" },
    },
    {
      files: [
        "**/*.clienttest.ts",
        "**/*.test.ts",
        "**/*.spec.ts",
        "**/__tests__/**/*.ts",
      ],
      rules: {
        "react/static-components": "off",
      },
    },
    {
      files: [STORY_FILES],
      jsPlugins: ["eslint-plugin-storybook"],
      rules: {
        "react/rules-of-hooks": "off",
        "storybook/await-interactions": "warn",
        "storybook/context-in-play-function": "warn",
        "storybook/default-exports": "warn",
        "storybook/hierarchy-separator": "warn",
        "storybook/no-redundant-story-name": "warn",
        "storybook/no-renderer-packages": "warn",
        "storybook/prefer-pascal-case": "warn",
        "storybook/story-exports": "warn",
        "storybook/use-storybook-expect": "warn",
        "storybook/use-storybook-testing-library": "warn",
      },
    },
    {
      files: [".storybook/main.{js,cjs,mjs,ts}"],
      jsPlugins: ["eslint-plugin-storybook"],
      rules: {
        "storybook/no-uninstalled-addons": "warn",
      },
    },
    {
      files: [PURE_FILES],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-computed-imports": "error",
        "@repo/no-impure-browser-apis": "error",
        "no-restricted-globals": [
          "error",
          "fetch",
          "XMLHttpRequest",
          "WebSocket",
          "WebTransport",
          "EventSource",
          "open",
          "postMessage",
          "BroadcastChannel",
          "Worker",
          "SharedWorker",
          "localStorage",
          "sessionStorage",
          "indexedDB",
          "cookieStore",
          "caches",
          "location",
          "history",
          "require",
          "module",
        ],
      },
    },
    {
      files: ["src/**/*.stories.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/storybook-play-requires-test-name": "warn",
        "@repo/storybook-play-no-implementation-detail-assertions": "warn",
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      excludeFiles: [
        "src/**/*.clienttest.{ts,tsx}",
        "src/**/*.servertest.{ts,tsx}",
        "src/**/*.test.{ts,tsx}",
        "src/**/*.story.{ts,tsx}",
        "src/**/*.stories.{ts,tsx}",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-abstracted-overlay-trigger": [
          "warn",
          {
            overlayFamilies: [
              {
                module: "@/src/components/ui/dialog",
                root: "Dialog",
                trigger: "DialogTrigger",
                contents: ["DialogContent"],
              },
              {
                module: "@/src/components/ui/alert-dialog",
                root: "AlertDialog",
                trigger: "AlertDialogTrigger",
                contents: ["AlertDialogContent"],
              },
              {
                module: "@/src/components/ui/dropdown-menu",
                root: "DropdownMenu",
                trigger: "DropdownMenuTrigger",
                contents: ["DropdownMenuContent", "DropdownMenuSubContent"],
              },
              {
                module: "@/src/components/ui/drawer",
                root: "Drawer",
                trigger: "DrawerTrigger",
                contents: ["DrawerContent"],
              },
              {
                module: "@/src/components/ui/popover",
                root: "Popover",
                trigger: "PopoverTrigger",
                contents: ["PopoverContent"],
              },
              {
                module: "@/src/components/ui/sheet",
                root: "Sheet",
                trigger: "SheetTrigger",
                contents: ["SheetContent"],
              },
            ],
            overlayControllerFamilies: [
              {
                module:
                  "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController",
                root: "ConfirmationDialogController",
              },
              {
                module:
                  "@/src/components/design-system/DialogController/DialogController",
                root: "DialogController",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-empty-children-render-prop": "error",
      },
    },
    {
      files: [
        "**/*.ts",
        "**/*.tsx",
        "**/*.js",
        "**/*.jsx",
        "**/*.svelte",
        "**/*.vue",
      ],
      excludeFiles: [
        ".storybook/**/*",
        "src/**/__tests__/**",
        "src/**/__e2e__/**",
        "src/**/*.clienttest.{ts,tsx}",
        "src/**/*.servertest.{ts,tsx}",
      ],
      jsPlugins: ["eslint-plugin-tailwindcss"],
      rules: {
        "tailwindcss/classnames-order": "off",
        "tailwindcss/enforces-canonical-classname": "off",
        "tailwindcss/enforces-negative-arbitrary-values": "warn",
        "tailwindcss/enforces-shorthand": "off",
        "tailwindcss/important-modifier-suffix": "warn",
        "tailwindcss/no-arbitrary-value": "off",
        "tailwindcss/no-custom-classname": [
          "warn",
          {
            whitelist: [
              "io-message-header",
              "io-message-content",
              "ph-no-capture",
              "codeblock",
              "toaster",
              "toast",
              "playground-window",
              "layout",
              "drag-handle",
              "peer",
              "peer/menu-button",
              "cmdk-input-wrapper",
              "dialog-header",
              "dialog-footer",
            ],
          },
        ],
        "tailwindcss/no-contradicting-classname": "off",
        "tailwindcss/no-unnecessary-arbitrary-value": "off",
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-unnecessary-cn": [
          "warn",
          {
            importPath: "@/src/utils/tailwind",
          },
        ],
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      excludeFiles: ["src/**/*.stories.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/require-title-with-truncate": [
          "warn",
          {
            classNameFunctions: ["cn", "clsx"],
          },
        ],
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      excludeFiles: [
        "src/__tests__/**",
        "src/__e2e__/**",
        "src/**/*.clienttest.{ts,tsx}",
        "src/**/*.servertest.{ts,tsx}",
        "src/**/*.stories.{ts,tsx}",
        "src/components/layouts/**",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-null-render": "warn",
      },
    },
    {
      files: ["src/pages/**/*.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-null-render": "off",
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      excludeFiles: [
        "src/__tests__/**",
        "src/__e2e__/**",
        "src/**/*.clienttest.{ts,tsx}",
        "src/**/*.servertest.{ts,tsx}",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-style-props": "warn",
      },
    },
    {
      files: ["src/components/design-system/**/*.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-internal-barrel-files": [
          "error",
          {
            allowFrom: ["./{basename}.pure", "./{basename}.pure{extension}"],
          },
        ],
      },
    },
    {
      files: ["src/components/design-system/**/*.{ts,tsx}"],
      excludeFiles: [
        "src/components/design-system/internal/**",
        "src/components/design-system/fields/internal/**",
        "src/components/design-system/fields/SearchInput/**",
        "src/components/design-system/**/*.stories.{ts,tsx}",
        "src/components/design-system/**/*.clienttest.{ts,tsx}",
        "src/components/design-system/**/*.{test,spec}.{ts,tsx}",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-node-slot-props": [
          "error",
          {
            // loadingCell is the per-column placeholder Table shows while that column's data is loading (a Skeleton, or a column-specific loading cell).
            allowedPropNames: ["children", "loadingCell"],
          },
        ],
      },
    },
    {
      files: ["src/components/design-system/**/*.{ts,tsx}"],
      excludeFiles: [
        "src/components/design-system/charts/**",
        "src/components/design-system/factories/**",
        "src/components/design-system/fields/internal/**",
        "src/components/design-system/internal/**",
        "src/components/design-system/table/**",
        // Private fns sit one level under the component, not as their own PascalCase folder.
        "src/components/design-system/*/fns/*.{ts,tsx}",
        "src/components/design-system/fields/*/fns/*.{ts,tsx}",
      ],
      jsPlugins: ["eslint-plugin-check-file"],
      rules: {
        "check-file/folder-match-with-fex": [
          "warn",
          {
            "*.{ts,tsx}": "src/components/design-system/{*,fields/*}/",
          },
        ],
        "check-file/folder-naming-convention": [
          "warn",
          {
            "src/components/design-system/!(fields)/": "PASCAL_CASE",
            "src/components/design-system/fields/*/": "PASCAL_CASE",
          },
        ],
        "check-file/filename-naming-convention": [
          "warn",
          {
            "src/components/design-system/*/*.{ts,tsx}": "<0>",
            "src/components/design-system/fields/*/*.{ts,tsx}": "<0>",
          },
          {
            ignoreMiddleExtensions: true,
          },
        ],
      },
    },
    {
      files: ["**/*.{tsx,jsx}"],
      excludeFiles: [
        "src/pages/**",
        "src/app/**/layout.{tsx,jsx}",
        "src/components/design-system/**/*.stories.{ts,tsx}",
        "**/*.{test,spec,clienttest,servertest}.{tsx,jsx}",
        "**/{__tests__,__e2e__,tests,test}/**",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/component-file-structure": "warn",
      },
    },
    {
      files: [
        "src/components/design-system/*/*.{ts,tsx}",
        "src/components/design-system/fields/*/*.{ts,tsx}",
      ],
      excludeFiles: [
        "src/components/design-system/**/*.stories.{ts,tsx}",
        "src/components/design-system/charts/**",
        "src/components/design-system/table/**",
      ],
      rules: {
        "import/no-default-export": "warn",
      },
    },
    {
      files: ["src/components/design-system/**/*.{ts,tsx}"],
      excludeFiles: ["src/components/design-system/**/*.stories.tsx"],
      env: {
        browser: true,
      },
      jsPlugins: ["eslint-plugin-react-you-might-not-need-an-effect"],
      rules: {
        "react-you-might-not-need-an-effect/no-derived-state": "warn",
        "react-you-might-not-need-an-effect/no-chain-state-updates": "warn",
        "react-you-might-not-need-an-effect/no-event-handler": "warn",
        "react-you-might-not-need-an-effect/no-adjust-state-on-prop-change":
          "warn",
        "react-you-might-not-need-an-effect/no-reset-all-state-on-prop-change":
          "warn",
        "react-you-might-not-need-an-effect/no-pass-live-state-to-parent":
          "warn",
        "react-you-might-not-need-an-effect/no-pass-data-to-parent": "warn",
        "react-you-might-not-need-an-effect/no-external-store-subscription":
          "warn",
        "react-you-might-not-need-an-effect/no-initialize-state": "warn",
      },
    },
    {
      files: ["src/**/*.{ts,tsx,js,jsx}", PURE_FILES, STORY_FILES],
      jsPlugins: ["eslint-plugin-boundaries"],
      rules: {
        "boundaries/dependencies": [
          "error",
          {
            default: "allow",
            checkAllOrigins: true,
            checkUnknownLocals: true,
            checkInternals: true,
            policies: [...componentPrivacyPolicies, ...PURITY_POLICIES],
          },
        ],
      },
    },
    {
      // Oxlint replaces rule options per override, so this block repeats the
      // privacy policies. The import ban stays on non-story design-system files.
      // Stories are excluded here and still get privacy from the override above.
      files: ["src/components/design-system/**/*.{ts,tsx}"],
      excludeFiles: [STORY_FILES],
      jsPlugins: ["eslint-plugin-boundaries"],
      rules: {
        "boundaries/dependencies": [
          "error",
          {
            default: "allow",
            checkAllOrigins: true,
            checkUnknownLocals: true,
            checkInternals: true,
            policies: [
              {
                from: {
                  file: {
                    categories: "design-system",
                  },
                },
                disallow: {
                  to: {
                    file: {
                      categories: {
                        anyOf: ["app-component", "feature"],
                        noneOf: ["design-system"],
                      },
                    },
                  },
                },
                message:
                  "Design-system files must not import from the outer `src/components` tree or from `src/features`.",
              },
              ...componentPrivacyPolicies,
              ...PURITY_POLICIES,
            ],
          },
        ],
      },
    },
    {
      files: ["src/components/**/*.{ts,tsx}"],
      excludeFiles: ["src/components/**/*.stories.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-margin-on-root-elements": [
          "warn",
          {
            classNameFunctions: ["cn", "clsx"],
          },
        ],
      },
    },
    {
      files: ["src/features/in-app-agent/**/*.{ts,tsx}"],
      env: {
        browser: true,
      },
      jsPlugins: [
        "eslint-plugin-react-you-might-not-need-an-effect",
        "@repo/eslint-plugin",
      ],
      rules: {
        "react-you-might-not-need-an-effect/no-derived-state": "warn",
        "react-you-might-not-need-an-effect/no-chain-state-updates": "warn",
        "react-you-might-not-need-an-effect/no-event-handler": "warn",
        "react-you-might-not-need-an-effect/no-adjust-state-on-prop-change":
          "warn",
        "react-you-might-not-need-an-effect/no-reset-all-state-on-prop-change":
          "warn",
        "react-you-might-not-need-an-effect/no-pass-live-state-to-parent":
          "warn",
        "react-you-might-not-need-an-effect/no-pass-data-to-parent": "warn",
        "react-you-might-not-need-an-effect/no-external-store-subscription":
          "warn",
        "react-you-might-not-need-an-effect/no-initialize-state": "warn",
        "typescript/consistent-type-definitions": ["warn", "type"],
        "typescript/no-confusing-void-expression": "warn",
        "typescript/no-non-null-assertion": "warn",
        "typescript/no-meaningless-void-operator": "warn",
        "typescript/no-invalid-void-type": "warn",
        "typescript/no-unsafe-assignment": "warn",
        "typescript/return-await": ["warn", "in-try-catch"],
        curly: ["warn", "all"],
        "@repo/no-switch-statements": "warn",
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-raw-font-weight": "warn",
        "@repo/no-arbitrary-colors": "warn",
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-overlay-zindex": [
          "warn",
          {
            mode: "overlay-content",
          },
        ],
      },
    },
    {
      files: [
        "src/components/ui/dialog.tsx",
        "src/components/ui/alert-dialog.tsx",
        "src/components/ui/sheet.tsx",
        "src/components/ui/drawer.tsx",
        "src/components/ui/popover.tsx",
        "src/components/ui/dropdown-menu.tsx",
        "src/components/ui/select.tsx",
        "src/components/design-system/HoverCardController/HoverCardController.pure.tsx",
        "src/components/design-system/ControlledHoverCard/ControlledHoverCard.pure.tsx",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-overlay-zindex": [
          "warn",
          {
            mode: "wrapper",
          },
        ],
      },
    },
    {
      files: ["src/__tests__/**", "src/__e2e__/**", "**/*.servertest.ts"],
      rules: {
        "typescript/no-deprecated": "off",
      },
    },
    {
      files: ["**/*"],
      // The native rule also checks dynamic imports, unlike ESLint's original.
      jsPlugins: [
        { name: "eslint-js", specifier: "@repo/oxlint-config/eslint-rules" },
      ],
      rules: {
        "eslint-js/no-restricted-imports": [
          "warn",
          {
            patterns: [
              {
                regex: "^(lucide-react|react-icons)(/|$)",
                message:
                  "Import typed icons from @langfuse/icons, @langfuse/icons/si, or @langfuse/icons/tb instead.",
              },
              {
                regex: "^(\\.\\./)+(packages|ee|worker)/",
                message:
                  "Do not import other workspace packages via relative paths. Use the package entrypoints instead (e.g. @langfuse/shared/src/db, @langfuse/shared/src/server).",
              },
              {
                regex: "^@sentry/nextjs$",
                importNames: ["captureException", "captureMessage"],
                message:
                  "Do not capture directly — route through the reportError seam (@/src/utils/reportError) or a helper that wraps it (captureUnknownError, reportParserWorkerError), so one seam owns error classification. See the reportError doc comment and .agents/skills/sentry-instrumentation/SKILL.md.",
              },
              {
                regex: "^sonner(?:/|$)",
                importNames: ["toast", "default"],
                message:
                  "Use the notifications feature's typed toast helpers. Every toast must declare its static operation and errors/warnings must declare origin and category.",
              },
              {
                regex: "(^|/)design-system/internal(?:/|$)",
                message:
                  "Design-system internals may only be imported by other design-system components.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/components/design-system/**/*.{ts,tsx}"],
      rules: {
        "tailwindcss/no-contradicting-classname": "warn",
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                regex:
                  "(^|/)utils/tailwind(\\.[cm]?[jt]s)?$|^tailwind-merge(/|$)",
                message:
                  "Use component variants for mutually exclusive styles and clsx to compose non-conflicting classes. Do not import cn or tailwind-merge in the design system.",
              },
            ],
          },
        ],
        "eslint-js/no-restricted-imports": [
          "warn",
          {
            patterns: [
              {
                regex: "^(lucide-react|react-icons)(/|$)",
                message:
                  "Import typed icons from @langfuse/icons, @langfuse/icons/si, or @langfuse/icons/tb instead.",
              },
              {
                regex: "^(\\.\\./)+(packages|ee|worker)/",
                message:
                  "Do not import other workspace packages via relative paths. Use the package entrypoints instead (e.g. @langfuse/shared/src/db, @langfuse/shared/src/server).",
              },
              {
                regex: "^@sentry/nextjs$",
                importNames: ["captureException", "captureMessage"],
                message:
                  "Do not capture directly — route through the reportError seam (@/src/utils/reportError) or a helper that wraps it (captureUnknownError, reportParserWorkerError), so one seam owns error classification. See the reportError doc comment and .agents/skills/sentry-instrumentation/SKILL.md.",
              },
              {
                regex: "^sonner(?:/|$)",
                importNames: ["toast", "default"],
                message:
                  "Use the notifications feature's typed toast helpers. Every toast must declare its static operation and errors/warnings must declare origin and category.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/components/design-system/internal/**/*.{ts,tsx}"],
      jsPlugins: ["eslint-plugin-check-file"],
      rules: {
        "check-file/folder-naming-convention": [
          "warn",
          {
            "src/components/design-system/*/": "KEBAB_CASE",
            "src/components/design-system/internal/!(fns)/": "PASCAL_CASE",
          },
        ],
      },
    },
    {
      files: ["src/components/design-system/charts/internal/**/*.{ts,tsx}"],
      jsPlugins: ["eslint-plugin-check-file"],
      rules: {
        "check-file/folder-naming-convention": [
          "warn",
          {
            "src/components/design-system/*/": "KEBAB_CASE",
            "src/components/design-system/charts/*/": "KEBAB_CASE",
            "src/components/design-system/charts/internal/!(fns)/":
              "PASCAL_CASE",
          },
        ],
      },
    },
    {
      files: ["src/utils/reportError.ts", "instrumentation-client.ts"],
      rules: {
        "eslint-js/no-restricted-imports": [
          "warn",
          {
            patterns: [
              {
                regex: "^(lucide-react|react-icons)(/|$)",
                message:
                  "Import typed icons from @langfuse/icons, @langfuse/icons/si, or @langfuse/icons/tb instead.",
              },
              {
                regex: "^(\\.\\./)+(packages|ee|worker)/",
                message:
                  "Do not import other workspace packages via relative paths. Use the package entrypoints instead (e.g. @langfuse/shared/src/db, @langfuse/shared/src/server).",
              },
              {
                regex: "(^|/)design-system/internal(?:/|$)",
                message:
                  "Design-system internals may only be imported by other design-system components.",
              },
              {
                regex: "^sonner(?:/|$)",
                importNames: ["toast", "default"],
                message:
                  "Use the notifications feature's typed toast helpers. Every toast must declare its static operation and errors/warnings must declare origin and category.",
              },
            ],
          },
        ],
      },
    },
    {
      files: [
        "src/features/notifications/showErrorToast.tsx",
        "src/features/notifications/showSuccessToast.tsx",
        "src/features/notifications/showToast.tsx",
      ],
      rules: {
        "eslint-js/no-restricted-imports": [
          "warn",
          {
            patterns: [
              {
                regex: "^(lucide-react|react-icons)(/|$)",
                message:
                  "Import typed icons from @langfuse/icons, @langfuse/icons/si, or @langfuse/icons/tb instead.",
              },
              {
                regex: "^(\\.\\./)+(packages|ee|worker)/",
                message:
                  "Do not import other workspace packages via relative paths. Use the package entrypoints instead (e.g. @langfuse/shared/src/db, @langfuse/shared/src/server).",
              },
              {
                regex: "^@sentry/nextjs$",
                importNames: ["captureException", "captureMessage"],
                message:
                  "Do not capture directly — route through the reportError seam (@/src/utils/reportError) or a helper that wraps it (captureUnknownError, reportParserWorkerError), so one seam owns error classification. See the reportError doc comment and .agents/skills/sentry-instrumentation/SKILL.md.",
              },
              {
                regex: "(^|/)design-system/internal(?:/|$)",
                message:
                  "Design-system internals may only be imported by other design-system components.",
              },
            ],
          },
        ],
      },
    },
    {
      files: ["src/**/*.{ts,tsx}"],
      jsPlugins: [
        { name: "eslint-js", specifier: "@repo/oxlint-config/eslint-rules" },
      ],
      rules: {
        "eslint-js/no-restricted-syntax": [
          "warn",
          {
            selector: "ImportExpression[source.value=/^sonner(?:\\/|$)/]",
            message:
              "Use the notifications feature's typed toast helpers. Every toast must declare its static operation and errors/warnings must declare origin and category.",
          },
          {
            selector:
              "CallExpression[callee.name='require'][arguments.0.value=/^sonner(?:\\/|$)/]",
            message:
              "Use the notifications feature's typed toast helpers. Every toast must declare its static operation and errors/warnings must declare origin and category.",
          },
          {
            selector:
              "TSImportEqualsDeclaration[moduleReference.expression.value=/^sonner(?:\\/|$)/]",
            message:
              "Use the notifications feature's typed toast helpers. Every toast must declare its static operation and errors/warnings must declare origin and category.",
          },
        ],
      },
    },
    {
      // Flags new uses of the legacy ClickHouse builders and raw SQL entry points.
      files: ["src/**/*.{ts,tsx}"],
      excludeFiles: [
        "**/*.{test,spec,clienttest,servertest,stories,story}.{ts,tsx}",
        "**/{__tests__,__mocks__,tests,test,__stories__,stories}/**",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-restricted-clickhouse-imports": "error",
      },
    },
    {
      // Flags new imports or calls to `showSuccessToast` (and `showToast({ type: "SUCCESS" })`)
      // outside `SHOW_SUCCESS_TOAST_ALLOWLIST`. See `web/docs/error-feedback.md`.
      files: ["src/**/*.{ts,tsx}"],
      excludeFiles: [
        "**/*.{test,spec,clienttest,servertest,stories,story}.{ts,tsx}",
        "**/{__tests__,__mocks__,tests,test,__stories__,stories}/**",
        "src/features/notifications/showSuccessToast.tsx",
      ],
      jsPlugins: ["@repo/eslint-plugin"],
      rules: {
        "@repo/no-show-success-toast": [
          "error",
          {
            allow: SHOW_SUCCESS_TOAST_ALLOWLIST,
          },
        ],
      },
    },
  ],
});
