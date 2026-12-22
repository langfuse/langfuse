import {
  BookOpen,
  Contact,
  ShieldCheck,
  TextSearch,
  type IconComponent,
} from "@langfuse/icons";
import { LangfuseMark } from "@langfuse/icons/brand";
import {
  SiAsana,
  SiBox,
  SiClerk,
  SiClickhouse,
  SiCloudflare,
  SiDatadog,
  SiGithub,
  SiHubspot,
  SiIntercom,
  SiLinear,
  SiNetlify,
  SiNotion,
  SiPaypal,
  SiPrisma,
  SiSentry,
  SiSquare,
  SiStripe,
  SiUpstash,
  SiVercel,
  SiWix,
} from "@langfuse/icons/si";

import { env } from "@/src/env.mjs";
import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type {
  GatewayMcpCapability,
  GatewayMcpOAuthRegistrationMode,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

const PUBLIC_ASSETS = `${env.NEXT_PUBLIC_BASE_PATH ?? ""}/assets`;
const MCP_LOGOS = `${PUBLIC_ASSETS}/mcp-logos`;

export const GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES = [
  { id: "developer", label: "Developer" },
  { id: "cloud", label: "Cloud & data" },
  { id: "observability", label: "Observability" },
  { id: "productivity", label: "Productivity" },
  { id: "business", label: "Business & web" },
] as const;

export type GatewayMcpServerTemplateCategory =
  (typeof GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES)[number]["id"];

type GatewayMcpServerTemplateLogo =
  | { kind: "icon"; icon: IconComponent }
  | { kind: "image"; src: string; darkSrc?: string };

type GatewayMcpServerTemplateAuth =
  | { type: "NONE" }
  | {
      type: "API_KEY_SHARED" | "API_KEY_USER";
      headerName: string;
      headerPrefix: string;
    }
  | {
      type: "OAUTH_USER";
      registrationMode: GatewayMcpOAuthRegistrationMode;
      scopes?: string;
    };

export type GatewayMcpServerTemplate = {
  id: string;
  name: string;
  description: string;
  category: GatewayMcpServerTemplateCategory;
  logo: GatewayMcpServerTemplateLogo;
  docsUrl: string;
  setupNote?: string;
  defaultName: string;
  url: string;
  auth: GatewayMcpServerTemplateAuth;
  disabledCapabilities?: readonly GatewayMcpCapability[];
};

const OAUTH_USER_AUTOMATIC: GatewayMcpServerTemplateAuth = {
  type: "OAUTH_USER",
  registrationMode: "automatic",
};

const OAUTH_USER_STATIC: GatewayMcpServerTemplateAuth = {
  type: "OAUTH_USER",
  registrationMode: "static",
};

const NO_AUTH: GatewayMcpServerTemplateAuth = { type: "NONE" };

const iconLogo = (icon: IconComponent): GatewayMcpServerTemplateLogo => ({
  kind: "icon",
  icon,
});

const mcpSvgLogo = (
  slug: string,
  darkSlug?: string,
): GatewayMcpServerTemplateLogo => ({
  kind: "image",
  src: `${MCP_LOGOS}/${slug}.svg`,
  ...(darkSlug ? { darkSrc: `${MCP_LOGOS}/${darkSlug}.svg` } : {}),
});

/** Preconfigured remote Streamable HTTP MCP server templates. */
export const GATEWAY_MCP_SERVER_TEMPLATES: readonly GatewayMcpServerTemplate[] =
  [
    {
      id: "github",
      name: "GitHub",
      description: "Repositories, pull requests, issues and code search.",
      category: "developer",
      logo: iconLogo(SiGithub),
      docsUrl:
        "https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/customize-copilot/extend-copilot-with-tools-and-context/set-up-the-github-mcp-server",
      setupNote:
        "GitHub requires a pre-registered GitHub App or OAuth App for OAuth, or switch Authentication to API key with a personal access token.",
      defaultName: "github",
      url: "https://api.githubcopilot.com/mcp/",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "linear",
      name: "Linear",
      description: "Find, create and update issues, cycles and projects.",
      category: "productivity",
      logo: iconLogo(SiLinear),
      docsUrl: "https://linear.app/docs/mcp",
      defaultName: "linear",
      url: "https://mcp.linear.app/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "notion",
      name: "Notion",
      description: "Search, read and update workspace pages and databases.",
      category: "productivity",
      logo: iconLogo(SiNotion),
      docsUrl: "https://developers.notion.com/guides/mcp/build-mcp-client",
      defaultName: "notion",
      url: "https://mcp.notion.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "atlassian",
      name: "Atlassian",
      description: "Jira issues, Confluence pages and Rovo workspace search.",
      category: "productivity",
      logo: mcpSvgLogo("atlassian"),
      docsUrl:
        "https://developer.atlassian.com/cloud/rovo-mcp/guides/configuring-oauth-2-1/",
      defaultName: "atlassian",
      url: "https://mcp.atlassian.com/v2/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "slack",
      name: "Slack",
      description: "Search messages, read channels and post replies.",
      category: "productivity",
      logo: mcpSvgLogo("slack"),
      docsUrl: "https://docs.slack.dev/ai/slack-mcp-server/",
      setupNote:
        "Slack requires a pre-registered Slack app for OAuth (automatic client discovery is not supported).",
      defaultName: "slack",
      url: "https://mcp.slack.com/mcp",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "sentry",
      name: "Sentry",
      description: "Issues, stack traces, events and releases for debugging.",
      category: "observability",
      logo: iconLogo(SiSentry),
      docsUrl: "https://mcp.sentry.dev/",
      defaultName: "sentry",
      url: "https://mcp.sentry.dev/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "langfuse",
      name: "Langfuse",
      description: "Prompts, traces, datasets, scores and project metrics.",
      category: "observability",
      logo: iconLogo(LangfuseMark),
      docsUrl:
        "https://langfuse.com/docs/api-and-data-platform/features/mcp-server",
      setupNote:
        "Prefilled with this Langfuse instance's MCP endpoint. Enter your project secret key (sk-lf-...) or update Server URL to target another region or deployment.",
      defaultName: "langfuse",
      url: "https://cloud.langfuse.com/api/public/mcp",
      auth: {
        type: "API_KEY_SHARED",
        headerName: GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
        headerPrefix: GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
      },
    },
    {
      id: "posthog",
      name: "PostHog",
      description: "Product analytics, feature flags, errors and HogQL.",
      category: "observability",
      logo: mcpSvgLogo("posthog", "posthog-dark"),
      docsUrl: "https://posthog.com/docs/model-context-protocol",
      defaultName: "posthog",
      url: "https://mcp.posthog.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "datadog",
      name: "Datadog",
      description: "Logs, metrics, traces, monitors, dashboards and incidents.",
      category: "observability",
      logo: iconLogo(SiDatadog),
      docsUrl: "https://docs.datadoghq.com/mcp_server/setup/",
      setupNote:
        "Defaults to Datadog US1. Update Server URL for other sites, for example https://mcp.datadoghq.eu/v1/mcp for EU1 or https://mcp.us5.datadoghq.com/v1/mcp for US5.",
      defaultName: "datadog",
      url: "https://mcp.datadoghq.com/v1/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "splunk",
      name: "Splunk",
      description: "SPL searches, indexed data, saved searches and lookups.",
      category: "observability",
      // Splunk trademark guidelines prohibit third-party use of its logos without written consent.
      logo: iconLogo(TextSearch),
      docsUrl:
        "https://help.splunk.com/en/splunk-cloud-platform/mcp-server-for-splunk-platform/2.2/set-up-and-connect-to-splunk-mcp-server/connecting-to-the-mcp-server-and-settings",
      setupNote:
        "Requires the Splunk MCP Server app 1.3.1 or later. Replace Server URL with the endpoint shown in the app. Each user enters their own encrypted MCP token.",
      defaultName: "splunk",
      url: "https://<MCP_SERVER_ENDPOINT>",
      auth: {
        type: "API_KEY_USER",
        headerName: GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
        headerPrefix: GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
      },
    },
    {
      id: "incident-io",
      name: "incident.io",
      description: "Incidents, alerts, on-call schedules and post-mortems.",
      category: "observability",
      logo: mcpSvgLogo("incident-io"),
      docsUrl: "https://docs.incident.io/ai/remote-mcp",
      setupNote:
        "An incident.io admin must enable MCP under Settings > MCP and add your Langfuse domain to the allowed redirect domains.",
      defaultName: "incident-io",
      url: "https://mcp.incident.io/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "stripe",
      name: "Stripe",
      description: "Customers, invoices, payment links and documentation.",
      category: "business",
      logo: iconLogo(SiStripe),
      docsUrl: "https://docs.stripe.com/mcp",
      defaultName: "stripe",
      url: "https://mcp.stripe.com",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "figma",
      name: "Figma",
      description: "Design context, frames, variables and Code Connect.",
      category: "developer",
      logo: mcpSvgLogo("figma"),
      docsUrl:
        "https://developers.figma.com/docs/figma-mcp-server/remote-server-installation/",
      setupNote:
        "Figma restricts remote OAuth registration to approved clients. Enter your pre-registered Figma OAuth client credentials.",
      defaultName: "figma",
      url: "https://mcp.figma.com/mcp",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "cloudflare",
      name: "Cloudflare",
      description: "Workers, KV, R2, DNS and Cloudflare account APIs.",
      category: "cloud",
      logo: iconLogo(SiCloudflare),
      docsUrl:
        "https://developers.cloudflare.com/agents/model-context-protocol/cloudflare/servers-for-cloudflare/",
      defaultName: "cloudflare",
      url: "https://mcp.cloudflare.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "vercel",
      name: "Vercel",
      description: "Deployments, build logs, projects and domains.",
      category: "cloud",
      logo: iconLogo(SiVercel),
      docsUrl: "https://vercel.com/docs/agent-resources/vercel-mcp",
      defaultName: "vercel",
      url: "https://mcp.vercel.com",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "supabase",
      name: "Supabase",
      description: "Projects, Postgres tables, SQL queries and migrations.",
      category: "cloud",
      logo: mcpSvgLogo("supabase"),
      docsUrl: "https://supabase.com/docs/guides/ai-tools/mcp",
      defaultName: "supabase",
      url: "https://mcp.supabase.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "neon",
      name: "Neon",
      description: "Serverless Postgres branches, SQL and schema tuning.",
      category: "cloud",
      logo: mcpSvgLogo("neon"),
      docsUrl: "https://neon.com/docs/ai/neon-mcp-server",
      defaultName: "neon",
      url: "https://mcp.neon.tech/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "clickhouse",
      name: "ClickHouse",
      description: "ClickHouse Cloud services, tables, SQL queries and costs.",
      category: "cloud",
      logo: iconLogo(SiClickhouse),
      docsUrl:
        "https://clickhouse.com/docs/products/cloud/features/ai-ml/mcp/remote-mcp",
      setupNote:
        "Enable the remote MCP server for each service in the ClickHouse Cloud console under Connect > MCP before connecting.",
      defaultName: "clickhouse",
      url: "https://mcp.clickhouse.cloud/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "hex",
      name: "Hex",
      description: "Data questions, projects and analyses in your workspace.",
      category: "cloud",
      logo: mcpSvgLogo("hex"),
      docsUrl: "https://learn.hex.tech/docs/api-integrations/mcp-server",
      setupNote:
        "Defaults to app.hex.tech. Update Server URL to https://eu.hex.tech/mcp for EU workspaces, https://hc.hex.tech/mcp for HIPAA, or https://<tenant>.hex.tech/mcp for single-tenant deployments.",
      defaultName: "hex",
      url: "https://app.hex.tech/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "clerk",
      name: "Clerk",
      description: "Applications, users, organizations and Clerk SDK snippets.",
      category: "developer",
      logo: iconLogo(SiClerk),
      docsUrl: "https://clerk.com/docs/guides/ai/mcp/clerk-mcp-server",
      defaultName: "clerk",
      url: "https://mcp.clerk.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "prisma",
      name: "Prisma",
      description: "Prisma Postgres databases, backups and schema workflows.",
      category: "developer",
      logo: iconLogo(SiPrisma),
      docsUrl: "https://www.prisma.io/docs/ai/tools/mcp-server",
      defaultName: "prisma",
      url: "https://mcp.prisma.io/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "semgrep",
      name: "Semgrep",
      description: "Code security findings, scans, rules and remediation.",
      category: "developer",
      logo: mcpSvgLogo("semgrep"),
      docsUrl: "https://docs.semgrep.dev/mcp/authentication",
      setupNote:
        "Defaults to multi-tenant Semgrep. For single-tenant deployments, update Server URL to https://<tenant>.semgrep.dev/api/mcp.",
      defaultName: "semgrep",
      url: "https://semgrep.dev/api/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "hubspot",
      name: "HubSpot",
      description: "CRM contacts, companies, deals and engagement notes.",
      category: "business",
      logo: iconLogo(SiHubspot),
      docsUrl:
        "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server",
      setupNote:
        "HubSpot requires a pre-registered custom MCP OAuth app (automatic client discovery is not supported).",
      defaultName: "hubspot",
      url: "https://mcp.hubspot.com",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "salesforce",
      name: "Salesforce",
      description: "Query, create and update CRM records and custom objects.",
      category: "business",
      // Salesforce trademark guidelines prohibit third-party use of its logos without written permission.
      logo: iconLogo(Contact),
      docsUrl:
        "https://developer.salesforce.com/docs/platform/hosted-mcp-servers/guide/client-connection-overview.html",
      setupNote:
        "Salesforce requires an activated SObject All server and an agent registered in the Headless Toolkit App. For sandboxes, update Server URL to https://api.salesforce.com/platform/mcp/v1/sandbox/platform/sobject-all.",
      defaultName: "salesforce",
      url: "https://api.salesforce.com/platform/mcp/v1/platform/sobject-all",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "gong",
      name: "Gong",
      description: "Sales calls, transcripts and account and deal insights.",
      category: "business",
      logo: mcpSvgLogo("gong"),
      docsUrl:
        "https://help.gong.io/docs/create-an-integration-to-connect-to-the-mcp-server",
      setupNote:
        "Gong requires a tech admin to create an MCP server integration with registration type Manual. Enter its client ID and secret.",
      defaultName: "gong",
      url: "https://mcp.gong.io/mcp",
      auth: {
        ...OAUTH_USER_STATIC,
        scopes: "mcp:read mcp:write",
      },
    },
    {
      id: "asana",
      name: "Asana",
      description: "Tasks, projects, portfolios and team status updates.",
      category: "productivity",
      logo: iconLogo(SiAsana),
      docsUrl:
        "https://developers.asana.com/docs/integrating-with-asanas-mcp-server",
      setupNote:
        "Asana requires a pre-registered OAuth app (automatic client discovery is not supported).",
      defaultName: "asana",
      url: "https://mcp.asana.com/v2/mcp",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "paypal",
      name: "PayPal",
      description: "Orders, invoices, disputes, subscriptions and payouts.",
      category: "business",
      logo: iconLogo(SiPaypal),
      docsUrl: "https://developer.paypal.com/ai-tools/mcp-server",
      defaultName: "paypal",
      url: "https://mcp.paypal.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "intercom",
      name: "Intercom",
      description: "Customer conversations, contacts, tickets and help center.",
      category: "business",
      logo: iconLogo(SiIntercom),
      docsUrl: "https://developers.intercom.com/docs/guides/mcp",
      setupNote:
        "Defaults to Intercom US. Update Server URL to https://mcp.eu.intercom.com/mcp for EU workspaces, or switch to API key with a Bearer token.",
      defaultName: "intercom",
      url: "https://mcp.intercom.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "pylon",
      name: "Pylon",
      description:
        "Support issues, customer accounts, tasks and knowledge base.",
      category: "business",
      logo: mcpSvgLogo("pylon"),
      docsUrl: "https://docs.usepylon.com/pylon-docs/integrations/pylon-mcp",
      defaultName: "pylon",
      url: "https://mcp.usepylon.com/",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "ashby",
      name: "Ashby",
      description: "Candidates, jobs, applications and interview schedules.",
      category: "business",
      logo: mcpSvgLogo("ashby"),
      docsUrl: "https://docs.ashbyhq.com/ashby-mcp-server-beta",
      setupNote:
        "An Ashby org admin must first enable MCP Server under Admin > Organization Setup > Opt-In Features.",
      defaultName: "ashby",
      url: "https://mcp.ashbyhq.com/mcp/v1",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "vanta",
      name: "Vanta",
      description:
        "Compliance tests, controls, vulnerabilities and frameworks.",
      category: "business",
      // Vanta trademark guidelines prohibit third-party use of its logos without express permission.
      logo: iconLogo(ShieldCheck),
      docsUrl: "https://developer.vanta.com/docs/vanta-mcp",
      setupNote:
        "Defaults to Vanta US. Update Server URL to https://mcp.eu.vanta.com/mcp for EU or https://mcp.aus.vanta.com/mcp for Australia.",
      defaultName: "vanta",
      url: "https://mcp.vanta.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "miro",
      name: "Miro",
      description: "Collaborative boards, diagrams, sticky notes and docs.",
      category: "productivity",
      logo: mcpSvgLogo("miro"),
      docsUrl: "https://developers.miro.com/docs/miro-mcp",
      defaultName: "miro",
      url: "https://mcp.miro.com/",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "monday",
      name: "Monday.com",
      description: "Boards, items, updates and workflow automation.",
      category: "productivity",
      logo: mcpSvgLogo("monday"),
      docsUrl: "https://developer.monday.com/apps/docs/mcp",
      defaultName: "monday",
      url: "https://mcp.monday.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "box",
      name: "Box",
      description: "Enterprise files, folders, search and document AI.",
      category: "productivity",
      logo: iconLogo(SiBox),
      docsUrl: "https://developer.box.com/guides/box-mcp",
      setupNote:
        "Box requires pre-registered Box Integration Credentials enabled by a Box admin (automatic client discovery is not supported).",
      defaultName: "box",
      url: "https://mcp.box.com",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "circleback",
      name: "Circleback",
      description: "Meeting notes, transcripts, action items and calendar.",
      category: "productivity",
      logo: { kind: "image", src: `${MCP_LOGOS}/circleback.png` },
      docsUrl: "https://circleback.ai/docs/support/platform/circleback-mcp",
      defaultName: "circleback",
      url: "https://circleback.ai/api/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "square",
      name: "Square",
      description: "Payments, catalog items, orders and merchant accounts.",
      category: "business",
      logo: iconLogo(SiSquare),
      docsUrl: "https://developer.squareup.com/docs/mcp",
      setupNote:
        "Square restricts dynamic client registration to allowlisted redirect hostnames. Switch to a pre-registered OAuth client if discovery is rejected.",
      defaultName: "square",
      url: "https://mcp.squareup.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "ramp",
      name: "Ramp",
      description: "Card transactions, bills, reimbursements and spend data.",
      category: "business",
      logo: mcpSvgLogo("ramp", "ramp-dark"),
      docsUrl: "https://docs.ramp.com/developer-api/v1/guides/ramp-mcp-remote",
      setupNote:
        "Ramp restricts OAuth to allowlisted redirect URIs. Ask Ramp to allowlist your Langfuse URL followed by /api/ai-gateway/mcp/oauth/callback before connecting.",
      defaultName: "ramp",
      url: "https://mcp.ramp.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "wix",
      name: "Wix",
      description: "Wix sites, apps, CMS collections and platform docs.",
      category: "business",
      logo: iconLogo(SiWix),
      docsUrl:
        "https://dev.wix.com/docs/api-reference/articles/ai-tools/wix-mcp/about-the-wix-mcp",
      defaultName: "wix",
      url: "https://mcp.wix.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "netlify",
      name: "Netlify",
      description: "Sites, builds, environment variables and deploys.",
      category: "cloud",
      logo: iconLogo(SiNetlify),
      docsUrl:
        "https://docs.netlify.com/build/build-with-ai/netlify-mcp-server/",
      defaultName: "netlify",
      url: "https://netlify-mcp.netlify.app/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "upstash",
      name: "Upstash",
      description: "Serverless Redis databases, commands and usage metrics.",
      category: "cloud",
      logo: iconLogo(SiUpstash),
      docsUrl: "https://upstash.com/docs/redis/integrations/mcp",
      defaultName: "upstash",
      url: "https://mcp.upstash.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "context7",
      name: "Context7",
      description: "Up-to-date library documentation and code examples.",
      category: "developer",
      logo: mcpSvgLogo("context7"),
      docsUrl: "https://context7.com/docs/resources/all-clients",
      defaultName: "context7",
      url: "https://mcp.context7.com/mcp",
      auth: NO_AUTH,
    },
    {
      id: "deepwiki",
      name: "DeepWiki",
      description: "Architecture wikis and Q&A over public GitHub repos.",
      category: "developer",
      logo: mcpSvgLogo("deepwiki"),
      docsUrl: "https://docs.devin.ai/work-with-devin/deepwiki-mcp",
      defaultName: "deepwiki",
      url: "https://mcp.deepwiki.com/mcp",
      auth: NO_AUTH,
    },
    {
      id: "huggingface",
      name: "Hugging Face",
      description: "Models, datasets, Spaces and research papers.",
      category: "developer",
      logo: { kind: "image", src: `${PUBLIC_ASSETS}/huggingface-logo.svg` },
      docsUrl: "https://github.com/huggingface/hf-mcp-server",
      defaultName: "huggingface",
      url: "https://huggingface.co/mcp",
      auth: NO_AUTH,
    },
    {
      id: "tavily",
      name: "Tavily",
      description: "Real-time web search, extraction and site crawling.",
      category: "business",
      logo: mcpSvgLogo("tavily"),
      docsUrl: "https://docs.tavily.com/documentation/mcp",
      defaultName: "tavily",
      url: "https://mcp.tavily.com/mcp/",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "firecrawl",
      name: "Firecrawl",
      description: "Web scraping, crawling, structured extraction and search.",
      category: "business",
      logo: mcpSvgLogo("firecrawl"),
      docsUrl: "https://docs.firecrawl.dev/mcp-server",
      defaultName: "firecrawl",
      url: "https://mcp.firecrawl.dev/v2/mcp-oauth",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "apify",
      name: "Apify",
      description: "Web scraping Actors, browser automation and datasets.",
      category: "business",
      logo: mcpSvgLogo("apify"),
      docsUrl: "https://docs.apify.com/mcp",
      defaultName: "apify",
      url: "https://mcp.apify.com",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "langfuse-docs",
      name: "Langfuse Docs",
      description: "Public Langfuse documentation, SDK guides and API docs.",
      category: "productivity",
      logo: iconLogo(LangfuseMark),
      docsUrl: "https://langfuse.com/docs/docs-mcp",
      defaultName: "langfuse-docs",
      url: "https://langfuse.com/api/mcp",
      auth: NO_AUTH,
    },
    {
      id: "microsoft-learn",
      name: "Microsoft Learn",
      description: "Official Microsoft and Azure documentation search.",
      category: "productivity",
      // Microsoft trademark guidelines prohibit third-party use of its logos without a formal license.
      logo: iconLogo(BookOpen),
      docsUrl: "https://learn.microsoft.com/en-us/training/support/mcp",
      defaultName: "microsoft-learn",
      url: "https://learn.microsoft.com/api/mcp",
      auth: NO_AUTH,
    },
  ];
