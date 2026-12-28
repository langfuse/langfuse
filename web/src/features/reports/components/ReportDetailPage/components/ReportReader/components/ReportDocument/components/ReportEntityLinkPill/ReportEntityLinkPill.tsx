import { type MouseEvent } from "react";
import Link from "next/link";
import { type ObservationType } from "@langfuse/shared";
import { FileText, FolderCode } from "@langfuse/icons";
import { LangfuseEntityTypeIcon } from "@/src/components/design-system/LangfuseEntityTypeIcon/LangfuseEntityTypeIcon.pure";
import { assertUnreachable } from "@/src/utils/types";

export type ReportEntityPillIcon =
  | { kind: "trace" }
  | { kind: "observation"; observationType: ObservationType | null }
  | { kind: "session" }
  | { kind: "prompt" }
  | { kind: "skill" }
  | { kind: "document" };

function renderPillIcon(icon: ReportEntityPillIcon) {
  if (icon.kind === "trace") {
    return <LangfuseEntityTypeIcon type="TRACE" size="sm" />;
  }
  if (icon.kind === "observation") {
    return (
      <LangfuseEntityTypeIcon type={icon.observationType ?? "SPAN"} size="sm" />
    );
  }
  if (icon.kind === "session") {
    return <LangfuseEntityTypeIcon type="SESSION" size="sm" />;
  }
  if (icon.kind === "prompt") {
    return <LangfuseEntityTypeIcon type="PROMPT" size="sm" />;
  }
  if (icon.kind === "skill") {
    return <FolderCode size="sm" color="tertiary" aria-hidden />;
  }
  if (icon.kind === "document") {
    return <FileText size="sm" color="tertiary" aria-hidden />;
  }
  return assertUnreachable(icon);
}

export function ReportEntityLinkPill({
  href,
  label,
  title,
  icon,
  onClick,
}: {
  href: string;
  label: string;
  title?: string;
  icon: ReportEntityPillIcon;
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
}) {
  return (
    <span className="[&_a]:text-foreground inline-flex max-w-full align-middle [&_a]:font-normal [&_a]:no-underline">
      <Link
        href={href}
        title={title ?? label}
        onClick={onClick}
        data-report-entity-pill={onClick ? "" : undefined}
        className="bg-muted border-border text-foreground hover:bg-tertiary hover:border-border-contrast ring-offset-background focus-visible:ring-ring inline-flex h-5 max-w-full min-w-0 shrink-0 cursor-pointer items-center gap-1 rounded-sm border px-1.5 font-mono text-xs leading-none font-normal transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
      >
        <span className="inline-flex shrink-0 items-center">
          {renderPillIcon(icon)}
        </span>
        <span className="min-w-0 truncate py-0.5" title={title ?? label}>
          {label}
        </span>
      </Link>
    </span>
  );
}
