import type { IconComponent } from "@langfuse/icons";
import {
  ApifyColorMark,
  AtlassianColorMark,
  ClerkColorMark,
  CloudflareColorMark,
  Context7ColorMark,
  DeepWikiMark,
  FigmaColorMark,
  FirecrawlColorMark,
  HuggingFaceColorMark,
  LangfuseMark,
  MicrosoftColorMark,
  MiroColorMark,
  MondayColorMark,
  NeonColorMark,
  PayPalColorMark,
  PostHogColorMark,
  PylonColorMark,
  SemgrepColorMark,
  SlackColorMark,
  SupabaseColorMark,
  TavilyColorMark,
} from "@langfuse/icons/brand";
import {
  SiAsana,
  SiBox,
  SiGithub,
  SiHubspot,
  SiIntercom,
  SiLinear,
  SiNetlify,
  SiNotion,
  SiPrisma,
  SiSentry,
  SiSquare,
  SiStripe,
  SiUpstash,
  SiVercel,
  SiWix,
} from "@langfuse/icons/si";

import {
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
  GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
} from "@/src/features/ai-gateway/constants/gatewayMcpServers";
import type {
  GatewayMcpCapability,
  GatewayMcpOAuthRegistrationMode,
} from "@/src/features/ai-gateway/types/gatewayMcpServer";

export const GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES = [
  { id: "developer", label: "Developer" },
  { id: "cloud", label: "Cloud & data" },
  { id: "observability", label: "Observability" },
  { id: "productivity", label: "Productivity" },
  { id: "business", label: "Business & web" },
] as const;

export type GatewayMcpServerTemplateCategory =
  (typeof GATEWAY_MCP_SERVER_TEMPLATE_CATEGORIES)[number]["id"];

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
  recommended?: boolean;
  icon: IconComponent;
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

/** Preconfigured remote Streamable HTTP MCP server templates. */
export const GATEWAY_MCP_SERVER_TEMPLATES: readonly GatewayMcpServerTemplate[] =
  [
    {
      id: "github",
      name: "GitHub",
      description: "Repositories, pull requests, issues and code search.",
      category: "developer",
      recommended: true,
      icon: SiGithub,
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
      recommended: true,
      icon: SiLinear,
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
      recommended: true,
      icon: SiNotion,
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
      icon: AtlassianColorMark,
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
      icon: SlackColorMark,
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
      icon: SiSentry,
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
      icon: LangfuseMark,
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
      icon: PostHogColorMark,
      docsUrl: "https://posthog.com/docs/model-context-protocol",
      defaultName: "posthog",
      url: "https://mcp.posthog.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "stripe",
      name: "Stripe",
      description: "Customers, invoices, payment links and documentation.",
      category: "business",
      icon: SiStripe,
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
      icon: FigmaColorMark,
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
      icon: CloudflareColorMark,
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
      icon: SiVercel,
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
      icon: SupabaseColorMark,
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
      icon: NeonColorMark,
      docsUrl: "https://neon.com/docs/ai/neon-mcp-server",
      defaultName: "neon",
      url: "https://mcp.neon.tech/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "clerk",
      name: "Clerk",
      description: "Applications, users, organizations and Clerk SDK snippets.",
      category: "developer",
      icon: ClerkColorMark,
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
      icon: SiPrisma,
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
      icon: SemgrepColorMark,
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
      icon: SiHubspot,
      docsUrl:
        "https://developers.hubspot.com/docs/apps/developer-platform/build-apps/integrate-with-the-remote-hubspot-mcp-server",
      setupNote:
        "HubSpot requires a pre-registered custom MCP OAuth app (automatic client discovery is not supported).",
      defaultName: "hubspot",
      url: "https://mcp.hubspot.com",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "asana",
      name: "Asana",
      description: "Tasks, projects, portfolios and team status updates.",
      category: "productivity",
      icon: SiAsana,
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
      icon: PayPalColorMark,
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
      icon: SiIntercom,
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
      icon: PylonColorMark,
      docsUrl: "https://docs.usepylon.com/pylon-docs/integrations/pylon-mcp",
      defaultName: "pylon",
      url: "https://mcp.usepylon.com/",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "miro",
      name: "Miro",
      description: "Collaborative boards, diagrams, sticky notes and docs.",
      category: "productivity",
      icon: MiroColorMark,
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
      icon: MondayColorMark,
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
      icon: SiBox,
      docsUrl: "https://developer.box.com/guides/box-mcp",
      setupNote:
        "Box requires pre-registered Box Integration Credentials enabled by a Box admin (automatic client discovery is not supported).",
      defaultName: "box",
      url: "https://mcp.box.com",
      auth: OAUTH_USER_STATIC,
    },
    {
      id: "square",
      name: "Square",
      description: "Payments, catalog items, orders and merchant accounts.",
      category: "business",
      icon: SiSquare,
      docsUrl: "https://developer.squareup.com/docs/mcp",
      setupNote:
        "Square restricts dynamic client registration to allowlisted redirect hostnames. Switch to a pre-registered OAuth client if discovery is rejected.",
      defaultName: "square",
      url: "https://mcp.squareup.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "wix",
      name: "Wix",
      description: "Wix sites, apps, CMS collections and platform docs.",
      category: "business",
      icon: SiWix,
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
      icon: SiNetlify,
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
      icon: SiUpstash,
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
      icon: Context7ColorMark,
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
      icon: DeepWikiMark,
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
      icon: HuggingFaceColorMark,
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
      icon: TavilyColorMark,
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
      icon: FirecrawlColorMark,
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
      icon: ApifyColorMark,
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
      icon: LangfuseMark,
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
      icon: MicrosoftColorMark,
      docsUrl: "https://learn.microsoft.com/en-us/training/support/mcp",
      defaultName: "microsoft-learn",
      url: "https://learn.microsoft.com/api/mcp",
      auth: NO_AUTH,
    },
  ];
