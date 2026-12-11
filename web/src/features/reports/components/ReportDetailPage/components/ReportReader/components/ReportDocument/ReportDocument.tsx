import { decodeReportBlockLine } from "../../../../../../fns/decodeReportBlockLine";
import { Fragment, createElement, type ReactNode } from "react";
import { Card } from "@/src/components/design-system/Card/Card";
import { assertUnreachable } from "@/src/utils/types";
import {
  StoredReportBlockSchema,
  type ReportBlock as ReportBlockDefinition,
  type ReportTextNode,
} from "../../../../../../schema";

export type DelegatedReportBlock = Extract<
  ReportBlockDefinition,
  { schema: "chart@1" | "table@1" }
>;

type RenderBlock = (block: DelegatedReportBlock) => ReactNode;

function safeLink(href: string) {
  try {
    const url = new URL(href, "https://report.invalid");
    if (url.protocol === "https:" || url.protocol === "http:") return href;
  } catch {
    return undefined;
  }
}

function renderText(node: ReportTextNode): ReactNode {
  const children =
    "content" in node &&
    node.content?.map((child, index) => (
      <Fragment key={index}>{renderText(child)}</Fragment>
    ));
  switch (node.type) {
    case "text":
      return (
        node.marks?.reduce<ReactNode>((text, mark) => {
          switch (mark.type) {
            case "link":
              return (
                <a
                  href={safeLink(mark.attrs.href)}
                  title={mark.attrs.title ?? undefined}
                >
                  {text}
                </a>
              );
            case "bold":
            case "strong":
              return <strong>{text}</strong>;
            case "em":
              return <em>{text}</em>;
            case "code":
              return <code>{text}</code>;
          }
          return assertUnreachable(mark);
        }, node.text) ?? node.text
      );
    case "paragraph":
      return <p>{children}</p>;
    case "heading":
      return createElement(`h${node.attrs.level}`, {}, children);
    case "code_block":
      return (
        <pre>
          <code>{children}</code>
        </pre>
      );
    case "horizontal_rule":
      return <hr />;
    case "hard_break":
      return <br />;
    case "image":
      return (
        <span>
          Image unsupported{node.attrs.alt ? `: ${node.attrs.alt}` : "."}
        </span>
      );
    case "blockquote":
      return <blockquote>{children}</blockquote>;
    case "bullet_list":
      return <ul>{children}</ul>;
    case "ordered_list":
      return <ol start={node.attrs?.order}>{children}</ol>;
    case "list_item":
      return <li>{children}</li>;
  }
}

export function ReportDocument({
  jsonl,
  renderBlock,
}: {
  jsonl: string;
  renderBlock: RenderBlock;
}) {
  return (
    <div className="ph-no-capture flex min-w-0 flex-1 flex-col gap-6">
      {jsonl.split("\n").map((line, index) => {
        const decoded = decodeReportBlockLine(line);
        if (decoded.kind === "empty") return null;
        if (decoded.kind === "invalid") {
          return <p key={index}>Unsupported block.</p>;
        }
        return (
          <DocumentBlock
            key={index}
            value={decoded.value}
            renderBlock={renderBlock}
          />
        );
      })}
    </div>
  );
}

function DocumentBlock({
  value,
  renderBlock,
  depth = 0,
}: {
  value: unknown;
  renderBlock: RenderBlock;
  depth?: number;
}) {
  if (depth > 64) return <p>Unsupported block.</p>;
  const id =
    typeof value === "object" &&
    value !== null &&
    "id" in value &&
    typeof value.id === "string"
      ? value.id
      : undefined;
  const row =
    typeof value === "object" &&
    value !== null &&
    "schema" in value &&
    value.schema === "row@1" &&
    "props" in value &&
    typeof value.props === "object" &&
    value.props !== null &&
    "children" in value.props &&
    Array.isArray(value.props.children)
      ? value.props.children
      : undefined;
  const scrollToBlock = (element: HTMLElement | null) => {
    if (id && window.location.hash === `#${id}`) element?.scrollIntoView();
  };
  if (row)
    return (
      <section
        id={id}
        ref={scrollToBlock}
        className="flex min-w-0 scroll-mt-20 flex-wrap items-stretch gap-4"
      >
        {row.map((child, index) => (
          <div
            className="flex min-w-0 grow basis-[min(100%,20rem)] flex-col"
            key={index}
          >
            <DocumentBlock
              value={child}
              renderBlock={renderBlock}
              depth={depth + 1}
            />
          </div>
        ))}
      </section>
    );
  const parsed = StoredReportBlockSchema.safeParse(value);
  return (
    <section
      id={id}
      ref={scrollToBlock}
      className="flex min-w-0 flex-1 scroll-mt-20 flex-col"
    >
      {parsed.success && parsed.data.schema !== "row@1" ? (
        <DocumentBlockContent block={parsed.data} renderBlock={renderBlock} />
      ) : (
        <p>Unsupported block.</p>
      )}
    </section>
  );
}

function DocumentBlockContent({
  block,
  renderBlock,
}: {
  block:
    | Extract<ReportBlockDefinition, { schema: "text@1" }>
    | DelegatedReportBlock;
  renderBlock: RenderBlock;
}) {
  if (block.schema === "text@1") {
    return (
      <div className="prose prose-sm dark:prose-invert prose-li:my-1 prose-li:[&>p]:my-1 max-w-none">
        {block.content.map((node, index) => (
          <Fragment key={index}>{renderText(node)}</Fragment>
        ))}
      </div>
    );
  }
  return (
    <div className="min-w-0 flex-1">
      <Card>
        <div className={block.schema === "chart@1" ? "p-4" : undefined}>
          {renderBlock(block)}
        </div>
      </Card>
    </div>
  );
}
