import { Fragment, createElement, type ReactNode } from "react";
import { assertUnreachable } from "@/src/utils/types";
import { EvidenceTable } from "./components/EvidenceTable/EvidenceTable";
import {
  storedNotebookBlockSchema,
  type NotebookBlock,
  type NotebookTextNode,
} from "../schema";

export type LiveNotebookBlock = Extract<
  NotebookBlock,
  { schema: "chart@1" | "table@1" | "embed@1" }
>;

type RenderLiveBlock = (block: LiveNotebookBlock) => ReactNode;

function safeLink(href: string) {
  try {
    const url = new URL(href, "https://notebook.invalid");
    if (url.protocol === "https:" || url.protocol === "http:") return href;
  } catch {
    return undefined;
  }
}

function renderText(node: NotebookTextNode): ReactNode {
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
      return node.attrs.alt ?? null;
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

function BlockContent({
  block,
  renderLiveBlock,
}: {
  block: Exclude<NotebookBlock, { schema: "row@1" }>;
  renderLiveBlock: RenderLiveBlock;
}) {
  switch (block.schema) {
    case "text@1":
      return (
        <div className="prose dark:prose-invert max-w-none">
          {block.content.map((node, index) => (
            <Fragment key={index}>{renderText(node)}</Fragment>
          ))}
        </div>
      );
    case "button@1":
      return (
        <button
          type="button"
          disabled
          className="rounded border px-3 py-2 opacity-60"
        >
          {block.props.label}
        </button>
      );
    case "table@1":
      return "source" in block.props ? (
        renderLiveBlock(block)
      ) : (
        <EvidenceTable {...block.props} />
      );
    case "chart@1":
    case "embed@1":
      return renderLiveBlock(block);
  }
  return assertUnreachable(block);
}

function renderBlock(
  value: unknown,
  renderLiveBlock: RenderLiveBlock,
  depth = 0,
): ReactNode {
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
        className="flex scroll-mt-4 flex-col gap-4 lg:flex-row"
      >
        {row.map((child, index) => (
          <div className="min-w-0 flex-1" key={index}>
            {renderBlock(child, renderLiveBlock, depth + 1)}
          </div>
        ))}
      </section>
    );
  const parsed = storedNotebookBlockSchema.safeParse(value);
  return (
    <section id={id} ref={scrollToBlock} className="scroll-mt-4">
      {parsed.success && parsed.data.schema !== "row@1" ? (
        <BlockContent block={parsed.data} renderLiveBlock={renderLiveBlock} />
      ) : (
        <p>Unsupported block.</p>
      )}
    </section>
  );
}

export function NotebookBlocks({
  jsonl,
  renderLiveBlock,
}: {
  jsonl: string;
  renderLiveBlock: RenderLiveBlock;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {jsonl.split("\n").map((line, index) => {
        if (!line.trim()) return null;
        let value: unknown;
        try {
          value = JSON.parse(line);
        } catch {
          return <p key={index}>Unsupported block.</p>;
        }
        return (
          <Fragment key={index}>{renderBlock(value, renderLiveBlock)}</Fragment>
        );
      })}
    </div>
  );
}
