import {
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { flushSync } from "react-dom";
import { reportDocumentHref } from "../../fns/reportDocumentHref";
import Link from "next/link";
import { ArrowUpDown } from "@langfuse/icons";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { DropdownMenu } from "@/src/components/design-system/DropdownMenu/DropdownMenu";
import { type RouterOutputs } from "@/src/utils/api";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip";
import { cn } from "@/src/utils/tailwind";
import { getReportProperties } from "../../../../../../fns/getReportProperties";

type Report = RouterOutputs["reports"]["view"];
type InboxLayout = Extract<Report["layout"], { kind: "inbox" }>;
type PropertyEntry = ReturnType<typeof getReportProperties>[number];

const DEFAULT_SIDEBAR_WIDTH_PX = 256;
const MIN_SIDEBAR_WIDTH_PX = 200;
const MAX_SIDEBAR_WIDTH_PX = 480;
const MIN_DOCUMENT_WIDTH_PX = 280;
const KEYBOARD_STEP_PX = 24;
const SIDEBAR_WIDTH_STORAGE_KEY = "reportInboxSidebarWidthPx";
const PROPERTY_COLUMN_GAP_PX = 8;
const MAX_PROPERTY_COLUMN_WIDTH_PX = 160;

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

const sidebarWidthListeners = new Set<() => void>();
let fallbackSidebarWidthPx: number | null = null;

function subscribeSidebarWidth(listener: () => void) {
  sidebarWidthListeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === SIDEBAR_WIDTH_STORAGE_KEY) {
      fallbackSidebarWidthPx = null;
      listener();
    }
  };
  window.addEventListener("storage", onStorage);
  return () => {
    sidebarWidthListeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

function readStoredSidebarWidth() {
  if (fallbackSidebarWidthPx !== null) return fallbackSidebarWidthPx;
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
    fallbackSidebarWidthPx = null;
  } catch {
    fallbackSidebarWidthPx = widthPx;
  }
  sidebarWidthListeners.forEach((listener) => listener());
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
  const storedWidthPx = useSyncExternalStore(
    subscribeSidebarWidth,
    readStoredSidebarWidth,
    () => DEFAULT_SIDEBAR_WIDTH_PX,
  );
  const [dragWidthPx, setDragWidthPx] = useState<number | null>(null);
  const widthPx = dragWidthPx ?? storedWidthPx;
  const isResizing = dragWidthPx !== null;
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
      setDragWidthPx(null);
    };

    const onPointerMove = (moveEvent: PointerEvent) => {
      currentWidth = clampSidebarWidth(
        startWidth + (moveEvent.clientX - startX),
        maxWidthPx,
      );
      setDragWidthPx(currentWidth);
    };

    const onPointerUp = () => {
      writeStoredSidebarWidth(currentWidth);
      cleanup();
    };

    const onPointerCancel = () => {
      cleanup();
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
    setDragWidthPx(startWidth);
  };

  const handleResizeKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const maxWidthPx = getMaxWidthPx();
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      writeStoredSidebarWidth(
        clampSidebarWidth(widthPx - KEYBOARD_STEP_PX, maxWidthPx),
      );
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      writeStoredSidebarWidth(
        clampSidebarWidth(widthPx + KEYBOARD_STEP_PX, maxWidthPx),
      );
    } else if (event.key === "Home") {
      event.preventDefault();
      writeStoredSidebarWidth(
        clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH_PX, maxWidthPx),
      );
    }
  };

  const handleResizeDoubleClick = () => {
    writeStoredSidebarWidth(
      clampSidebarWidth(DEFAULT_SIDEBAR_WIDTH_PX, getMaxWidthPx()),
    );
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
  const documentRows = sortedDocuments.map((doc) => {
    const entries = getReportProperties(doc.properties, propertyDisplay);
    return {
      doc,
      entries,
      byKey: new Map(entries.map((entry) => [entry.key, entry] as const)),
    };
  });
  const presentKeys = new Set(
    documentRows.flatMap(({ entries }) => entries.map((entry) => entry.key)),
  );
  const columnKeys = sortFields
    .map((field) => field.key)
    .filter((key) => presentKeys.has(key));
  const measurementSamples = (() => {
    const seen = new Set<string>();
    const samples: Array<{
      id: string;
      colIndex: number;
      entry: PropertyEntry;
    }> = [];
    for (const { byKey } of documentRows) {
      columnKeys.forEach((key, colIndex) => {
        const entry = byKey.get(key);
        if (!entry) return;
        const id = `${colIndex}\u0000${entry.label}\u0000${entry.text ?? ""}\u0000${entry.tone ?? ""}`;
        if (seen.has(id)) return;
        seen.add(id);
        samples.push({ id, colIndex, entry });
      });
    }
    return samples;
  })();
  const { measurementRef, overflowBadgeRef, colWidths, visibleColumnCount } =
    useAlignedPropertyColumns(
      columnKeys.length,
      measurementSamples.map((sample) => sample.id).join("\u0001"),
    );
  const visibleKeys = columnKeys.slice(0, visibleColumnCount);
  const hiddenKeys = columnKeys.slice(visibleColumnCount);
  const hasHiddenColumns = hiddenKeys.length > 0;
  const rowGridStyle: CSSProperties = {
    gridTemplateColumns: (() => {
      if (colWidths.length >= visibleKeys.length && visibleKeys.length > 0) {
        return [
          ...visibleKeys.map((_, index) => `minmax(0, ${colWidths[index]}px)`),
          ...(hasHiddenColumns ? ["minmax(max-content, 1fr)"] : []),
        ].join(" ");
      }
      return hasHiddenColumns ? "minmax(0, 1fr) auto" : "minmax(0, 1fr)";
    })(),
  };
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
        {columnKeys.length > 0 && (
          <div
            aria-hidden="true"
            inert
            className="pointer-events-none invisible h-0 overflow-hidden px-4"
          >
            <div ref={measurementRef} className="w-full">
              {measurementSamples.map(({ id, colIndex, entry }) => (
                <span
                  key={id}
                  data-prop-col={colIndex}
                  className="inline-flex whitespace-nowrap"
                >
                  {renderInboxProperty(entry)}
                </span>
              ))}
              <span
                ref={overflowBadgeRef}
                className="inline-flex whitespace-nowrap"
              >
                <Badge
                  size="sm"
                  color="filled"
                  text={`+${Math.max(1, columnKeys.length - 1)}`}
                />
              </span>
            </div>
          </div>
        )}
        <ul className="space-y-0.5 p-1.5">
          {documentRows.map(
            ({ doc: { documentId: id, title }, entries, byKey }) => {
              const hiddenEntries = hiddenKeys
                .map((key) => byKey.get(key))
                .filter((entry): entry is PropertyEntry => entry !== undefined);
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
                    {entries.length > 0 && visibleKeys.length > 0 && (
                      <div
                        style={rowGridStyle}
                        className="mt-1 grid min-w-0 items-center gap-2"
                      >
                        {visibleKeys.map((key) => {
                          const entry = byKey.get(key);
                          return (
                            <div key={key} className="min-w-0">
                              {entry ? renderInboxProperty(entry) : null}
                            </div>
                          );
                        })}
                        {hasHiddenColumns && (
                          <div className="flex shrink-0 justify-self-end">
                            {hiddenEntries.length > 0 ? (
                              <CustomTooltip
                                content={
                                  <div className="ph-no-capture flex flex-col gap-1">
                                    {hiddenEntries.map((entry) => (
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
                                      text={`+${hiddenEntries.length}`}
                                    />
                                  </span>
                                )}
                              </CustomTooltip>
                            ) : null}
                          </div>
                        )}
                      </div>
                    )}
                  </Link>
                </li>
              );
            },
          )}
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

function useAlignedPropertyColumns(
  columnCount: number,
  sampleSignature: string,
) {
  const measurementRef = useRef<HTMLDivElement>(null);
  const overflowBadgeRef = useRef<HTMLSpanElement>(null);
  const [layout, setLayout] = useState<{
    colWidths: number[];
    visibleColumnCount: number;
  }>({
    colWidths: [],
    visibleColumnCount: 1,
  });

  useLayoutEffect(() => {
    const container = measurementRef.current;
    if (!container || columnCount === 0) return;

    const measure = () => {
      const availableWidth = container.clientWidth;
      if (availableWidth <= 0) return;

      const measuredWidths = Array.from({ length: columnCount }, () => 0);
      const sampleNodes =
        container.querySelectorAll<HTMLElement>("[data-prop-col]");
      for (const node of sampleNodes) {
        const colIndex = Number(node.dataset.propCol);
        if (
          !Number.isInteger(colIndex) ||
          colIndex < 0 ||
          colIndex >= columnCount
        ) {
          continue;
        }
        const width = Math.min(
          Math.ceil(node.offsetWidth),
          MAX_PROPERTY_COLUMN_WIDTH_PX,
        );
        if (width > measuredWidths[colIndex]) {
          measuredWidths[colIndex] = width;
        }
      }

      const overflowBadgeWidth = Math.ceil(
        overflowBadgeRef.current?.offsetWidth ?? 28,
      );
      const totalAllWidth =
        measuredWidths.reduce((sum, width) => sum + width, 0) +
        PROPERTY_COLUMN_GAP_PX * Math.max(0, columnCount - 1);

      let visibleColumnCount = columnCount;
      if (totalAllWidth > availableWidth + 1) {
        const budget =
          availableWidth - overflowBadgeWidth - PROPERTY_COLUMN_GAP_PX;
        let used = 0;
        let count = 0;
        for (let index = 0; index < columnCount; index++) {
          const next =
            count === 0
              ? measuredWidths[index]
              : used + PROPERTY_COLUMN_GAP_PX + measuredWidths[index];
          if (next <= budget + 1) {
            used = next;
            count++;
          } else {
            break;
          }
        }
        visibleColumnCount = Math.max(1, count);
      }

      setLayout((current) => {
        if (
          current.visibleColumnCount === visibleColumnCount &&
          current.colWidths.length === measuredWidths.length &&
          current.colWidths.every(
            (width, index) => width === measuredWidths[index],
          )
        ) {
          return current;
        }
        return { colWidths: measuredWidths, visibleColumnCount };
      });
    };

    measure();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(container);
    return () => observer.disconnect();
  }, [columnCount, sampleSignature]);

  return {
    measurementRef,
    overflowBadgeRef,
    colWidths: layout.colWidths,
    visibleColumnCount: Math.min(
      layout.visibleColumnCount,
      Math.max(1, columnCount),
    ),
  };
}

function renderInboxProperty(entry: PropertyEntry) {
  return (
    <span className="text-muted-foreground flex max-w-full min-w-0 items-center gap-1 text-xs">
      <span className="shrink-0">{entry.label}:</span>
      {entry.tone ? (
        <span className="block min-w-0 leading-none">
          <Badge
            size="sm"
            text={entry.text ?? ""}
            color={propertyBadgeColors[entry.tone]}
          />
        </span>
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
