import type { ReactNode } from "react";
import { type IconComponent } from "@langfuse/icons";

import {
  Banner,
  type BannerAction,
} from "@/src/components/design-system/Banner/Banner";
import { cn } from "@/src/utils/tailwind";

const NOTICE_BANNER_VARIANTS = {
  neutral: "neutral",
  warning: "warning",
  danger: "error",
} as const;

/**
 * Composer-adjacent notice band. It takes the composer's side inset and ends
 * 8px above the next block.
 */
export function InAppAgentNotice({
  actions,
  children,
  icon,
  isExpanded,
  role,
  title,
  tone,
}: {
  actions?: ReadonlyArray<BannerAction>;
  children: ReactNode;
  /** Replaces the icon the tone comes with. */
  icon?: IconComponent;
  isExpanded: boolean;
  role: "status" | "alert";
  title?: string;
  tone: keyof typeof NOTICE_BANNER_VARIANTS;
}) {
  return (
    <div className="shrink-0 px-3 pb-2">
      <div className={cn(isExpanded && "mx-auto max-w-3xl")}>
        <Banner
          variant={NOTICE_BANNER_VARIANTS[tone]}
          role={role}
          title={title}
          icon={icon}
          actions={actions}
        >
          {children}
        </Banner>
      </div>
    </div>
  );
}
