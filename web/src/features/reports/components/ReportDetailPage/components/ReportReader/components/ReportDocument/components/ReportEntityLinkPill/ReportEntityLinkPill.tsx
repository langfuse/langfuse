import { type MouseEvent } from "react";
import Link from "next/link";
import { type ObservationType } from "@langfuse/shared";
import { FileText, FolderCode } from "@langfuse/icons";
import { BadgeShell } from "@/src/components/design-system/Badge/Badge";
import { ItemTypeIcon } from "@/src/components/ItemBadge";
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
    return <ItemTypeIcon type="TRACE" size="sm" />;
  }
  if (icon.kind === "observation") {
    return <ItemTypeIcon type={icon.observationType ?? "SPAN"} size="sm" />;
  }
  if (icon.kind === "session") {
    return <ItemTypeIcon type="SESSION" size="sm" />;
  }
  if (icon.kind === "prompt") {
    return <ItemTypeIcon type="PROMPT" size="sm" />;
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
    <span className="inline-flex max-w-full align-middle [&_a]:font-normal [&_a]:no-underline">
      <BadgeShell asChild color="outline" size="md" interactive>
        <Link
          href={href}
          title={title ?? label}
          onClick={onClick}
          data-report-entity-pill={onClick ? "" : undefined}
        >
          <span className="inline-flex shrink-0 items-center">
            {renderPillIcon(icon)}
          </span>
          <span className="min-w-0 truncate py-0.5" title={title ?? label}>
            {label}
          </span>
        </Link>
      </BadgeShell>
    </span>
  );
}
