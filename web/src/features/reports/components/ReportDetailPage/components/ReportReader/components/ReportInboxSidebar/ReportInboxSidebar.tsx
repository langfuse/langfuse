import { useState } from "react";
import { reportDocumentHref } from "../../fns/reportDocumentHref";
import Link from "next/link";
import { ArrowUpDown } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { type RouterOutputs } from "@/src/utils/api";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { cn } from "@/src/utils/tailwind";
import { getReportProperties } from "../../fns/getReportProperties";

type Report = RouterOutputs["reports"]["view"];
type InboxLayout = Extract<Report["layout"], { kind: "inbox" }>;

const propertyBadgeColors = {
  danger: "error",
  neutral: "filled",
  info: "info",
  success: "success",
  warning: "warning",
} as const;

export function ReportInboxSidebar({
  layout,
  documents,
  documentId,
  reportPath,
  revision,
  search,
}: {
  layout: InboxLayout;
  documents: Report["documents"];
  documentId?: string;
  reportPath: string;
  revision?: number;
  search?: string;
}) {
  const [sort, setSort] = useState("");
  const propertyDisplay = layout.propertyDisplay;
  const sortFields =
    propertyDisplay ??
    Array.from(
      new Set(
        documents.flatMap(({ properties }) =>
          isPropertyRecord(properties) ? Object.keys(properties) : [],
        ),
      ),
      (key) => ({ key, label: key }),
    );
  const sortField = sortFields.find(({ key }) => key === sort.slice(1));
  const sortOptions = [
    { id: "", title: "Report order" },
    ...sortFields.flatMap(({ key, label }) => [
      { id: `+${key}`, title: `${label} ascending` },
      { id: `-${key}`, title: `${label} descending` },
    ]),
  ];
  const sortedDocuments = sortField
    ? [...documents].sort((left, right) =>
        compareProperty(
          sortableProperty(left.properties, sortField.key),
          sortableProperty(right.properties, sortField.key),
          sort.startsWith("-"),
        ),
      )
    : documents;
  return (
    <nav
      aria-label="Report documents"
      className="bg-surface max-h-44 shrink-0 overflow-y-auto border-b md:max-h-none md:w-64 md:border-r md:border-b-0"
    >
      <div className="bg-surface sticky top-0 z-10 flex items-center justify-between border-b px-3 py-2">
        <h2 className="text-muted-foreground text-xs font-bold">Documents</h2>
        {sortFields.length > 0 && (
          <DropdownMenu
            ariaLabel="Sort documents"
            placement="bottom-end"
            noCapture
            items={sortOptions.map(({ id, title }) => ({
              id: id || "report-order",
              title,
              type: "checkbox",
              checked: id === (sortField ? sort : ""),
              closeOnCheckedChange: true,
              onCheckedChange: () => setSort(id),
            }))}
          >
            {({ getTriggerProps }) => (
              <IconButton
                icon={ArrowUpDown}
                label="Sort documents"
                {...getTriggerProps()}
              />
            )}
          </DropdownMenu>
        )}
      </div>
      <ul className="space-y-0.5 p-1.5">
        {sortedDocuments.map(({ documentId: id, title, properties }) => {
          const entries = getReportProperties(properties, propertyDisplay);
          return (
            <li key={id}>
              <Link
                href={reportDocumentHref(reportPath, id, revision, search)}
                aria-current={id === documentId ? "page" : undefined}
                className="hover:bg-accent/60 focus-visible:ring-ring aria-[current=page]:bg-accent block w-full rounded-md px-2.5 py-2 text-sm focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
              >
                <span className="block truncate" title={title}>
                  {title}
                </span>
                {entries.length > 0 && (
                  <dl className="text-muted-foreground mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
                    {entries.map(({ key, label, text, tone, inboxAlign }) => (
                      <div
                        key={key}
                        className={cn(
                          "flex max-w-full min-w-0 items-center gap-1",
                          tone && "shrink-0",
                          inboxAlign === "end" && "ml-auto shrink-0",
                        )}
                      >
                        <dt className="text-muted-foreground shrink-0">
                          {label}:
                        </dt>
                        <dd className="min-w-0">
                          {tone ? (
                            <Badge
                              size="sm"
                              text={text ?? ""}
                              color={propertyBadgeColors[tone]}
                            />
                          ) : (
                            <span className="block truncate" title={text}>
                              {text}
                            </span>
                          )}
                        </dd>
                      </div>
                    ))}
                  </dl>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

function isPropertyRecord(
  properties: unknown,
): properties is Record<string, unknown> {
  return (
    !!properties && typeof properties === "object" && !Array.isArray(properties)
  );
}

function sortableProperty(
  properties: Report["documents"][number]["properties"],
  key: string,
) {
  if (!isPropertyRecord(properties)) return undefined;

  const value = Object.prototype.propertyIsEnumerable.call(properties, key)
    ? properties[key]
    : undefined;
  if (
    typeof value === "string" ||
    typeof value === "number" ||
    typeof value === "boolean"
  )
    return value;
}

const propertyCollator = new Intl.Collator(undefined, { numeric: true });

function compareProperty(
  left: ReturnType<typeof sortableProperty>,
  right: ReturnType<typeof sortableProperty>,
  descending: boolean,
) {
  if (left === undefined) return right === undefined ? 0 : 1;
  if (right === undefined) return -1;
  if (typeof left !== typeof right) {
    const order = propertyCollator.compare(typeof left, typeof right);
    return descending ? -order : order;
  }
  const order =
    typeof left === "number" && typeof right === "number"
      ? left - right
      : propertyCollator.compare(String(left), String(right));
  return descending ? -order : order;
}
