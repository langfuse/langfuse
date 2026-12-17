import { ArrowUpRight } from "@langfuse/icons";

import { Button } from "@/src/components/design-system/Button/Button";

export type GatewayAnalyticsSectionHeaderProps = {
  title: string;
  description?: string;
  action?: {
    text: string;
    href: string;
  };
};

export function GatewayAnalyticsSectionHeader({
  title,
  description,
  action,
}: GatewayAnalyticsSectionHeaderProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex min-w-0 flex-col gap-0.5">
        <h2 className="text-foreground text-base leading-6 font-bold tracking-tight">
          {title}
        </h2>
        {description ? (
          <p className="text-muted-foreground text-sm">{description}</p>
        ) : null}
      </div>
      {action ? (
        <Button
          variant="ghost"
          size="sm"
          text={action.text}
          href={action.href}
          icon={ArrowUpRight}
        />
      ) : null}
    </div>
  );
}
