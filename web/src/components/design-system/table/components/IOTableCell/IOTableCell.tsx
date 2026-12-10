import { clsx } from "clsx";
import {
  JsonSkeleton,
  stringifyJsonNode,
  IO_TABLE_CHAR_LIMIT,
  JSONView,
  // eslint-disable-next-line boundaries/dependencies -- Existing IO preview renderer.
} from "@/src/components/ui/CodeJsonViewer";
import {
  splitStringByMediaReferences,
  type MediaDescriptor,
  // eslint-disable-next-line boundaries/dependencies -- Existing IO media reference parser.
} from "@/src/components/ui/media/mediaUtils";
import {
  Fragment,
  memo,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ControlledHoverCard } from "@/src/components/design-system/ControlledHoverCard/ControlledHoverCard";
import { decodeUnicodeEscapesOnly } from "@langfuse/shared";
import { EmptyValue } from "@/src/components/design-system/table/components/EmptyValue/EmptyValue";

export type IOTableCellVariant = "default" | "input" | "output";
type IOTableCellSize = "default" | "compact";
export type IOTableCellMediaRenderer = (
  descriptor: MediaDescriptor,
) => ReactNode;

const ioTableCellVariantClassNames: Record<IOTableCellVariant, string> = {
  default: "",
  input: "bg-muted/50",
  output: "bg-surface-section",
};

const ioTableCellPaddingClassNames: Record<IOTableCellSize, string> = {
  default: "px-2 py-1",
  compact: "px-1 py-1",
};

type IOTableCellPresentationProps = {
  enableExpandOnHover?: boolean;
  singleLine?: boolean;
  size?: IOTableCellSize;
  variant?: IOTableCellVariant;
};

type IOTableCellState =
  | {
      /** Ingested IO is intentionally untrusted; stringifyJsonNode safely normalizes arbitrary values. */
      data: unknown;
      isLoading?: false;
    }
  | { data?: never; isLoading: true };

type IOTableCellProps = IOTableCellPresentationProps &
  IOTableCellState & {
    /** Injected so the base component stays API-free and Storybook can provide a pure renderer. */
    renderMediaReference: IOTableCellMediaRenderer;
  };

function renderStringWithMediaReferences(
  value: string,
  renderMediaReference: IOTableCellProps["renderMediaReference"],
) {
  // Copy the segments: the quote-trim below mutates `value` in place, and the
  // originals belong to splitStringByMediaReferences (unsafe to mutate if it
  // ever memoizes its result).
  const segments = splitStringByMediaReferences(value).map((segment) => ({
    ...segment,
  }));

  if (segments.length === 1 && segments[0]?.type === "text") {
    return value;
  }

  // JSON.stringify wraps media reference strings in quotes (both nested in
  // stringified JSON and as a lone compact-verbosity value), which would
  // render as a quoted chip — while the multi-line JSON view shows a bare
  // chip. Drop a quote pair that directly encloses a chip; the escaped-quote
  // check leaves a literal \" in user text alone.
  segments.forEach((segment, index) => {
    if (segment.type !== "media") return;
    const prev = segments[index - 1];
    const next = segments[index + 1];
    if (
      prev?.type === "text" &&
      next?.type === "text" &&
      prev.value.endsWith('"') &&
      !prev.value.endsWith('\\"') &&
      next.value.startsWith('"')
    ) {
      prev.value = prev.value.slice(0, -1);
      next.value = next.value.slice(1);
    }
  });

  return segments.map((segment, index) =>
    segment.type === "media" ? (
      <Fragment key={`${segment.value}-${index}`}>
        {renderMediaReference(segment.descriptor)}
      </Fragment>
    ) : (
      segment.value
    ),
  );
}

export const IOTableCell = memo(function IOTableCell({
  enableExpandOnHover = false,
  // Inject media rendering so this component stays independent of the tRPC-backed resolver
  renderMediaReference,
  singleLine = false,
  size = "default",
  variant = "default",
  ...state
}: IOTableCellProps) {
  // Media chips inside the cell carry their own hover peek; opening the
  // cell-wide expand card on top of it stacks two popovers. Track whether the
  // pointer is over a chip and keep the expand card closed for that region —
  // hover a chip for the media peek, hover anywhere else for the full JSON.
  const [isExpandOpen, setIsExpandOpen] = useState(false);
  const [isPointerOverMediaTag, setIsPointerOverMediaTag] = useState(false);
  const isPointerOverMediaTagRef = useRef(false);

  const { data } = state;
  const stringifiedJson =
    data !== null && data !== undefined ? stringifyJsonNode(data) : undefined;
  const shouldTruncate =
    stringifiedJson && stringifiedJson.length > IO_TABLE_CHAR_LIMIT;
  const singleLineText = stringifiedJson
    ? decodeUnicodeEscapesOnly(stringifiedJson, true)
    : "";

  // The multi-line branches scroll inside the cell, so their scrollport is
  // marked `scrollbar-visible`: a region that scrolls without ever painting a
  // scrollbar is indistinguishable from one whose content was cut off, and
  // nobody reaches for the wheel on content they read as truncated.
  const content = useMemo(() => {
    if (!stringifiedJson) {
      // The payload arrived and is empty. Handing that to the JSON viewer renders
      // the word `null` (or a bare pair of quotes), which a reader takes for a
      // value, and a blank cell says nothing at all — so it gets the shared
      // empty treatment. A payload that is only PARTLY empty is untouched: a
      // `null` nested in a document is content and still renders as `null`.
      return (
        <div
          className={clsx(
            "h-full w-full self-stretch rounded-sm",
            ioTableCellPaddingClassNames[size],
            ioTableCellVariantClassNames[variant],
          )}
        >
          <EmptyValue />
        </div>
      );
    }
    if (singleLine) {
      return (
        <div
          className={clsx(
            "ph-no-capture h-full w-full self-stretch truncate overflow-hidden overflow-y-auto rounded-sm",
            ioTableCellPaddingClassNames[size],
            ioTableCellVariantClassNames[variant],
          )}
          title={
            enableExpandOnHover || isPointerOverMediaTag
              ? undefined
              : singleLineText
          }
          onPointerOver={
            enableExpandOnHover
              ? undefined
              : (event) =>
                  setIsPointerOverMediaTag(
                    Boolean(
                      (event.target as Element).closest("[data-media-tag]"),
                    ),
                  )
          }
        >
          {renderStringWithMediaReferences(
            singleLineText,
            renderMediaReference,
          )}
        </div>
      );
    }
    if (shouldTruncate) {
      return (
        <div className="grid h-full grid-cols-1">
          <JSONView
            json={decodeUnicodeEscapesOnly(
              stringifiedJson.slice(0, IO_TABLE_CHAR_LIMIT) +
                `...[truncated ${stringifiedJson.length - IO_TABLE_CHAR_LIMIT} characters]`,
              true,
            )}
            className={clsx(
              "h-full w-full self-stretch overflow-hidden rounded-sm",
              ioTableCellVariantClassNames[variant],
            )}
            codeClassName={clsx(
              "scrollbar-visible min-h-0 h-full overflow-y-auto",
              ioTableCellPaddingClassNames[size],
            )}
            collapseStringsAfterLength={null}
            borderless
          />
          <div className="text-muted-foreground text-xs">
            Content was truncated.
          </div>
        </div>
      );
    }
    return (
      <JSONView
        json={decodeUnicodeEscapesOnly(stringifiedJson, true)}
        className={clsx(
          "h-full w-full self-stretch overflow-hidden rounded-sm",
          ioTableCellVariantClassNames[variant],
        )}
        codeClassName={clsx(
          "scrollbar-visible min-h-0 h-full overflow-y-auto",
          ioTableCellPaddingClassNames[size],
        )}
        collapseStringsAfterLength={null}
        borderless
      />
    );
  }, [
    stringifiedJson,
    singleLine,
    shouldTruncate,
    size,
    variant,
    enableExpandOnHover,
    isPointerOverMediaTag,
    singleLineText,
    renderMediaReference,
  ]);

  if (state.isLoading) {
    return (
      <JsonSkeleton
        borderless
        numRows={singleLine ? 1 : undefined}
        className={clsx(
          "h-full w-full overflow-hidden rounded-sm",
          ioTableCellPaddingClassNames[size],
          ioTableCellVariantClassNames[variant],
        )}
      />
    );
  }

  // The expand card renders `data` itself, so an empty payload would come back
  // as `null` on hover even though the cell body shows the empty treatment.
  // Nothing to expand, no card.
  if (!enableExpandOnHover || !stringifiedJson) {
    return content;
  }

  return (
    <ControlledHoverCard
      closeDelay={100}
      open={isExpandOpen}
      onOpenChange={(open) => {
        if (open && isPointerOverMediaTagRef.current) return;
        setIsExpandOpen(open);
      }}
      placement="top-start"
      content={
        <div className="ph-no-capture max-h-[40vh] w-[400px] overflow-y-auto p-3">
          <JSONView
            json={data}
            className="w-full"
            codeClassName="p-0 border-none"
          />
        </div>
      }
    >
      {({ getTriggerProps }) => (
        <div
          className="group/io-cell relative h-full w-full"
          {...getTriggerProps({
            onPointerOver: (event) => {
              const overMediaTag = Boolean(
                (event.target as Element).closest("[data-media-tag]"),
              );
              isPointerOverMediaTagRef.current = overMediaTag;
              if (overMediaTag) setIsExpandOpen(false);
            },
          })}
        >
          {content}
        </div>
      )}
    </ControlledHoverCard>
  );
});
