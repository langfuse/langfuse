import styles from "./gatewayMcpServerLogoColors.module.css";

/**
 * Brand tints for single-color Simple Icons marks. Static SVGs carry their own
 * fills, and officially monochrome brands (github, notion, vercel, clickhouse,
 * square, wix) intentionally inherit `currentColor` for light/dark theme contrast.
 */
export const GATEWAY_MCP_ICON_COLOR_CLASSES: Partial<Record<string, string>> = {
  linear: styles.linear,
  sentry: styles.sentry,
  stripe: styles.stripe,
  cloudflare: styles.cloudflare,
  datadog: styles.datadog,
  clerk: styles.clerk,
  prisma: styles.prisma,
  hubspot: styles.hubspot,
  asana: styles.asana,
  paypal: styles.paypal,
  intercom: styles.intercom,
  box: styles.box,
  netlify: styles.netlify,
  upstash: styles.upstash,
};

/** Horizontal marks whose ~2:1 aspect ratio needs a wider box to match square icons' visual weight. */
export const GATEWAY_MCP_WIDE_ICON_IDS: ReadonlySet<string> = new Set([
  "langfuse",
  "langfuse-docs",
  "cloudflare",
  "posthog",
  "semgrep",
  "monday",
  "box",
  "wix",
]);
