import { decodeReportBlockLine } from "../../../../../../fns/decodeReportBlockLine";
import { parseReportLink, type ReportLinkContext } from "@langfuse/shared";
import { reportDocumentHref } from "../../fns/reportDocumentHref";
import { type RouterOutputs } from "@/src/utils/api";
import {
  Fragment,
  createElement,
  useEffect,
  type MouseEvent,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from "react";
import { Card } from "@/src/components/design-system/Card/Card";
import { CodeSection } from "@/src/components/design-system/CodeSection/CodeSection";
import { assertUnreachable } from "@/src/utils/types";
import {
  StoredReportBlockSchema,
  type ReportBlock as ReportBlockDefinition,
  type ReportTextNode,
} from "../../../../../../schema";
import { type ReportCtaPromptContext } from "../../fns/buildReportCtaPrompt";
import {
  ReportCtaBanner,
  type ReportCtaConfig,
} from "./components/ReportCtaBanner/ReportCtaBanner";
import { ReportEntityLinkPill } from "./components/ReportEntityLinkPill/ReportEntityLinkPill";

export type DelegatedReportBlock = Extract<
  ReportBlockDefinition,
  { schema: "chart@1" | "table@1" }
>;

export type ReportPeekTarget =
  | { kind: "trace"; traceId: string; href: string }
  | {
      kind: "observation";
      traceId: string;
      observationId: string;
      href: string;
    }
  | { kind: "session"; sessionId: string; href: string };

export type ReportDocumentLinksConfig = {
  context?: ReportLinkContext;
  reportPath: string;
  revision?: number;
  search?: string;
  documentTitles: Record<string, string>;
  resolvedEntities?: RouterOutputs["reports"]["view"]["resolvedEntities"];
  onPeekEntity?: (target: ReportPeekTarget) => void;
};

type RenderBlock = (block: DelegatedReportBlock) => ReactNode;
type RegisterSectionTarget = (
  id: string,
  options?: { isTocTarget?: boolean },
) => RefCallback<HTMLElement>;

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>) {
  return (
    event.button === 0 &&
    !event.metaKey &&
    !event.ctrlKey &&
    !event.shiftKey &&
    !event.altKey
  );
}

function renderLink(
  href: string,
  title: string | null | undefined,
  text: ReactNode,
  links: ReportDocumentLinksConfig,
): ReactNode {
  const parsed = parseReportLink(href, links.context);

  if (parsed.kind === "unsafe") {
    return <span>{text}</span>;
  }

  if (parsed.kind === "external") {
    return (
      <a href={parsed.href} title={title ?? undefined}>
        {text}
      </a>
    );
  }

  if (parsed.kind === "document") {
    const baseHref = reportDocumentHref(
      links.reportPath,
      parsed.documentId,
      links.revision,
      links.search,
    );
    const resolvedHref = parsed.hash
      ? `${baseHref}#${encodeURIComponent(parsed.hash)}`
      : baseHref;
    const label = links.documentTitles[parsed.documentId] ?? parsed.documentId;
    return (
      <ReportEntityLinkPill
        href={resolvedHref}
        label={label}
        title={title ?? label}
        icon={{ kind: "document" }}
      />
    );
  }

  if (parsed.kind === "trace") {
    const label =
      links.resolvedEntities?.traces[parsed.traceId] ?? parsed.traceId;
    const onPeekEntity = links.onPeekEntity;
    return (
      <ReportEntityLinkPill
        href={parsed.href}
        label={label}
        title={title ?? label}
        icon={{ kind: "trace" }}
        onClick={
          onPeekEntity
            ? (event) => {
                if (!isPlainLeftClick(event)) return;
                event.preventDefault();
                onPeekEntity({
                  kind: "trace",
                  traceId: parsed.traceId,
                  href: parsed.href,
                });
              }
            : undefined
        }
      />
    );
  }

  if (parsed.kind === "observation") {
    const resolved = links.resolvedEntities?.observations[parsed.observationId];
    const label = resolved?.name ?? parsed.observationId;
    const onPeekEntity = links.onPeekEntity;
    return (
      <ReportEntityLinkPill
        href={parsed.href}
        label={label}
        title={title ?? label}
        icon={{
          kind: "observation",
          observationType: resolved?.type ?? null,
        }}
        onClick={
          onPeekEntity
            ? (event) => {
                if (!isPlainLeftClick(event)) return;
                event.preventDefault();
                onPeekEntity({
                  kind: "observation",
                  traceId: parsed.traceId,
                  observationId: parsed.observationId,
                  href: parsed.href,
                });
              }
            : undefined
        }
      />
    );
  }

  if (parsed.kind === "session") {
    const onPeekEntity = links.onPeekEntity;
    return (
      <ReportEntityLinkPill
        href={parsed.href}
        label={parsed.sessionId}
        title={title ?? parsed.sessionId}
        icon={{ kind: "session" }}
        onClick={
          onPeekEntity
            ? (event) => {
                if (!isPlainLeftClick(event)) return;
                event.preventDefault();
                onPeekEntity({
                  kind: "session",
                  sessionId: parsed.sessionId,
                  href: parsed.href,
                });
              }
            : undefined
        }
      />
    );
  }

  if (parsed.kind === "prompt") {
    return (
      <ReportEntityLinkPill
        href={parsed.href}
        label={parsed.promptName}
        title={title ?? parsed.promptName}
        icon={{ kind: "prompt" }}
      />
    );
  }

  if (parsed.kind === "skill") {
    const label =
      links.resolvedEntities?.skills[parsed.skillRef] ?? parsed.skillRef;
    return (
      <ReportEntityLinkPill
        href={parsed.href}
        label={label}
        title={title ?? label}
        icon={{ kind: "skill" }}
      />
    );
  }

  return assertUnreachable(parsed);
}

function getEntityLinkMark(
  node: ReportTextNode,
  links: ReportDocumentLinksConfig,
): { href: string; title: string | null } | null {
  if (node.type !== "text" || !node.marks) return null;
  const linkMark = node.marks.find((mark) => mark.type === "link");
  if (!linkMark) return null;
  const parsed = parseReportLink(linkMark.attrs.href, links.context);
  if (parsed.kind === "external" || parsed.kind === "unsafe") return null;
  return {
    href: linkMark.attrs.href,
    title: linkMark.attrs.title ?? null,
  };
}

function renderContent(
  content: ReportTextNode[] | undefined,
  links: ReportDocumentLinksConfig,
  tocIdsByPath: ReadonlyMap<string, string>,
  registerSectionTarget: RegisterSectionTarget,
  pathPrefix: string,
): ReactNode {
  if (!content) return null;
  const elements: ReactNode[] = [];
  for (let index = 0; index < content.length; index++) {
    const child = content[index];
    const entityLink = getEntityLinkMark(child, links);
    if (entityLink && index > 0) {
      const previous = getEntityLinkMark(content[index - 1], links);
      if (
        previous &&
        previous.href === entityLink.href &&
        previous.title === entityLink.title
      ) {
        continue;
      }
    }
    elements.push(
      <Fragment key={index}>
        {renderText(
          child,
          links,
          tocIdsByPath,
          registerSectionTarget,
          `${pathPrefix}.${index}`,
        )}
      </Fragment>,
    );
  }
  return elements;
}

function renderText(
  node: ReportTextNode,
  links: ReportDocumentLinksConfig,
  tocIdsByPath: ReadonlyMap<string, string>,
  registerSectionTarget: RegisterSectionTarget,
  nodePath: string,
): ReactNode {
  const children =
    "content" in node
      ? renderContent(
          node.content,
          links,
          tocIdsByPath,
          registerSectionTarget,
          nodePath,
        )
      : undefined;
  switch (node.type) {
    case "text":
      return (
        node.marks?.reduce<ReactNode>((text, mark) => {
          if (mark.type === "link") {
            return renderLink(mark.attrs.href, mark.attrs.title, text, links);
          }
          if (mark.type === "bold" || mark.type === "strong") {
            return <strong>{text}</strong>;
          }
          if (mark.type === "em") {
            return <em>{text}</em>;
          }
          if (mark.type === "code") {
            return (
              <code className="bg-muted rounded px-1.5 py-0.5 font-mono text-[0.85em]">
                {text}
              </code>
            );
          }
          return assertUnreachable(mark.type);
        }, node.text) ?? node.text
      );
    case "paragraph":
      return <p>{children}</p>;
    case "heading": {
      const headingId = tocIdsByPath.get(nodePath);
      return createElement(
        `h${node.attrs.level}`,
        headingId
          ? {
              id: headingId,
              className: "scroll-mt-6",
              ref: registerSectionTarget(headingId, { isTocTarget: true }),
            }
          : {},
        children,
      );
    }
    case "code_block": {
      const codeContent = node.content?.map(({ text }) => text).join("") ?? "";
      return (
        <div className="my-4 first:mt-0 last:mb-0">
          <CodeSection
            content={codeContent}
            shouldWrapLines={false}
            isCopyable={codeContent.length > 0}
          />
        </div>
      );
    }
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
  links,
  tocIdsByPath,
  sectionTargetsRef,
  registerSectionTarget,
  cta,
  promptContext,
}: {
  jsonl: string;
  renderBlock: RenderBlock;
  links: ReportDocumentLinksConfig;
  tocIdsByPath: ReadonlyMap<string, string>;
  sectionTargetsRef: RefObject<ReadonlyMap<string, HTMLElement>>;
  registerSectionTarget: RegisterSectionTarget;
  cta: ReportCtaConfig;
  promptContext: ReportCtaPromptContext;
}) {
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    let targetId = hash;
    try {
      targetId = decodeURIComponent(hash);
    } catch {
      // Keep raw hash when percent-encoding is malformed.
    }
    sectionTargetsRef.current.get(targetId)?.scrollIntoView();
  }, [sectionTargetsRef]);

  return (
    <div className="ph-no-capture flex min-w-0 flex-1 flex-col gap-6 [&>section+[data-heading-start]]:mt-4">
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
            links={links}
            tocIdsByPath={tocIdsByPath}
            registerSectionTarget={registerSectionTarget}
            blockPath={String(index)}
            cta={cta}
            promptContext={promptContext}
          />
        );
      })}
    </div>
  );
}

function DocumentBlock({
  value,
  renderBlock,
  links,
  tocIdsByPath,
  registerSectionTarget,
  blockPath,
  cta,
  promptContext,
  depth = 0,
}: {
  value: unknown;
  renderBlock: RenderBlock;
  links: ReportDocumentLinksConfig;
  tocIdsByPath: ReadonlyMap<string, string>;
  registerSectionTarget: RegisterSectionTarget;
  blockPath: string;
  cta: ReportCtaConfig;
  promptContext: ReportCtaPromptContext;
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
  const tocSectionId = tocIdsByPath.get(blockPath);
  const sectionId = tocSectionId ?? id;
  const sectionRef = sectionId
    ? registerSectionTarget(sectionId, { isTocTarget: Boolean(tocSectionId) })
    : undefined;
  if (row)
    return (
      <section
        id={sectionId}
        ref={sectionRef}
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
              links={links}
              tocIdsByPath={tocIdsByPath}
              registerSectionTarget={registerSectionTarget}
              blockPath={`${blockPath}.${index}`}
              cta={cta}
              promptContext={promptContext}
              depth={depth + 1}
            />
          </div>
        ))}
      </section>
    );
  const parsed = StoredReportBlockSchema.safeParse(value);
  const isUnsupportedNestedCta =
    depth > 0 && parsed.success && parsed.data.schema === "cta@1";
  return (
    <section
      id={sectionId}
      ref={sectionRef}
      data-heading-start={
        parsed.success &&
        parsed.data.schema === "text@1" &&
        parsed.data.content[0]?.type === "heading"
          ? ""
          : undefined
      }
      className="flex min-w-0 flex-1 scroll-mt-20 flex-col"
    >
      {parsed.success &&
      parsed.data.schema !== "row@1" &&
      !isUnsupportedNestedCta ? (
        <DocumentBlockContent
          block={parsed.data}
          renderBlock={renderBlock}
          links={links}
          tocIdsByPath={tocIdsByPath}
          registerSectionTarget={registerSectionTarget}
          blockPath={blockPath}
          cta={cta}
          promptContext={promptContext}
        />
      ) : (
        <p>Unsupported block.</p>
      )}
    </section>
  );
}

function DocumentBlockContent({
  block,
  renderBlock,
  links,
  tocIdsByPath,
  registerSectionTarget,
  blockPath,
  cta,
  promptContext,
}: {
  block:
    | Extract<ReportBlockDefinition, { schema: "text@1" | "cta@1" }>
    | DelegatedReportBlock;
  renderBlock: RenderBlock;
  links: ReportDocumentLinksConfig;
  tocIdsByPath: ReadonlyMap<string, string>;
  registerSectionTarget: RegisterSectionTarget;
  blockPath: string;
  cta: ReportCtaConfig;
  promptContext: ReportCtaPromptContext;
}) {
  if (block.schema === "text@1") {
    return (
      <div className="prose prose-sm dark:prose-invert prose-headings:mb-2 prose-headings:font-bold prose-h1:text-xl prose-h2:text-xl prose-h3:text-lg prose-li:my-1 prose-li:[&>p]:my-1 prose-code:font-normal prose-code:text-foreground prose-code:before:content-none prose-code:after:content-none max-w-none [&>:is(h1,h2,h3,h4,h5,h6)+p]:mt-2 [&>:not(:first-child):is(h1,h2,h3,h4,h5,h6)]:mt-8">
        {block.content.map((node, index) => (
          <Fragment key={index}>
            {renderText(
              node,
              links,
              tocIdsByPath,
              registerSectionTarget,
              `${blockPath}.${index}`,
            )}
          </Fragment>
        ))}
      </div>
    );
  }
  if (block.schema === "cta@1") {
    return (
      <ReportCtaBanner block={block} promptContext={promptContext} cta={cta} />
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
