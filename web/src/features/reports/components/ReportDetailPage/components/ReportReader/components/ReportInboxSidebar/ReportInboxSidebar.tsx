import {
  type CSSProperties,
  Fragment,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useRef,
  useState,
} from "react";
import { reportDocumentHref } from "../../fns/reportDocumentHref";
import Link from "next/link";
import { ArrowUpDown } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { type RouterOutputs } from "@/src/utils/api";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { OverflowList } from "@/src/components/design-system/OverflowList/OverflowList";
import { cn } from "@/src/utils/tailwind";
import { getReportProperties } from "../../fns/getReportProperties";

type Report = RouterOutputs["reports"]["view"];
type InboxLayout = Extract<Report["layout"], { kind: "inbox" }>;

const DEFAULT_SIDEBAR_WIDTH_PX = 256;
const MIN_SIDEBAR_WIDTH_PX = 200;
const MAX_SIDEBAR_WIDTH_PX = 480;
const MIN_DOCUMENT_WIDTH_PX = 280;
const KEYBOARD_STEP_PX = 24;
const SIDEBAR_WIDTH_STORAGE_KEY = "reportInboxSidebarWidthPx";

const propertyBadgeColors = {
  danger: "error",
  neutral: "filled",
  info: "info",
  success: "success",
  warning: "warning",
} as const;

function clampSidebarWidth(widthPx: number, maxWidthPx: number) {
  return Math.min(
    Math.max(Math.round(widthPx), MIN_SIDEBAR_WIDTH_PX),
    maxWidthPx,
  );
}

function readStoredSidebarWidth() {
  if (typeof window === "undefined") return DEFAULT_SIDEBAR_WIDTH_PX;
  try {
    const raw = window.localStorage.getItem(SIDEBAR_WIDTH_STORAGE_KEY);
    if (!raw) return DEFAULT_SIDEBAR_WIDTH_PX;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed)) return DEFAULT_SIDEBAR_WIDTH_PX;
    return clampSidebarWidth(parsed, MAX_SIDEBAR_WIDTH_PX);
  } catch {
    return DEFAULT_SIDEBAR_WIDTH_PX;
  }
}

function writeStoredSidebarWidth(widthPx: number) {
  try {
    window.localStorage.setItem(SIDEBAR_WIDTH_STORAGE_KEY, String(widthPx));
  } catch {
    // Ignore storage quota or private browsing errors.
  }
}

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
  const [widthPx, setWidthPx] = useState(readStoredSidebarWidth);
  const [isResizing, setIsResizing] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const stopResizeRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      stopResizeRef.current?.();
    };
  }, []);

  const getMaxWidthPx = () => {
    const parentWidth = containerRef.current?.parentElement?.clientWidth;
    if (!parentWidth) return MAX_SIDEBAR_WIDTH_PX;
    return Math.min(
      MAX_SIDEBAR_WIDTH_PX,
      Math.max(MIN_SIDEBAR_WIDTH_PX, parentWidth - MIN_DOCUMENT_WIDTH_PX),
    );
  };

  const handleResizePointerDown = (
    event: ReactPointerEvent<HTMLDivElement>,
  ) => {
    if (event.button !== 0) return;
    event.preventDefault();
    stopResizeRef.current?.();

    const startX = event.clientX;
    const startWidth = containerRef.current?.offsetWidth ?? widthPx;
    const maxWidthPx = getMaxWidthPx();
    let currentWidth = startWidth;
    const controller = new AbortController();

    const cleanup = () => {
      controller.abort();
      document.body.style.removeProperty("user-select");
      document.body.style.removeProperty("cursor");
      stopResizeRef.current = null;
      setIsResizing(false);
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      currentWidth = clampSidebarWidth(
        startWidth + (moveEvent.clientX - startX),
        maxWidthPx,
      );
      setWidthPx(currentWidth);
    };

    const onPointerUp = () => {
      cleanup();
      writeStoredSidebarWidth(currentWidth);
    };

    const onPointerCancel = () => {
      cleanup();
      setWidthPx(startWidth);
    };

    window.addEventListener("pointermove", onPointerMove, {
      signal: controller.signal,
    });
    window.addEventListener("pointerup", onPointerUp, {
      signal: controller.signal,
    });
    window.addEventListener("pointercancel", onPointerCancel, {
      signal: controller.signal,
    });
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ew-resize";
    stopResizeRef.current = cleanup;
    setIsResizing(true);
  };

  const handleResizeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const maxWidthPx = getMaxWidthPx();
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      const next = clampSidebarWidth(widthPx - KEYBOARD_STEP_PX, maxWidthPx);
      setWidthPx(next);
      writeStoredSidebarWidth(next);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      const next = clampSidebarWidth(widthPx + KEYBOARD_STEP_PX, maxWidthPx);
      setWidthPx(next);
      writeStoredSidebarWidth(next);
    } else if (event.key === "Home") {
      event.preventDefault();
      const next = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH_PX, maxWidthPx);
      setWidthPx(next);
      writeStoredSidebarWidth(next);
    }
  };

  const handleResizeDoubleClick = () => {
    const next = clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH_PX, getMaxWidthPx());
    setWidthPx(next);
    writeStoredSidebarWidth(next);
  };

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
  const sidebarWidthStyle = {
    "--report-inbox-width": `${widthPx}px`,
  } as CSSProperties;

  return (
    <div
      ref={containerRef}
      style={sidebarWidthStyle}
      className={cn(
        "relative flex shrink-0 flex-col md:w-[clamp(200px,var(--report-inbox-width),max(200px,calc(100%-280px)))]",
        isResizing && "select-none",
      )}
    >
      <nav
        aria-label="Report documents"
        className="bg-surface max-h-44 min-h-0 flex-1 overflow-y-auto border-b md:max-h-none md:border-r md:border-b-0"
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
            const leadingEntries = entries.filter(
              (entry) => entry.inboxAlign !== "end",
            );
            const trailingEntries = entries.filter(
              (entry) => entry.inboxAlign === "end",
            );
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
                    <div className="mt-1 flex min-w-0 items-center gap-2">
                      {leadingEntries.length > 0 && (
                        <div className="min-w-0 flex-1">
                          <OverflowList
                            additionalOverflowCount={0}
                            spacing="compact"
                            minVisible={1}
                            items={leadingEntries}
                            getKey={(entry) => entry.key}
                            renderItem={(entry, { getItemProps }) => (
                              <span {...getItemProps()}>
                                {renderInboxProperty(entry)}
                              </span>
                            )}
                            renderOverflow={({
                              hiddenItems,
                              overflowItemCount,
                            }) => (
                              <CustomTooltip
                                content={
                                  <div className="flex flex-col gap-1">
                                    {hiddenItems.map((entry) => (
                                      <div key={entry.key}>
                                        {renderInboxProperty(entry)}
                                      </div>
                                    ))}
                                  </div>
                                }
                              >
                                {({ getTriggerProps }) => (
                                  <span
                                    {...getTriggerProps()}
                                    className="inline-flex"
                                  >
                                    <Badge
                                      size="sm"
                                      color="filled"
                                      text={`+${overflowItemCount}`}
                                    />
                                  </span>
                                )}
                              </CustomTooltip>
                            )}
                          />
                        </div>
                      )}
                      {trailingEntries.length > 0 && (
                        <div className="ml-auto flex shrink-0 items-center gap-2">
                          {trailingEntries.map((entry) => (
                            <Fragment key={entry.key}>
                              {renderInboxProperty(entry)}
                            </Fragment>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize documents sidebar"
        aria-valuemin={MIN_SIDEBAR_WIDTH_PX}
        aria-valuemax={MAX_SIDEBAR_WIDTH_PX}
        aria-valuenow={widthPx}
        tabIndex={0}
        onPointerDown={handleResizePointerDown}
        onKeyDown={handleResizeKeyDown}
        onDoubleClick={handleResizeDoubleClick}
        className="group/resize absolute inset-y-0 -right-1.5 z-20 hidden w-3 cursor-ew-resize touch-none justify-center focus-visible:outline-hidden md:flex"
      >
        <div
          aria-hidden="true"
          className={cn(
            "h-full w-1 rounded-full transition-colors",
            "group-hover/resize:bg-muted-foreground/40 group-focus-visible/resize:bg-muted-foreground/50",
            isResizing ? "bg-muted-foreground/60" : "bg-transparent",
          )}
        />
      </div>
    </div>
  );
}

function renderInboxProperty(
  entry: ReturnType<typeof getReportProperties>[number],
) {
  return (
    <span className="text-muted-foreground flex max-w-full min-w-0 items-center gap-1 text-xs">
      <span className="shrink-0">{entry.label}:</span>
      {entry.tone ? (
        <Badge
          size="sm"
          text={entry.text ?? ""}
          color={propertyBadgeColors[entry.tone]}
        />
      ) : (
        <span className="min-w-0 truncate" title={entry.text}>
          {entry.text}
        </span>
      )}
    </span>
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
