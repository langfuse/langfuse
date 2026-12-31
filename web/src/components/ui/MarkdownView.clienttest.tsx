/* eslint-disable @repo/prefer-stories-over-client-tests */
import { fireEvent, render, screen } from "@testing-library/react";
import { MarkdownView } from "@/src/components/ui/MarkdownView";
import {
  MarkdownViewContent,
  prependBasePathToInternalHref,
} from "./MarkdownViewContent";
import { MarkdownJsonView } from "@/src/components/ui/MarkdownJsonView";
import { ClipboardProvider } from "@/src/context/ClipboardContext/ClipboardProvider";
import { CodeHighlightingProvider } from "@/src/context/CodeHighlightingContext/CodeHighlightingProvider";
import { type PropsWithChildren } from "react";
import { MarkdownViewController } from "./MarkdownViewController";
import { IOSection } from "./IOSection";
import { copyTextToClipboard } from "@/src/utils/clipboard";
import type * as ClipboardUtils from "@/src/utils/clipboard";

vi.mock("@/src/utils/clipboard", async (importOriginal) => ({
  ...(await importOriginal<typeof ClipboardUtils>()),
  copyTextToClipboard: vi.fn(),
}));

vi.mock("next/router", () => ({
  useRouter: () => ({ query: { projectId: "project-1" } }),
}));

vi.mock("next-themes", () => ({
  useTheme: () => ({ resolvedTheme: "light" }),
}));

vi.mock("@/src/features/posthog-analytics/usePostHogClientCapture", () => ({
  usePostHogClientCapture: () => vi.fn(),
}));

const { resolveExternalMediaQueryMock } = vi.hoisted(() => ({
  resolveExternalMediaQueryMock: vi.fn(() => ({
    isError: false,
    data: undefined,
    refetch: vi.fn(),
  })),
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    media: {
      resolveExternalMedia: {
        useQuery: resolveExternalMediaQueryMock,
      },
    },
  },
}));

vi.mock(
  "@/src/ee/features/external-media-storage/hooks/useHasExternalMediaStorageAccess",
  () => ({ useHasExternalMediaStorageAccess: () => true }),
);

function MarkdownTestProviders({ children }: PropsWithChildren) {
  return (
    <ClipboardProvider>
      <CodeHighlightingProvider>{children}</CodeHighlightingProvider>
    </ClipboardProvider>
  );
}

const renderMarkdown = (markdown: string) =>
  render(<MarkdownView markdown={markdown} />, {
    wrapper: MarkdownTestProviders,
  });

describe("MarkdownView composition", () => {
  it("renders content without a section header", () => {
    renderMarkdown("A **content-only** message");
    expect(screen.getByText("content-only")).toBeInTheDocument();
    expect(screen.queryByTitle("Copy to clipboard")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Collapse/ }),
    ).not.toBeInTheDocument();
  });

  it("lets a host own the section and copy prepared content", () => {
    render(
      <MarkdownViewController
        markdown={[
          { type: "text", text: "First" },
          { type: "text", text: "Second" },
        ]}
      >
        {(state) => (
          <IOSection title="Host" onCopy={state.copy}>
            <MarkdownViewContent state={state} />
          </IOSection>
        )}
      </MarkdownViewController>,
    );
    expect(screen.getByText("First")).toBeInTheDocument();
    expect(screen.getByText("Second")).toBeInTheDocument();
    fireEvent.click(screen.getByTitle("Copy to clipboard"));
    expect(copyTextToClipboard).toHaveBeenLastCalledWith("First\nSecond");
  });

  it("renders MarkdownJsonView without section controls", () => {
    render(<MarkdownJsonView content="Message body" />);
    expect(screen.getByText("Message body")).toBeInTheDocument();
    expect(screen.queryByTitle("Copy to clipboard")).not.toBeInTheDocument();
  });

  it("renders multimodal content without a section", () => {
    render(
      <MarkdownJsonView
        content={[
          { type: "text", text: "Short instruction" },
          {
            type: "image_url",
            image_url: { url: `data:image/png;base64,${"A".repeat(1_000)}` },
          },
        ]}
      />,
    );
    expect(
      screen.queryByRole("button", { name: "Collapse system" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Short instruction")).toBeInTheDocument();
  });

  it("does not collapse long content without a section caller", () => {
    render(
      <MarkdownJsonView content={"Long system instruction. ".repeat(30)} />,
    );
    expect(
      screen.getByText("Long system instruction. ".repeat(30).trim()),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", {
        name: /(?:Expand|Collapse) Named prompt/,
      }),
    ).not.toBeInTheDocument();
  });
});

describe("MarkdownView external S3 media", () => {
  it("renders a standalone S3 media URI as external media", () => {
    const uri = "s3://customer-bucket/media/photo.png";

    renderMarkdown(uri);

    expect(
      screen.getByRole("button", { name: "PNG media" }),
    ).toBeInTheDocument();
    expect(resolveExternalMediaQueryMock).toHaveBeenCalledWith(
      { projectId: "project-1", uri },
      expect.objectContaining({ enabled: false }),
    );
  });

  it("renders a Markdown S3 image and preserves its alt text", () => {
    const uri = "s3://customer-bucket/media/photo.png";

    renderMarkdown(`![Product photo](${uri})`);

    expect(
      screen.getByRole("button", { name: "Product photo media" }),
    ).toBeInTheDocument();
  });

  it("renders an OpenAI image_url S3 URI as external media", () => {
    const uri = "s3://customer-bucket/media/photo.png";

    render(
      <MarkdownJsonView
        content={[{ type: "image_url", image_url: { url: uri } }]}
      />,
    );

    expect(
      screen.getByRole("button", { name: "PNG media" }),
    ).toBeInTheDocument();
  });
});

describe("MarkdownView link rendering", () => {
  it("renders an external link as a native anchor opening in a new tab", () => {
    const { container } = renderMarkdown("[example](https://example.com/page)");

    const anchor = container.querySelector("a");
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute("href")).toBe("https://example.com/page");
    expect(anchor?.getAttribute("target")).toBe("_blank");
    expect(anchor?.getAttribute("rel")).toBe("noopener noreferrer");
  });

  // Regression guard for the Sentry "Invalid href '…' passed to next/router"
  // noise family (LANGFUSE-5DZ / 5EA / 5ER, ~40k lifetime events): user-content
  // markdown embeds URLs that a Next.js <Link> rejects (repeated `//` from an
  // embedded second `https://`, etc.). A native <a> never runs the router's
  // href validation, so such a link must render without throwing — a
  // regression to <Link> would throw here.
  it("renders a malformed user URL as an anchor without throwing", () => {
    const malformed =
      "https://www.example.com/a%22,%22thumb%22:%22https://assets.example.com/b";

    expect(() => renderMarkdown(`[bad](${malformed})`)).not.toThrow();

    const { container } = renderMarkdown(`[bad](${malformed})`);
    const anchor = container.querySelector("a");
    expect(anchor).not.toBeNull();
    expect(anchor?.getAttribute("target")).toBe("_blank");
  });

  it("renders an unsafe-protocol link as plain text, not an anchor", () => {
    const { container } = renderMarkdown("[x](javascript:alert(1))");

    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("x");
  });
});

const NESTED_BULLET_MARKDOWN = `Langfuse is an open-source observability and analytics tool for LLM applications.

In practical terms, it helps you:

- **Track and debug LLM calls**
  - Log prompts, model responses, latency, errors, and metadata
- **Evaluate quality**
  - Run evaluations on outputs (automatic metrics or human feedback)
- **Monitor in production**
  - Dashboards for usage, cost, latency, and failure rates`;

const NESTED_ORDERED_MARKDOWN = `Steps:

1. **Prepare the dataset**
   1. Collect traces
   2. Label outcomes
2. **Run the eval**
   1. Score outputs`;

const directChildren = (parent: Element, tagName: string) =>
  Array.from(parent.children).filter(
    (child) => child.tagName === tagName.toUpperCase(),
  );

describe("MarkdownView ordered lists", () => {
  it("preserves an explicit ordered-list start number", () => {
    const { container } = renderMarkdown("2.");

    expect(container.querySelector("ol")?.getAttribute("start")).toBe("2");
  });
});

describe("MarkdownView list item layout", () => {
  // A list item that also contains a nested list has a block sibling
  // after the label. Markers use list-outside and matching left padding
  // so they sit in the gutter beside the first line.
  it("places nested bullet markers outside the item content box", () => {
    const { container } = renderMarkdown(NESTED_BULLET_MARKDOWN);

    const topList = container.querySelector("ul");
    expect(topList).not.toBeNull();
    expect(topList?.className).toContain("list-outside");
    expect(topList?.className).not.toContain("list-inside");
    expect(topList?.className).toContain("pl-6");

    const topItems = directChildren(topList!, "li");
    expect(topItems).toHaveLength(3);
    expect(
      topItems.map((item) => item.querySelector("strong")?.textContent),
    ).toEqual([
      "Track and debug LLM calls",
      "Evaluate quality",
      "Monitor in production",
    ]);

    for (const item of topItems) {
      const nested = item.querySelector(":scope > ul");
      expect(nested).not.toBeNull();
      expect(nested?.className).toContain("pl-6");
      expect(item.className).not.toContain("[&>ul]:pl-4");
    }
  });

  it("places nested numbered-list markers outside the item content box", () => {
    const { container } = renderMarkdown(NESTED_ORDERED_MARKDOWN);

    const topList = container.querySelector("ol");
    expect(topList).not.toBeNull();
    expect(topList?.className).toContain("list-outside");
    expect(topList?.className).not.toContain("list-inside");
    expect(topList?.className).toContain("pl-6");

    const topItems = directChildren(topList!, "li");
    expect(topItems).toHaveLength(2);

    for (const item of topItems) {
      const nested = item.querySelector(":scope > ol");
      expect(nested).not.toBeNull();
      expect(nested?.className).toContain("pl-6");
      expect(item.className).not.toContain("[&>ol]:pl-4");
    }
  });

  it("does not emit an empty trailing list item for a nested bullet list", () => {
    const { container } = renderMarkdown(NESTED_BULLET_MARKDOWN);
    const topItems = directChildren(container.querySelector("ul")!, "li");

    expect(
      topItems.every((item) => (item.textContent ?? "").trim().length > 0),
    ).toBe(true);
  });
});

describe("MarkdownView checklists", () => {
  it("hangs the checkbox in the gutter only where the list has no marker", () => {
    const { container } = renderMarkdown(
      "- [x] Only item\n\n1. [x] Numbered\n\n- [x] Loose one\n\n- [ ] Loose two",
    );
    const [single, numbered, loose] = Array.from(
      container.querySelectorAll("ul, ol"),
    );

    // A one-item checklist drops its bullet for the hanging checkbox.
    expect(single).toHaveClass("list-none");
    expect(single!.querySelector("input")).toHaveClass("absolute");

    // A numbered checklist keeps the number, so the checkbox stays inline.
    expect(numbered).toHaveClass("list-decimal");
    expect(numbered!.querySelector("input")).not.toHaveClass("absolute");

    // A loose item's label starts at the text column, with no leading space.
    expect(loose!.querySelector("p")!.textContent).toBe("Loose one");
  });

  it("shows task markers as typed where task lists render as text", () => {
    const { container } = render(
      <MarkdownView markdown={"- [x] Done\n- [ ] Open"} taskLists="text" />,
    );
    const list = container.querySelector("ul");

    expect(container.querySelector("input")).toBeNull();
    expect(list).toHaveClass("list-disc");
    expect(
      Array.from(list!.querySelectorAll("li"), (item) =>
        item.textContent!.trim(),
      ),
    ).toEqual(["[x] Done", "[ ] Open"]);
  });
});

describe("MarkdownView code blocks", () => {
  // A random React key (and an inline `code` renderer, which is a new
  // component type every parent render) remounted CodeBlock and dropped
  // local state such as the copy-button checkmark and scroll position.
  it("reuses the same code block instance across re-renders", () => {
    const markdown = "```js\nconst x = 1;\n```";
    const { container, rerender } = render(
      <MarkdownView markdown={markdown} />,
      { wrapper: MarkdownTestProviders },
    );

    const codeblock = container.querySelector(".codeblock");
    expect(codeblock).not.toBeNull();

    rerender(<MarkdownView markdown={markdown} />);

    expect(container.querySelector(".codeblock")).toBe(codeblock);
  });

  it("renders two identical fenced blocks as distinct instances", () => {
    const { container } = renderMarkdown(
      "```js\nconst x = 1;\n```\n\n```js\nconst x = 1;\n```",
    );

    expect(container.querySelectorAll(".codeblock")).toHaveLength(2);
  });
});

describe("MarkdownView comment mention badges", () => {
  // Comment views opt in via `enableMentions`; untrusted markdown (traces,
  // LLM output) renders through the same renderer without the flag and must
  // keep treating `user:` URLs as unsafe.
  const renderWithMentions = (markdown: string) =>
    render(<MarkdownView markdown={markdown} enableMentions />);

  const mentionBadge = (container: HTMLElement, userId: string) =>
    container.querySelector(`[data-user-id="${userId}"]`);

  it("renders a stored comment mention as a mention badge", () => {
    const { container } = renderWithMentions("Hi @[Maya](user:user-123)!");

    const badge = mentionBadge(container, "user-123");
    expect(badge).not.toBeNull();
    expect(badge!.textContent).toBe("@Maya");
    // Mentions are badges, not anchors.
    expect(container.querySelector("a")).toBeNull();
  });

  it("does not duplicate the @ stored in front of the mention link", () => {
    const { container } = renderWithMentions("Hi @[Maya](user:user-123)!");

    expect(container.textContent).toContain("Hi @Maya!");
    expect(container.textContent).not.toContain("@@Maya");
  });

  it("renders mentions at the start, middle and end of a comment", () => {
    const { container } = renderWithMentions(
      "@[Maya](user:user-123) start, middle @[Noor](user:noor-42) middle, end @[Sam](user:sam-7).",
    );

    expect(mentionBadge(container, "user-123")!.textContent).toBe("@Maya");
    expect(mentionBadge(container, "noor-42")!.textContent).toBe("@Noor");
    expect(mentionBadge(container, "sam-7")!.textContent).toBe("@Sam");
    expect(container.textContent).toBe(
      "@Maya start, middle @Noor middle, end @Sam.",
    );
  });

  it("renders a mention inside a list item without doubling the @", () => {
    const { container } = renderWithMentions("- ping @[Maya](user:user-123)");

    expect(container.querySelector("li")!.textContent).toBe("ping @Maya");
  });

  it.each([
    ["*Maya*", "@Maya"],
    ["`Maya`", "@Maya"],
    ["user_name", "@user_name"],
    // Canonical names may contain square brackets (#14836).
    ["Maya [Platform Team]", "@Maya [Platform Team]"],
  ])(
    "renders the display name %s as %s without [object Object]",
    (storedName, expectedBadge) => {
      const { container } = renderWithMentions(
        `@[${storedName}](user:user-123)`,
      );

      expect(container.textContent).not.toContain("[object Object]");
      expect(mentionBadge(container, "user-123")!.textContent).toBe(
        expectedBadge,
      );
    },
  );

  it("keeps a bare user: link without a preceding @ blocked as an unsafe link", () => {
    // The server only sanitizes `@[Name](user:id)` (MENTION_REGEX requires the
    // `@`), so a bare link never had its user validated. Badging it anyway
    // would let a comment spoof mention badges for arbitrary display names,
    // so it must fall through to the unsafe-link rendering.
    const { container } = renderWithMentions("[Maya](user:user-123)");

    expect(container.querySelector("[data-user-id]")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toBe("Maya");
  });

  it("blocks a bare user: link without the comment opt-in", () => {
    const { container } = render(
      <MarkdownView markdown="[Maya](user:user-123)" />,
    );

    expect(container.querySelector("[data-user-id]")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toBe("Maya");
  });

  it("keeps one literal @ when a comment starts a mention with two", () => {
    // Only the `@` glued to the mention link is consumed; a typed extra one
    // stays visible, so the comment reads `@@Maya`, not `Maya`.
    const { container } = renderWithMentions("@@[Maya](user:user-123)");

    expect(container.textContent).toBe("@@Maya");
    expect(mentionBadge(container, "user-123")!.textContent).toBe("@Maya");
  });

  it("keeps a user: link whose user id has an invalid shape as plain text", () => {
    // 31 characters: one past the id cap the mention format allows.
    const { container } = renderWithMentions(`@[Maya](user:${"a".repeat(31)})`);

    expect(container.querySelector("[data-user-id]")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("@Maya");
  });

  it("does not render a mention badge without the comment opt-in", () => {
    const { container } = render(
      <MarkdownView markdown="@hi @[Maya](user:user-123)" />,
    );

    expect(container.querySelector("[data-user-id]")).toBeNull();
    expect(container.querySelector("a")).toBeNull();
    // Still readable as plain text in the muted unsafe-link span.
    expect(container.textContent).toContain("@Maya");
  });

  it("still blocks javascript: URLs when mention rendering is enabled", () => {
    const { container } = renderWithMentions("[x](javascript:alert(1))");

    expect(container.querySelector("a")).toBeNull();
    expect(container.textContent).toContain("x");
  });
});

describe("prependBasePathToInternalHref", () => {
  // A native <a> loses the NEXT_PUBLIC_BASE_PATH that <Link> used to prepend to
  // root-relative internal hrefs; this helper restores it for subpath deploys.
  it("prepends the base path to a root-relative internal href", () => {
    expect(
      prependBasePathToInternalHref("/project/abc/traces/def", "/lf"),
    ).toBe("/lf/project/abc/traces/def");
  });

  it("is a no-op when no base path is configured", () => {
    expect(prependBasePathToInternalHref("/project/abc", "")).toBe(
      "/project/abc",
    );
  });

  it("leaves absolute URLs untouched", () => {
    expect(
      prependBasePathToInternalHref("https://example.com/page", "/lf"),
    ).toBe("https://example.com/page");
    expect(prependBasePathToInternalHref("mailto:a@b.com", "/lf")).toBe(
      "mailto:a@b.com",
    );
  });

  it("leaves protocol-relative, hash, search and dot-relative refs untouched", () => {
    expect(prependBasePathToInternalHref("//evil.example.com", "/lf")).toBe(
      "//evil.example.com",
    );
    expect(prependBasePathToInternalHref("#section", "/lf")).toBe("#section");
    expect(prependBasePathToInternalHref("?tab=io", "/lf")).toBe("?tab=io");
    expect(prependBasePathToInternalHref("./sibling", "/lf")).toBe("./sibling");
  });
});
