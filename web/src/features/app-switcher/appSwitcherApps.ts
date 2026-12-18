type AppSwitcherApp = {
  id: string;
  title: string;
  description: string;
  /** Absent for the app the user is in. */
  href?: string;
  /** Partner lockup shown at the end of the row. */
  logo?: {
    alt: string;
    src: string;
    darkSrc: string;
    width: number;
    height: number;
  };
};

/** The ClickHouse apps, with the names, descriptions and links the app switcher of the other ClickHouse apps uses. */
export const APP_SWITCHER_APPS: AppSwitcherApp[] = [
  {
    id: "databases",
    title: "Databases",
    description: "Manage ClickHouse and Postgres",
    href: "https://console.clickhouse.cloud",
  },
  {
    id: "agents",
    title: "Agents",
    description: "Talk to your data, build agents",
    href: "https://ai.clickhouse.cloud",
  },
  {
    id: "observability",
    title: "Observability",
    description: "Logs, metrics, and traces",
    href: "https://hyperdx.clickhouse.cloud",
  },
  {
    id: "ai-engineering",
    title: "AI engineering",
    description: "Agent evals and observability",
    logo: {
      alt: "Langfuse",
      src: "/assets/app-switcher/langfuse-wordart.svg",
      darkSrc: "/assets/app-switcher/langfuse-wordart-dark.svg",
      width: 61,
      height: 14,
    },
  },
  {
    id: "security",
    title: "Security",
    description: "Unified security data platform",
    href: "https://clickhouse.com/security#request-access",
    logo: {
      alt: "RunReveal",
      src: "/assets/app-switcher/runreveal.svg",
      darkSrc: "/assets/app-switcher/runreveal-dark.svg",
      width: 61,
      height: 11.9659,
    },
  },
];
