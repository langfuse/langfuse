import {
  BookOpen,
  Database,
  FileCode,
  Flame,
  Globe,
  Library,
  type IconComponent,
} from "@langfuse/icons";
import { LangfuseMark } from "@langfuse/icons/brand";
import {
  SiCloudflare,
  SiGithub,
  SiHuggingface,
  SiNetlify,
  SiNotion,
  SiPosthog,
  SiSentry,
  SiSupabase,
  SiUpstash,
  SiVercel,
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
  { id: "developer_tools", label: "Developer tools" },
  { id: "cloud", label: "Cloud & databases" },
  { id: "observability", label: "Observability & analytics" },
  { id: "knowledge", label: "Knowledge & web" },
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
    }
  | {
      type: "OAUTH_CLIENT_CREDENTIALS";
      tokenUrl?: string;
      scopes?: string;
    };

export type GatewayMcpServerTemplate = {
  id: string;
  name: string;
  description: string;
  category: GatewayMcpServerTemplateCategory;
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

const NO_AUTH: GatewayMcpServerTemplateAuth = { type: "NONE" };

/** Preconfigured remote Streamable HTTP MCP servers verified to support MCP 2026-07-28. */
export const GATEWAY_MCP_SERVER_TEMPLATES: readonly GatewayMcpServerTemplate[] =
  [
    {
      id: "github",
      name: "GitHub",
      description: "Repositories, pull requests, issues and code search.",
      category: "developer_tools",
      icon: SiGithub,
      docsUrl:
        "https://docs.github.com/en/copilot/how-tos/copilot-in-your-ide/customize-copilot/extend-copilot-with-tools-and-context/set-up-the-github-mcp-server",
      setupNote:
        "GitHub requires a pre-registered GitHub App or OAuth App for OAuth, or switch Authentication to API key with a personal access token.",
      defaultName: "github",
      url: "https://api.githubcopilot.com/mcp/",
      auth: {
        type: "OAUTH_USER",
        registrationMode: "static",
      },
    },
    {
      id: "notion",
      name: "Notion",
      description: "Search, read and update workspace pages and databases.",
      category: "knowledge",
      icon: SiNotion,
      docsUrl: "https://developers.notion.com/guides/mcp/build-mcp-client",
      defaultName: "notion",
      url: "https://mcp.notion.com/mcp",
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
        "Defaults to Langfuse Cloud EU. Update Server URL for US (us.cloud.langfuse.com), JP, HIPAA, or self-hosted deployments, and enter your project secret key (sk-lf-...).",
      defaultName: "langfuse",
      url: "https://cloud.langfuse.com/api/public/mcp",
      auth: {
        type: "API_KEY_SHARED",
        headerName: GATEWAY_MCP_DEFAULT_AUTH_HEADER_NAME,
        headerPrefix: GATEWAY_MCP_DEFAULT_AUTH_HEADER_PREFIX,
      },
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
      id: "posthog",
      name: "PostHog",
      description: "Product analytics, feature flags, errors and HogQL.",
      category: "observability",
      icon: SiPosthog,
      docsUrl: "https://posthog.com/docs/model-context-protocol",
      defaultName: "posthog",
      url: "https://mcp.posthog.com/mcp",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "cloudflare",
      name: "Cloudflare",
      description: "Workers, KV, R2, DNS and Cloudflare account APIs.",
      category: "cloud",
      icon: SiCloudflare,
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
      icon: SiSupabase,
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
      icon: Database,
      docsUrl: "https://neon.com/docs/ai/neon-mcp-server",
      defaultName: "neon",
      url: "https://mcp.neon.tech/mcp",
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
      category: "developer_tools",
      icon: BookOpen,
      docsUrl: "https://context7.com/docs/resources/all-clients",
      defaultName: "context7",
      url: "https://mcp.context7.com/mcp",
      auth: NO_AUTH,
    },
    {
      id: "deepwiki",
      name: "DeepWiki",
      description: "Architecture wikis and Q&A over public GitHub repos.",
      category: "developer_tools",
      icon: Library,
      docsUrl: "https://docs.devin.ai/work-with-devin/deepwiki-mcp",
      defaultName: "deepwiki",
      url: "https://mcp.deepwiki.com/mcp",
      auth: NO_AUTH,
    },
    {
      id: "huggingface",
      name: "Hugging Face",
      description: "Models, datasets, Spaces and research papers.",
      category: "developer_tools",
      icon: SiHuggingface,
      docsUrl: "https://github.com/huggingface/hf-mcp-server",
      defaultName: "huggingface",
      url: "https://huggingface.co/mcp",
      auth: NO_AUTH,
    },
    {
      id: "firecrawl",
      name: "Firecrawl",
      description: "Web scraping, crawling, structured extraction and search.",
      category: "knowledge",
      icon: Flame,
      docsUrl: "https://docs.firecrawl.dev/mcp-server",
      defaultName: "firecrawl",
      url: "https://mcp.firecrawl.dev/v2/mcp-oauth",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "apify",
      name: "Apify",
      description: "Web scraping Actors, browser automation and datasets.",
      category: "knowledge",
      icon: Globe,
      docsUrl: "https://docs.apify.com/mcp",
      defaultName: "apify",
      url: "https://mcp.apify.com",
      auth: OAUTH_USER_AUTOMATIC,
    },
    {
      id: "langfuse-docs",
      name: "Langfuse Docs",
      description: "Public Langfuse documentation, SDK guides and API docs.",
      category: "knowledge",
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
      category: "knowledge",
      icon: FileCode,
      docsUrl: "https://learn.microsoft.com/en-us/training/support/mcp",
      defaultName: "microsoft-learn",
      url: "https://learn.microsoft.com/api/mcp",
      auth: NO_AUTH,
    },
  ];
