import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { FileText, Lock, MoreVertical, Trash2, Users } from "@langfuse/icons";
import { type ReportVisibility } from "@langfuse/shared";
import { Avatar } from "@/src/components/design-system/Avatar/Avatar";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Card } from "@/src/components/design-system/Card/Card";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { SkeletonText } from "@/src/components/design-system/SkeletonText/SkeletonText";
import { type AsyncTableData } from "@/src/components/design-system/table/Table";
import { buildLocalIsoDatePresentation } from "@/src/fns/dates/buildLocalIsoDatePresentation.pure";
import { type RouterOutputs } from "@/src/utils/api";
import { assertUnreachable } from "@/src/utils/types";

export type ReportOverviewItem = RouterOutputs["reports"]["list"][number];

type ReportCardGridProps = {
  reports: AsyncTableData<ReportOverviewItem[]>;
  getReportHref: (reportId: string) => string;
  currentUserId: string | undefined;
  deleteDisabled: { reason: string } | undefined;
  onRequestDelete: (target: { id: string; title: string }) => void;
};

const VISIBILITY_BADGES = {
  PRIVATE: { text: "Private", color: "outline", icon: Lock },
  PROJECT: { text: "Project", color: "filled", icon: Users },
} as const satisfies Record<
  ReportVisibility,
  { text: string; color: "outline" | "filled"; icon: typeof Lock }
>;

const LOADING_CARD_COUNT = 8;

export function ReportCardGrid({
  reports,
  getReportHref,
  currentUserId,
  deleteDisabled,
  onRequestDelete,
}: ReportCardGridProps) {
  if (reports.status === "loading") {
    return (
      <div className="flex-1 overflow-y-auto p-4">
        <div
          aria-busy="true"
          aria-label="Loading reports"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4"
        >
          {Array.from({ length: LOADING_CARD_COUNT }, (_, index) => (
            <ReportCardSkeleton key={index} />
          ))}
        </div>
      </div>
    );
  }

  if (reports.status === "error") {
    return (
      <div className="flex flex-1 items-center justify-center p-6">
        <InlineErrorState
          message="Couldn't load reports"
          description={reports.error}
        />
      </div>
    );
  }

  if (reports.status === "success") {
    return (
      <div className="flex-1 overflow-y-auto p-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {reports.data.map((report) => (
            <ReportDocumentCard
              key={report.id}
              report={report}
              href={getReportHref(report.id)}
              currentUserId={currentUserId}
              deleteDisabled={deleteDisabled}
              onRequestDelete={onRequestDelete}
            />
          ))}
        </div>
      </div>
    );
  }

  return assertUnreachable(reports);
}

function ReportDocumentCard({
  report,
  href,
  currentUserId,
  deleteDisabled,
  onRequestDelete,
}: {
  report: ReportOverviewItem;
  href: string;
  currentUserId: string | undefined;
  deleteDisabled: { reason: string } | undefined;
  onRequestDelete: (target: { id: string; title: string }) => void;
}) {
  const visibilityBadge = VISIBILITY_BADGES[report.visibility];
  const preparedUpdatedAt = buildLocalIsoDatePresentation({
    date: report.updatedAt,
  });
  const relativeUpdatedAt = formatDistanceToNow(report.updatedAt, {
    addSuffix: true,
  });

  const actionItems = deleteDisabled
    ? []
    : [
        {
          type: "item" as const,
          id: "delete",
          title: "Delete",
          icon: Trash2,
          variant: "destructive" as const,
          disabled:
            report.ownerId !== currentUserId
              ? {
                  reason: "Only the report creator can delete this report.",
                }
              : undefined,
          onClick: () =>
            onRequestDelete({
              id: report.id,
              title: report.title,
            }),
        },
      ];

  const ownerDisplayName =
    report.owner?.name?.trim() || report.owner?.email?.trim() || "Deleted user";

  return (
    <Card layout="fill">
      <div className="group hover:bg-accent/20 relative flex h-full flex-col transition-colors">
        {/* Google Docs–style document thumbnail preview */}
        <div className="bg-muted/40 dark:bg-muted/20 group-hover:bg-muted/55 dark:group-hover:bg-muted/30 relative h-44 overflow-hidden border-b px-3.5 pt-3.5 transition-colors">
          <ReportDocumentThumbnail
            title={report.title}
            preview={report.preview}
          />
        </div>

        {/* Metadata footer */}
        <div className="flex flex-1 flex-col justify-between gap-2.5 px-3.5 py-3">
          <div className="flex items-start justify-between gap-2">
            <Link
              href={href}
              title={report.title}
              className="ph-no-capture text-foreground group-hover:text-primary focus-visible:ring-ring min-w-0 flex-1 rounded-xs text-sm leading-snug font-bold no-underline after:absolute after:inset-0 after:z-0 focus-visible:ring-2 focus-visible:outline-hidden"
            >
              <span title={report.title} className="block truncate">
                {report.title}
              </span>
            </Link>
            <div className="relative z-10 shrink-0">
              {deleteDisabled ? (
                <DisabledActionTooltip label={deleteDisabled.reason}>
                  <IconButton
                    icon={MoreVertical}
                    label="Open actions menu"
                    size="sm"
                    variant="ghost"
                    disabled
                  />
                </DisabledActionTooltip>
              ) : (
                <DropdownMenu ariaLabel="Open actions menu" items={actionItems}>
                  {({ getTriggerProps }) => (
                    <IconButton
                      {...getTriggerProps()}
                      icon={MoreVertical}
                      label="Open actions menu"
                      size="sm"
                      variant="ghost"
                    />
                  )}
                </DropdownMenu>
              )}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              {report.owner ? (
                <span className="ph-no-capture inline-flex shrink-0">
                  <Avatar
                    size="sm"
                    displayName={ownerDisplayName}
                    email={report.owner.email ?? undefined}
                    src={report.owner.image ?? undefined}
                    tone="tinted"
                  />
                </span>
              ) : null}
              <span
                className="text-muted-foreground truncate text-xs"
                title={preparedUpdatedAt?.title}
              >
                Edited {relativeUpdatedAt}
              </span>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {report.preview.documentCount > 1 ? (
                <span
                  className="text-muted-foreground inline-flex items-center gap-1 font-mono text-xs"
                  title={`${report.preview.documentCount} documents`}
                >
                  <FileText size="sm" aria-hidden />
                  {report.preview.documentCount}
                </span>
              ) : null}
              <Badge
                size="sm"
                color={visibilityBadge.color}
                leadingIcon={visibilityBadge.icon}
                text={visibilityBadge.text}
              />
            </div>
          </div>
        </div>
      </div>
    </Card>
  );
}

function ReportDocumentThumbnail({
  title,
  preview,
}: {
  title: string;
  preview: ReportOverviewItem["preview"];
}) {
  const isMultiDocument = preview.documentCount > 1;
  const secondaryHeading = preview.headings.find(
    (heading) => heading.toLowerCase() !== title.trim().toLowerCase(),
  );
  const hasRealContent =
    Boolean(secondaryHeading) ||
    Boolean(preview.excerpt) ||
    preview.includesChart ||
    preview.includesTable;

  return (
    <div className="relative flex h-full w-full flex-col">
      {isMultiDocument ? (
        <div
          aria-hidden="true"
          className="bg-background/70 mx-2 -mb-1.5 h-2.5 shrink-0 rounded-t-md border border-b-0"
        />
      ) : null}

      <div className="bg-background flex min-h-0 flex-1 flex-col gap-2 overflow-hidden rounded-t-md border border-b-0 px-3 pt-3 pb-2 shadow-xs">
        <div className="ph-no-capture flex flex-col gap-1">
          <p className="text-foreground line-clamp-1 text-[11px] leading-tight font-bold">
            {title}
          </p>
          {secondaryHeading ? (
            <p className="text-foreground/75 line-clamp-1 text-[10px] leading-tight font-bold">
              {secondaryHeading}
            </p>
          ) : null}
          {preview.excerpt ? (
            <p className="text-muted-foreground line-clamp-3 text-[10px] leading-relaxed">
              {preview.excerpt}
            </p>
          ) : null}
        </div>

        {renderThumbnailVisual({
          includesChart: preview.includesChart,
          includesTable: preview.includesTable,
          hasRealContent,
        })}
      </div>
    </div>
  );
}

function renderThumbnailVisual({
  includesChart,
  includesTable,
  hasRealContent,
}: {
  includesChart: boolean;
  includesTable: boolean;
  hasRealContent: boolean;
}) {
  if (includesChart || includesTable) {
    return (
      <div aria-hidden="true" className="mt-auto flex items-stretch gap-2 pt-1">
        {includesChart ? <MiniChartPreview /> : null}
        {includesTable ? <MiniTablePreview /> : null}
      </div>
    );
  }
  if (!hasRealContent) {
    return (
      <div aria-hidden="true" className="flex flex-col gap-1.5 pt-1">
        <span className="bg-foreground/12 block h-1.5 w-4/5 rounded-full" />
        <span className="bg-foreground/8 block h-1.5 w-3/5 rounded-full" />
        <span className="bg-foreground/8 block h-1.5 w-2/3 rounded-full" />
      </div>
    );
  }
  return null;
}

function MiniChartPreview() {
  return (
    <div className="bg-muted/35 flex h-11 flex-1 items-end gap-1 rounded-xs border px-2 pt-2 pb-1.5">
      <span
        className="h-3.5 flex-1 rounded-t-[2px]"
        style={{
          backgroundColor:
            "color-mix(in oklch, var(--category-violet-highlight) 70%, hsl(var(--background)))",
        }}
      />
      <span
        className="h-6 flex-1 rounded-t-[2px]"
        style={{
          backgroundColor:
            "color-mix(in oklch, var(--category-blue-highlight) 70%, hsl(var(--background)))",
        }}
      />
      <span
        className="h-4.5 flex-1 rounded-t-[2px]"
        style={{
          backgroundColor:
            "color-mix(in oklch, var(--category-amber-highlight) 70%, hsl(var(--background)))",
        }}
      />
      <span
        className="h-7 flex-1 rounded-t-[2px]"
        style={{
          backgroundColor:
            "color-mix(in oklch, var(--category-violet-highlight) 70%, hsl(var(--background)))",
        }}
      />
    </div>
  );
}

function MiniTablePreview() {
  return (
    <div className="bg-muted/25 flex h-11 flex-1 flex-col justify-center gap-1 rounded-xs border px-2 py-1.5">
      <span className="bg-foreground/18 block h-1 w-full rounded-full" />
      <span className="bg-foreground/10 block h-1 w-4/5 rounded-full" />
      <span className="bg-foreground/10 block h-1 w-11/12 rounded-full" />
    </div>
  );
}

function ReportCardSkeleton() {
  return (
    <Card>
      <div className="flex flex-col">
        <div className="bg-muted/40 dark:bg-muted/20 h-44 border-b px-3.5 pt-3.5">
          <div className="bg-background flex h-full flex-col gap-2 rounded-t-md border border-b-0 p-3">
            <SkeletonText length={16} />
            <SkeletonText length={24} />
            <SkeletonText length={20} />
          </div>
        </div>
        <div className="flex flex-col gap-2.5 px-3.5 py-3">
          <SkeletonText length={18} />
          <div className="flex items-center justify-between gap-2">
            <SkeletonText length={14} />
            <SkeletonText length={8} />
          </div>
        </div>
      </div>
    </Card>
  );
}
