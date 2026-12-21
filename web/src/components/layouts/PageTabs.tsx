/* eslint-disable @repo/no-style-props */
import { type ComponentProps } from "react";
import { Tabs } from "@/src/components/design-system/Tabs/Tabs";
import { cn } from "@/src/utils/tailwind";
import { useRouter } from "next/router";
import { type ParsedUrlQuery } from "querystring";

type TabDefinition = {
  value: string;
  label: string;
  count?: number;
  href: string;
  onClick?: () => void;
  querySelector?: (
    query: ParsedUrlQuery,
  ) => Record<string, string | string[] | undefined>;
  disabled?: boolean | { disabledReason: string };
  icon?: ComponentProps<typeof Tabs.Trigger>["icon"];
};

export type PageTabsProps = {
  tabs: TabDefinition[];
  activeTab: string;
  className?: string;
  /** Horizontal scroll for narrow viewports (mobile). */
  scrollable?: boolean;
};

/**
 * The page-level tab strip (sub-navigation within a section). Extracted so both
 * the desktop page header and the mobile page-title block can render it.
 */
export const PageTabs = ({
  tabs,
  activeTab,
  className,
  scrollable = false,
}: PageTabsProps) => {
  const router = useRouter();
  return (
    <div className={cn(scrollable && "overflow-x-auto", className)}>
      <Tabs.List variant="underline">
        {tabs.map((tab) => (
          <Tabs.Trigger
            key={tab.value}
            href={{
              pathname: tab.href,
              query: tab.querySelector?.(router.query),
            }}
            active={tab.value === activeTab}
            onClick={tab.onClick}
            disabled={tab.disabled}
            icon={tab.icon}
            label={tab.label}
            count={tab.count}
          />
        ))}
      </Tabs.List>
    </div>
  );
};
