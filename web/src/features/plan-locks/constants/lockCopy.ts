import {
  Braces,
  Globe,
  Image,
  type IconComponent,
  Receipt,
} from "@langfuse/icons";

import { planLineIcons } from "@/src/ee/features/billing/constants/planLineIcons";

import { type LockId } from "@/src/features/plan-locks/types";

const DOCS = "https://langfuse.com/docs";

/** Where Enterprise is sold. */
export const TALK_TO_US_HREF = "https://langfuse.com/talk-to-us";

/** Where a customer on the top plan asks for more. */
export const SUPPORT_HREF = "https://langfuse.com/support";

type FeatureCopy = {
  /** What the user can do with it, one sentence without its full stop. */
  value: string;
  /** The feature's name, for "<label> is a <plan> feature." */
  label: string;
  isPlural: boolean;
  /** What a role lock says the user's role can't do. */
  action: string;
  /** A locked page's heading: what the user gets. */
  title: string;
  /** A locked page's one line on why it matters, from the feature's docs. */
  description: string;
  docsHref: string;
  icon: IconComponent;
};

type LimitCopy = {
  /** The counted thing, singular and plural. */
  noun: [string, string];
  /** What a role lock says the user's role can't do. */
  action: string;
  /** What the user wants more of, after "To": "create more", "invite more people". */
  more: string;
};

/** The words every lock is shown with. */
export const lockCopy = {
  "annotation-queues": {
    noun: ["queue", "queues"],
    action: "create annotation queues",
    more: "create more",
  },
  alerts: {
    noun: ["alert", "alerts"],
    action: "create alerts",
    more: "create more",
  },
  members: {
    noun: ["seat", "seats"],
    action: "invite members",
    more: "invite more people",
  },
  "data-history": {
    noun: ["day of history", "days of history"],
    action: "see this range",
    more: "see further back",
  },
  "project-roles": {
    value: "Give each person access to only their projects",
    label: "Project roles",
    isPlural: true,
    action: "set project roles",
    title: "Give people a different role on each project",
    description:
      "Keep someone a Viewer on one project and an Admin on another.",
    docsHref: `${DOCS}/administration/rbac#project-level-roles`,
    icon: planLineIcons.rbac,
  },
  "data-retention": {
    value: "Delete traces automatically after the number of days you set",
    label: "Data retention",
    isPlural: false,
    action: "change data retention",
    title: "Choose how long your data is kept",
    description:
      "Delete traces, observations, scores and media automatically after the days you set.",
    docsHref: `${DOCS}/administration/data-retention`,
    icon: planLineIcons["data-retention"],
  },
  "protected-labels": {
    value: "Only admins and owners can move or delete labels like production",
    label: "Protected prompt labels",
    isPlural: true,
    action: "change protected labels",
    title: "Keep production prompts safe from accidental changes",
    description:
      "Only admins and owners can move or delete labels like production.",
    docsHref: `${DOCS}/prompt-management/features/prompt-version-control#protected-prompt-labels`,
    icon: planLineIcons["protected-labels"],
  },
  "admin-api": {
    value: "Manage projects and members from your own scripts",
    label: "The Admin API",
    isPlural: false,
    action: "manage organization API keys",
    title: "Automate your organization with the Admin API",
    description:
      "Create projects and manage members and their roles from your own scripts.",
    docsHref: `${DOCS}/administration/scim-and-org-api`,
    icon: Braces,
  },
  "spend-alerts": {
    value: "Get an email when your bill passes an amount you set",
    label: "Spend alerts",
    isPlural: true,
    action: "create spend alerts",
    title: "Hear before a bill surprises you",
    description: "Get an email when your bill passes an amount you set.",
    docsHref: `${DOCS}/administration/spend-alerts`,
    icon: Receipt,
  },
  groups: {
    value: "Sync teams from your identity provider and give each a role",
    label: "Groups",
    isPlural: true,
    action: "manage groups",
    title: "Manage access with your identity provider's groups",
    description:
      "Sync groups over SCIM and give each one a role on the organization or a project.",
    docsHref: `${DOCS}/administration/scim-and-org-api#scim-groups`,
    icon: planLineIcons.scim,
  },
  sso: {
    value:
      "Make everyone on your domain sign in through Okta, Entra ID or any OIDC provider",
    label: "SSO",
    isPlural: false,
    action: "configure SSO",
    title: "Sign in with Okta, Entra ID or any OIDC provider",
    description:
      "Verify your domain, connect your identity provider and require SSO for everyone on it.",
    docsHref: `${DOCS}/administration/authentication-and-sso#sso`,
    icon: planLineIcons.sso,
  },
  "verified-domains": {
    value:
      "Verify a domain over DNS, then require SSO for everyone who signs in with it",
    label: "Verified domains",
    isPlural: true,
    action: "manage verified domains",
    title: "Prove your company owns its domains",
    description:
      "Verify a domain over DNS, then require SSO for everyone who signs in with it.",
    docsHref: `${DOCS}/administration/authentication-and-sso#verify-domain`,
    icon: Globe,
  },
  "blob-exports": {
    value:
      "Send your traces to your own S3, Azure or Google Cloud bucket on a schedule",
    label: "Scheduled exports",
    isPlural: true,
    action: "configure blob storage exports",
    title: "Export traces to your own bucket",
    description:
      "Scheduled exports to S3, Google Cloud Storage or Azure, as often as every 20 minutes.",
    docsHref: `${DOCS}/api-and-data-platform/features/export-to-blob-storage`,
    icon: planLineIcons["blob-export"],
  },
  "audit-logs": {
    value: "See who changed what, and when, for security reviews",
    label: "Audit logs",
    isPlural: true,
    action: "view audit logs",
    title: "See who changed what, and when",
    description:
      "Every change to projects, members, keys and settings, for security reviews, compliance and incident investigations.",
    docsHref: `${DOCS}/administration/audit-logs`,
    icon: planLineIcons["audit-logs"],
  },
  "external-media": {
    value:
      "Show images and files from your own S3 bucket in traces, without copying them",
    label: "External media",
    isPlural: false,
    action: "configure external media storage",
    title: "Show media that stays in your S3 bucket",
    description:
      "Add s3:// links to traces and Langfuse shows the files without copying them.",
    docsHref: `${DOCS}/observability/features/multi-modality#external-s3-media`,
    icon: Image,
  },
} satisfies Record<LockId, FeatureCopy | LimitCopy>;

export type { FeatureCopy, LimitCopy };
