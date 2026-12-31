/* eslint-disable no-nested-ternary */
/* eslint-disable @repo/no-style-props */
import { cn } from "@/src/utils/tailwind";
import { useTheme } from "next-themes";
import {
  type FC,
  type ReactNode,
  type ReactElement,
  memo,
  useMemo,
  isValidElement,
  Children,
  createElement,
  createContext,
  useContext,
  type ComponentProps,
} from "react";
import ReactMarkdown, {
  type Options,
  type ExtraProps as ReactMarkdownExtraProps,
  defaultUrlTransform,
} from "react-markdown";
import remarkGfm from "remark-gfm";
import { Codeblock as CodeBlock } from "@/src/components/design-system/Codeblock/Codeblock";
import { normalizeCodeblockLanguage } from "@/src/fns/normalizeCodeblockLanguage.pure";
import { ImageOff, Info } from "@langfuse/icons";
import { MentionBadge } from "@/src/features/comments/components/MentionBadge";
import {
  OpenAIUrlImageUrl,
  MediaReferenceStringSchema,
  PromptDependencyRegex,
  type OpenAIContentParts,
  isOpenAITextContentPart,
  isMediaReferencePart,
  isAiSdkFileContentPart,
} from "@langfuse/shared";
import { type z } from "zod";
import { ResizableImage } from "@/src/components/ui/ResizableImage";
import { LangfuseMediaView } from "@/src/components/ui/LangfuseMediaView";
import { JSONView } from "@/src/components/ui/CodeJsonViewer";
import { type MarkdownViewState } from "./MarkdownViewController";
import { parseMentionUserHref } from "@/src/features/comments/lib/mentionParser";
import { getSafeImageUrl, getSafeLinkUrl } from "@/src/components/ui/safe-url";
import { env } from "@/src/env.mjs";
import {
  getPromptReferenceMarkdownHref,
  getPromptReferenceMarkdownLabel,
  parsePromptDependencyInnerContent,
  parsePromptReferenceMarkdownHref,
  PromptReferenceButton,
  usePromptReferenceProjectId,
} from "@/src/components/ui/PromptReferences";
import { exceedsMarkdownRenderLimits } from "@/src/components/ui/markdown-render-limits";
import { useMarkdownRenderCharacterLimit } from "@/src/hooks/useMarkdownRenderCharacterLimit";
import { classifyMediaValue } from "@/src/components/ui/media/mediaUtils";
import { MediaReferenceTag } from "@/src/components/ui/media/MediaReferenceTag";

type ReactMarkdownNode = ReactMarkdownExtraProps["node"];
type ReactMarkdownNodeChildren = Exclude<
  ReactMarkdownNode,
  undefined
>["children"];

// ReactMarkdown does not render raw HTML by default for security reasons, to prevent XSS (Cross-Site Scripting) attacks.
// html is rendered as plain text by default.
const MemoizedReactMarkdown: FC<Options> = memo(ReactMarkdown);

const isTextElement = (
  child: ReactNode,
): child is ReactElement<{ className?: string }> =>
  isValidElement(child) &&
  typeof child.type === "string" &&
  ["p", "h1", "h2", "h3", "h4", "h5", "h6"].includes(child.type);

const isChecklist = (children: ReactNode) =>
  Array.isArray(children) &&
  children.some(
    (child) =>
      isValidElement(child) &&
      (child.props as any)?.className === "task-list-item",
  );

// True inside a bullet checklist: its checkboxes hang in the marker gutter.
// A numbered checklist keeps its numbers there, so its checkboxes stay inline.
const HangingCheckboxContext = createContext(false);

// True where task lists show their `[x]` / `[ ]` markers as typed.
const TaskListAsTextContext = createContext(false);

// True where comment mention links (`@[Name](user:id)`) render as mention
// badges. Off by default: MarkdownView also renders untrusted trace and LLM
// content, whose `user:` URLs must stay blocked.
const MentionsEnabledContext = createContext(false);

function TaskCheckbox({
  type,
  checked,
  disabled,
}: Pick<ComponentProps<"input">, "type" | "checked" | "disabled">) {
  const hanging = useContext(HangingCheckboxContext);
  const asText = useContext(TaskListAsTextContext);
  if (asText) return checked ? "[x]" : "[ ]";
  return (
    <input
      type={type}
      checked={checked}
      disabled={disabled}
      // Centred on the first line, 6px before the label.
      className={hanging ? "absolute top-0.5 -left-5.5" : undefined}
    />
  );
}

// A loose task item keeps the space after its checkbox inside the paragraph,
// where a hanging checkbox would leave it in front of the label.
const dropCheckboxSpace = (children: ReactNode): ReactNode => {
  const items = Children.toArray(children);
  const [checkbox, label] = items;
  if (
    !isValidElement(checkbox) ||
    (checkbox.props as { type?: string }).type !== "checkbox" ||
    typeof label !== "string" ||
    !label.startsWith(" ")
  )
    return children;
  return [checkbox, label.slice(1), ...items.slice(2)];
};

function TaskList({ children }: { children?: ReactNode }) {
  const asText = useContext(TaskListAsTextContext);
  if (asText)
    return <ul className="list-outside list-disc pl-6">{children}</ul>;
  // Same indent as the other lists: the checkbox sits in the marker gutter.
  return (
    <HangingCheckboxContext.Provider value>
      <ul className="list-none pl-6">{children}</ul>
    </HangingCheckboxContext.Provider>
  );
}

function ParagraphContent({ children }: { children?: ReactNode }) {
  const hanging = useContext(HangingCheckboxContext);
  return hanging ? dropCheckboxSpace(children) : children;
}

const transformListItemChildren = (children: ReactNode) =>
  Children.map(children, (child) =>
    isTextElement(child)
      ? createElement("span", {
          ...child.props,
          className: cn(child.props.className, "mb-1"),
        })
      : child,
  );

/**
 * A Next.js `<Link>` auto-prepends the configured `NEXT_PUBLIC_BASE_PATH` to
 * root-relative internal hrefs (`/project/...`); a native `<a>` does not. Since
 * markdown links now render as native anchors, replicate that so a hand-authored
 * internal link still resolves under the base path on subpath deployments.
 * Only root-relative paths are rewritten — absolute URLs (with a scheme),
 * protocol-relative (`//`), hash (`#`), search (`?`), and `./`/`../` refs are
 * left untouched (Next's `<Link>` did not prepend the base path to those either).
 * @internal
 */
export const prependBasePathToInternalHref = (
  href: string,
  basePath: string,
): string =>
  basePath && href.startsWith("/") && !href.startsWith("//")
    ? `${basePath}${href}`
    : href;

const isImageNode = (node?: ReactMarkdownNode): boolean =>
  !!node &&
  Array.isArray(node.children) &&
  node.children.some(
    (child: ReactMarkdownNodeChildren[number]) =>
      "tagName" in child && child.tagName === "img",
  );

const getNodeTextContent = (node: ReactNode): string => {
  if (typeof node === "string" || typeof node === "number") {
    return String(node);
  }

  if (Array.isArray(node)) {
    return node.map(getNodeTextContent).join("");
  }

  if (isValidElement<{ children?: ReactNode }>(node)) {
    return getNodeTextContent(node.props.children);
  }

  return "";
};

type MarkdownAstNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MarkdownAstNode[];
  data?: { hProperties?: Record<string, string> };
};

/**
 * Hast property the mention pass sets on links that are stored mentions: an
 * `@` glued to a well-formed `user:<id>` link — the only mention shape the
 * server-side MENTION_REGEX / sanitizeMentions validates on write. Both
 * renderers (badge + URL allowlist) gate on it, so a bare `[Name](user:id)`,
 * which never passed that validation, stays a blocked unsafe link instead of
 * spoofing a badge with an arbitrary display name and user id.
 */
const MENTION_LINK_DATA_ATTRIBUTE = "data-mention";

const isMentionLinkNode = (node: ReactMarkdownNode | undefined): boolean =>
  node?.type === "element" &&
  node.properties[MENTION_LINK_DATA_ATTRIBUTE] === "";

const splitTextNodeWithPromptReferences = (
  node: MarkdownAstNode,
): MarkdownAstNode[] => {
  const value = node.value;
  if (!value) return [node];

  const promptRegex = new RegExp(PromptDependencyRegex.source, "g");
  const parts: MarkdownAstNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = promptRegex.exec(value)) !== null) {
    const index = match.index ?? 0;
    const fullMatch = match[0];
    const innerContent = match[1];

    if (typeof innerContent !== "string") continue;

    const tag = parsePromptDependencyInnerContent(innerContent, index);
    if (!tag) continue;

    if (index > lastIndex) {
      parts.push({
        type: "text",
        value: value.slice(lastIndex, index),
      });
    }

    parts.push({
      type: "link",
      url: getPromptReferenceMarkdownHref(tag),
      children: [
        {
          type: "text",
          value: getPromptReferenceMarkdownLabel(tag),
        },
      ],
    });

    lastIndex = index + fullMatch.length;
  }

  if (parts.length === 0) return [node];

  if (lastIndex < value.length) {
    parts.push({
      type: "text",
      value: value.slice(lastIndex),
    });
  }

  return parts;
};

const transformPromptReferenceNodes = (node: MarkdownAstNode): void => {
  if (!Array.isArray(node.children)) return;
  if (
    node.type === "code" ||
    node.type === "inlineCode" ||
    node.type === "link" ||
    node.type === "linkReference"
  ) {
    return;
  }

  node.children = node.children.flatMap((child) => {
    if (child.type === "text") {
      return splitTextNodeWithPromptReferences(child);
    }

    transformPromptReferenceNodes(child);
    return [child];
  });
};

const remarkPromptReferences = () => (tree: MarkdownAstNode) => {
  transformPromptReferenceNodes(tree);
};

/**
 * Stable `react-markdown` `code` renderer. Defined at module scope so React
 * reuses the CodeBlock instance across parent re-renders (copy / scroll state).
 */
function MarkdownCode({
  children,
  className,
}: {
  children?: ReactNode;
  className?: string;
}) {
  const { forcedTheme, resolvedTheme } = useTheme();
  const theme = forcedTheme ?? resolvedTheme;
  const languageMatch = /language-(\w+)/.exec(className || "");
  const language = languageMatch ? languageMatch[1] : "";
  const codeLanguage = normalizeCodeblockLanguage(language);
  const codeContent = String(children).replace(/\n$/, "");
  const isMultiLine = codeContent.includes("\n");

  return language || isMultiLine ? (
    <CodeBlock
      language={
        codeLanguage === "text"
          ? { value: codeLanguage, label: language }
          : codeLanguage
      }
      value={codeContent}
      theme={theme === "dark" ? "dark" : "light"}
    />
  ) : (
    <code className="bg-secondary rounded border px-0.5 [:is(p,li,td,th)>&]:text-xs">
      {codeContent}
    </code>
  );
}

/**
 * Stable `react-markdown` `a` renderer. Defined at module scope so custom-element
 * types stay stable across parent re-renders.
 */
function MarkdownLink({
  children,
  href,
  node,
}: {
  children?: ReactNode;
  href?: string;
  node?: ReactMarkdownNode;
}) {
  const mentionsEnabled = useContext(MentionsEnabledContext);

  const promptReference = parsePromptReferenceMarkdownHref(href);
  if (promptReference) {
    return (
      <PromptReferenceButton
        promptRef={promptReference}
        fallbackText={getNodeTextContent(children)}
      />
    );
  }

  // Handle mention links (comment views only, see MentionsEnabledContext).
  // Only links the mention pass marked — an `@` glued to a well-formed
  // `user:<id>` href, the shape the server validates on write — render as a
  // badge; a bare `[Name](user:id)` stays an unsafe link so it cannot spoof a
  // badge with an unvalidated display name or user id.
  // getNodeTextContent keeps markdown characters in a stored display name
  // (`*Maya*`, backticks, brackets) from flattening to "[object Object]".
  const userId =
    mentionsEnabled && isMentionLinkNode(node) && href
      ? parseMentionUserHref(href)
      : null;
  if (userId) {
    return (
      <MentionBadge
        userId={userId}
        displayName={getNodeTextContent(children)}
      />
    );
  }

  // Handle regular links. These are user-content URLs opened in a
  // new tab (target="_blank"), so a native <a> is correct: a Next.js
  // <Link> gives no client-routing benefit for an external new-tab
  // navigation, but it DOES run the router's href validation, which
  // throws "Invalid href '…' passed to next/router" for the many
  // malformed URLs embedded in trace content (e.g. a URL containing
  // a second `https://`). That was a top Sentry noise family
  // (LANGFUSE-5DZ / 5EA / 5ER, ~40k lifetime events). getSafeLinkUrl
  // already gates the protocol/shape; a native <a> never validates.
  // Re-apply NEXT_PUBLIC_BASE_PATH for root-relative internal hrefs,
  // which <Link> used to prepend automatically (subpath deploys).
  const safeHref = getSafeLinkUrl(href);
  if (safeHref) {
    return (
      <a
        href={prependBasePathToInternalHref(
          safeHref,
          env.NEXT_PUBLIC_BASE_PATH ?? "",
        )}
        className="underline"
        target="_blank"
        rel="noopener noreferrer"
      >
        {children}
      </a>
    );
  }
  return <span className="text-muted-foreground underline">{children}</span>;
}

/**
 * Marks stored mention links and removes the literal `@` they keep in front
 * of the link (`@[Name](user:id)`). MentionBadge renders its own `@`, so the
 * stored character has to go once the link renders as a badge or the name
 * shows as `@@Name`. Only the `@` glued to a well-formed mention link is
 * consumed — an extra typed one (`@@[Name](user:id)`) stays visible.
 *
 * The marker (see MENTION_LINK_DATA_ATTRIBUTE) doubles as the render-time
 * mention gate: it is only set when the stored text matched the same shape
 * the server validated on write, so renderers can trust it.
 */
const markMentionLinks = (node: MarkdownAstNode): void => {
  const children = node.children;
  if (!Array.isArray(children)) return;

  for (const child of children) markMentionLinks(child);

  for (let index = 0; index < children.length - 1; index += 1) {
    const current = children[index];
    const next = children[index + 1];
    if (
      current?.type !== "text" ||
      typeof current.value !== "string" ||
      !current.value.endsWith("@") ||
      next?.type !== "link" ||
      typeof next.url !== "string" ||
      parseMentionUserHref(next.url) === null
    )
      continue;
    current.value = current.value.slice(0, -1);
    next.data = {
      ...next.data,
      hProperties: {
        ...next.data?.hProperties,
        [MENTION_LINK_DATA_ATTRIBUTE]: "",
      },
    };
  }
};

const remarkMentionLinkMarker = () => (tree: MarkdownAstNode) => {
  markMentionLinks(tree);
};

const remarkPluginsDefault = [remarkGfm];
const remarkPluginsWithPromptRefs = [remarkGfm, remarkPromptReferences];
const remarkPluginsWithMentions = [remarkGfm, remarkMentionLinkMarker];
const remarkPluginsWithMentionsAndPromptRefs = [
  remarkGfm,
  remarkMentionLinkMarker,
  remarkPromptReferences,
];
const markdownUrlTransform: NonNullable<Options["urlTransform"]> = (
  url,
  key,
) => {
  const descriptor = classifyMediaValue(url);
  return key === "src" && descriptor?.kind === "s3"
    ? url
    : defaultUrlTransform(url);
};

/**
 * Comment views (`enableMentions`) additionally let mention hrefs through,
 * which `defaultUrlTransform` strips (it only keeps http(s), mailto, irc(s)
 * and xmpp) — that stripping is why mention badges never rendered (#21698).
 * Only links the mention pass marked (see MENTION_LINK_DATA_ATTRIBUTE) pass,
 * so a bare `[Name](user:id)` — which the server never validated — keeps
 * going through default sanitization, as does everything else, including
 * `javascript:`.
 */
const markdownUrlTransformWithMentions: NonNullable<Options["urlTransform"]> = (
  url,
  key,
  node,
) =>
  key === "href" &&
  parseMentionUserHref(url) !== null &&
  isMentionLinkNode(node)
    ? url
    : markdownUrlTransform(url, key, node);

// In a muted view (`group/markdown` with `data-muted`) headings keep the foreground colour. Their margin
// replaces the 8px `space-y-2` margin of the block they sit in, so text sits 6px under them.
const mutedHeading =
  "group-data-muted/markdown:text-foreground group-data-muted/markdown:not-last:mb-1.5";

// Module-level so custom-element types stay stable across parent re-renders.
// Inline renderers (especially `pre`, which wraps fenced `code`) are a new
// component type every render and remount CodeBlock, dropping local state.
const markdownComponents: NonNullable<Options["components"]> = {
  p({ children, node }) {
    if (isImageNode(node)) {
      return children;
    }
    return (
      <p className="mb-2 whitespace-pre-wrap last:mb-0">
        <ParagraphContent>{children}</ParagraphContent>
      </p>
    );
  },
  a: MarkdownLink,
  ul({ children }) {
    if (isChecklist(children)) return <TaskList>{children}</TaskList>;

    // Nested items contain a block list after the label. list-outside
    // plus left padding keeps the marker in the gutter beside that line.
    return <ul className="list-outside list-disc pl-6">{children}</ul>;
  },
  ol({ children, start }) {
    return (
      <HangingCheckboxContext.Provider value={false}>
        <ol start={start} className="list-outside list-decimal pl-6">
          {children}
        </ol>
      </HangingCheckboxContext.Provider>
    );
  },
  li({ children, className }) {
    return (
      <li className={cn("mt-1", className === "task-list-item" && "relative")}>
        {transformListItemChildren(children)}
      </li>
    );
  },
  // Only task list items render an input.
  input: TaskCheckbox,
  pre({ children }) {
    return <pre className="py-2">{children}</pre>;
  },
  h1({ children }) {
    return (
      <h1 className={cn("text-2xl font-bold", mutedHeading)}>{children}</h1>
    );
  },
  h2({ children }) {
    return (
      <h2 className={cn("text-xl font-bold", mutedHeading)}>{children}</h2>
    );
  },
  h3({ children }) {
    return (
      <h3 className={cn("text-lg font-bold", mutedHeading)}>{children}</h3>
    );
  },
  h4({ children }) {
    return (
      <h4 className={cn("text-base font-bold", mutedHeading)}>{children}</h4>
    );
  },
  h5({ children }) {
    return (
      <h5 className={cn("text-base font-bold", mutedHeading)}>{children}</h5>
    );
  },
  h6({ children }) {
    return (
      <h6 className={cn("text-xs font-bold", mutedHeading)}>{children}</h6>
    );
  },
  code: MarkdownCode,
  blockquote({ children }) {
    return (
      <blockquote className="border-l-4 pl-4 italic">{children}</blockquote>
    );
  },
  img({ src, alt }) {
    const descriptor = classifyMediaValue(src);
    if (descriptor?.kind === "s3") {
      return (
        <MediaReferenceTag descriptor={descriptor} label={alt || undefined} />
      );
    }

    const safeSrc = typeof src === "string" ? getSafeImageUrl(src) : null;
    return safeSrc ? <ResizableImage src={safeSrc} alt={alt} /> : null;
  },
  hr() {
    return <hr className="my-4" />;
  },
  table({ children }) {
    return (
      <div className="overflow-x-auto rounded border text-xs">
        <table className="min-w-full divide-y">{children}</table>
      </div>
    );
  },
  thead({ children }) {
    return <thead>{children}</thead>;
  },
  tbody({ children }) {
    return <tbody className="divide-border divide-y">{children}</tbody>;
  },
  tr({ children }) {
    return <tr>{children}</tr>;
  },
  th({ children }) {
    return (
      <th className="px-4 py-2 text-left text-xs font-bold tracking-wider uppercase">
        {children}
      </th>
    );
  },
  td({ children }) {
    return <td className="px-4 py-2 whitespace-nowrap">{children}</td>;
  },
};

function MarkdownRenderer({ markdown }: { markdown: string }) {
  const promptReferenceProjectId = usePromptReferenceProjectId();
  const mentionsEnabled = useContext(MentionsEnabledContext);
  const characterLimit = useMarkdownRenderCharacterLimit();

  // Guard against payloads that would overflow the JS call stack while
  // react-markdown recursively walks the parsed tree (crashes Firefox, whose
  // stack is much smaller than Chrome's). Rendered as plain text instead.
  // See markdown-render-limits.ts for the mechanism.
  const tooLargeOrDeep = useMemo(
    () => exceedsMarkdownRenderLimits(markdown, characterLimit),
    [markdown, characterLimit],
  );

  if (tooLargeOrDeep) {
    return (
      <div className="space-y-2 overflow-x-auto text-sm">
        <div className="text-muted-foreground flex items-center gap-1 text-xs">
          <Info size="sm" />
          Content is too large or deeply nested to render as markdown.
          Displaying as plain text.
        </div>
        <pre className="text-sm break-words whitespace-pre-wrap">
          {markdown}
        </pre>
      </div>
    );
  }

  // Try to parse markdown content

  try {
    // If parsing succeeds, render with ReactMarkdown
    return (
      <div className="space-y-2 overflow-x-auto text-sm wrap-break-word">
        <MemoizedReactMarkdown
          remarkPlugins={
            mentionsEnabled
              ? promptReferenceProjectId
                ? remarkPluginsWithMentionsAndPromptRefs
                : remarkPluginsWithMentions
              : promptReferenceProjectId
                ? remarkPluginsWithPromptRefs
                : remarkPluginsDefault
          }
          components={markdownComponents}
          urlTransform={
            mentionsEnabled
              ? markdownUrlTransformWithMentions
              : markdownUrlTransform
          }
        >
          {markdown}
        </MemoizedReactMarkdown>
      </div>
    );
  } catch {
    // fallback to JSON view if markdown parsing fails

    return (
      <>
        <div className="text-muted-foreground flex items-center gap-1 text-xs">
          <Info size="sm" />
          Markdown parsing failed. Displaying raw JSON.
        </div>
        <JSONView json={markdown} className="min-w-0" />
      </>
    );
  }
}
export function MarkdownViewContent({
  state,
  muted = false,
  taskLists = "checkbox",
  enableMentions = false,
}: {
  state: MarkdownViewState;
  /** Body text in the muted colour, headings in the foreground colour, text closer under a heading. */
  muted?: boolean;
  /** `text`: task items show `[x]` / `[ ]` as typed, not a checkbox. */
  taskLists?: "checkbox" | "text";
  /** Render `@[Name](user:id)` comment mentions as mention badges. Comment views only; untrusted markdown keeps `user:` URLs blocked. */
  enableMentions?: boolean;
}) {
  const {
    markdown,
    audio,
    standaloneMediaDescriptor,
    inlineMediaReferenceStrings,
    remainingMedia,
  } = state;
  return (
    <MentionsEnabledContext.Provider value={enableMentions}>
      <TaskListAsTextContext.Provider value={taskLists === "text"}>
        <div
          data-muted={muted || undefined}
          className={cn(
            "group/markdown grid grid-flow-row gap-2",
            muted ? "text-muted-foreground" : "text-foreground-secondary",
          )}
        >
          {typeof markdown === "string" ? (
            // plain string
            standaloneMediaDescriptor?.kind === "s3" ? (
              <MediaReferenceTag descriptor={standaloneMediaDescriptor} />
            ) : inlineMediaReferenceStrings.length > 0 ? (
              inlineMediaReferenceStrings.map((referenceString, index) => (
                <LangfuseMediaView
                  key={`${referenceString}-${index}`}
                  mediaReferenceString={referenceString}
                />
              ))
            ) : (
              <MarkdownRenderer markdown={markdown} />
            )
          ) : (
            // content parts (multi-modal)
            (markdown ?? []).map(renderContentPart)
          )}
          {audio ? (
            <>
              <MarkdownRenderer
                markdown={
                  audio.transcript ? "[Audio] \n" + audio.transcript : ""
                }
              />
              <LangfuseMediaView
                mediaReferenceString={audio.data.referenceString}
              />
            </>
          ) : null}
          {remainingMedia.length > 0 && (
            <>
              <div className="text-muted-foreground border-t py-1 text-xs">
                Media
              </div>
              <div className="flex flex-wrap gap-2">
                {remainingMedia.map((m) => (
                  <LangfuseMediaView
                    mediaAPIReturnValue={m}
                    variant="icon"
                    key={m.mediaId}
                  />
                ))}
              </div>
            </>
          )}
        </div>
      </TaskListAsTextContext.Provider>
    </MentionsEnabledContext.Provider>
  );

  function renderContentPart(
    content: NonNullable<z.input<typeof OpenAIContentParts>>[number],
    index: number,
  ) {
    // A bare reference string is a whole part (LFE-9577).
    if (isMediaReferencePart(content)) {
      return <LangfuseMediaView key={index} mediaReferenceString={content} />;
    }

    if (isAiSdkFileContentPart(content)) {
      return (
        <LangfuseMediaView key={index} mediaReferenceString={content.data} />
      );
    }

    if (isOpenAITextContentPart(content)) {
      return <MarkdownRenderer key={index} markdown={content.text} />;
    }

    if (content.type === "image_url") {
      const imageUrl = content.image_url.url;
      const descriptor = classifyMediaValue(imageUrl);

      if (descriptor?.kind === "s3") {
        return <MediaReferenceTag key={index} descriptor={descriptor} />;
      }

      const safeImageUrl =
        typeof imageUrl === "string" &&
        OpenAIUrlImageUrl.safeParse(imageUrl).success
          ? getSafeImageUrl(imageUrl)
          : null;

      if (safeImageUrl) {
        return (
          <div key={index}>
            <ResizableImage src={safeImageUrl} />
          </div>
        );
      }
      if (MediaReferenceStringSchema.safeParse(imageUrl).success) {
        return (
          <LangfuseMediaView key={index} mediaReferenceString={imageUrl} />
        );
      }
      return (
        <div
          key={index}
          className="grid grid-cols-[auto_1fr] items-center gap-2"
        >
          <span title="<Base64 data URI>" className="h-4 w-4">
            <ImageOff size="base" />
          </span>
          <span className="truncate text-sm" title={imageUrl.toString()}>
            {imageUrl.toString()}
          </span>
        </div>
      );
    }

    return content.type === "input_audio" ? (
      <LangfuseMediaView
        key={index}
        mediaReferenceString={content.input_audio.data}
      />
    ) : null;
  }
}
