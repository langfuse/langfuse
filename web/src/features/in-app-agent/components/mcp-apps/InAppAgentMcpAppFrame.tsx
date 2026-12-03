"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTheme } from "next-themes";
import {
  AppBridge,
  buildAllowAttribute,
  McpUiResourceMetaSchema,
  type McpUiHostCapabilities,
  type McpUiHostContext,
  type McpUiResourceMeta,
} from "@modelcontextprotocol/ext-apps/app-bridge";
import type { InAppAgentMcpAppResult } from "@langfuse/shared/in-app-agent";
import { Loader2 } from "@langfuse/icons";
import { api } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import { setMcpAppModelContext } from "@/src/features/in-app-agent/lib/mcpAppModelContext";
import { getInAppAgentError } from "@/src/features/in-app-agent/components/utils/utils";
import {
  MCP_APP_SANDBOX_READY,
  MCP_APP_SANDBOX_RENDER,
  type McpAppSandboxRenderMessage,
} from "@/src/features/in-app-agent/lib/mcpAppSandboxProtocol";
import { buildMcpAppCsp } from "./frameDocument";
import { SandboxPostMessageTransport } from "./sandboxTransport";

/**
 * One MCP App view, hosted for a tool call in the drawer.
 *
 * The iframe loads the sandbox proxy page (`mcpAppSandbox.ts`), on its own
 * origin when one is configured: Langfuse's cookies stay behind, and the
 * drawer is out of reach. Once the page is ready, the drawer posts it the
 * view's HTML and policy (`frameDocument.ts`), which it writes into its own
 * document; the view so runs at a real URL, as app runtimes such as Next.js
 * resolve URLs against `location.href`. It talks to Halo only through
 * `AppBridge`: Halo sends the call's input and result, and handles the
 * view's tool calls (proxied to the app's MCP server as the user, read-only),
 * links, chat messages and model-context updates.
 */

const HOST_INFO = { name: "langfuse-halo", version: "0.1.0" } as const;
const MAX_FRAME_HEIGHT_PX = 640;
const INITIAL_FRAME_HEIGHT_PX = 160;

const ignore = () => undefined;
const IS_DEV = process.env.NODE_ENV === "development";

function readResourceMeta(meta: unknown): McpUiResourceMeta | undefined {
  const ui = (meta as { ui?: unknown } | undefined)?.ui;
  const parsed = McpUiResourceMetaSchema.safeParse(ui);
  return parsed.success ? parsed.data : undefined;
}

const textOf = (content: readonly unknown[] | undefined) =>
  (content ?? [])
    .flatMap((block) =>
      typeof block === "object" &&
      block !== null &&
      (block as { type?: unknown }).type === "text" &&
      typeof (block as { text?: unknown }).text === "string"
        ? [(block as { text: string }).text]
        : [],
    )
    .join("\n");

export function InAppAgentMcpAppFrame({
  app,
  projectId,
  conversationId,
  sendMessage,
  isCompact,
}: {
  app: InAppAgentMcpAppResult;
  projectId: string;
  conversationId: string;
  sendMessage: (text: string) => Promise<boolean>;
  isCompact?: boolean;
}) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const bridgeRef = useRef<AppBridge | null>(null);
  const [bridgeReady, setBridgeReady] = useState(false);
  const [height, setHeight] = useState(INITIAL_FRAME_HEIGHT_PX);
  const [frameError, setFrameError] = useState<string | null>(null);
  const { resolvedTheme } = useTheme();
  const callTool = api.inAppAgent.callMcpAppTool.useMutation();
  const callToolRef = useRef(callTool.mutateAsync);
  callToolRef.current = callTool.mutateAsync;
  const sendMessageRef = useRef(sendMessage);
  sendMessageRef.current = sendMessage;

  const resource = api.inAppAgent.readMcpAppResource.useQuery(
    { projectId, conversationId, toolCallId: app.toolCallId },
    {
      // A `ui://` document only changes on the server's deploy. Under
      // `next dev`, the widget page's HTML is good for one load only.
      staleTime: IS_DEV ? 0 : Infinity,
      refetchOnMount: IS_DEV,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      // A 429 is retried once, after the server's delay (below).
      retry: (failureCount, error) =>
        failureCount < 1 && error.data?.code !== "TOO_MANY_REQUESTS",
    },
  );
  const rateLimitRetryAt = useRateLimitRetry(resource.error, () => {
    resource.refetch().catch(ignore);
  });
  const resourceMeta = readResourceMeta(resource.data?.meta);
  const sandbox = resource.data?.sandbox;
  const sandboxUrl = sandbox?.url;
  const sandboxOrigin = sandbox?.origin ?? null;
  const canLoad = resource.isSuccess && bridgeReady;

  const hostContext = useMemo<McpUiHostContext>(
    () => ({
      theme: resolvedTheme === "dark" ? "dark" : "light",
      displayMode: "inline",
      availableDisplayModes: ["inline"],
      platform: "web",
      locale: typeof navigator === "undefined" ? undefined : navigator.language,
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      containerDimensions: { maxHeight: MAX_FRAME_HEIGHT_PX, width: 0 },
    }),
    [resolvedTheme],
  );
  const hostContextRef = useRef(hostContext);
  hostContextRef.current = hostContext;

  // Connect the bridge before the document loads, so the view's
  // `ui/initialize` finds a listener. The frame's window stays the same object
  // when it navigates to the sandbox page and when that page rewrites itself.
  useEffect(() => {
    const frameWindow = iframeRef.current?.contentWindow;
    if (!frameWindow || !sandboxUrl) {
      return;
    }

    const hostCapabilities: McpUiHostCapabilities = {
      openLinks: {},
      serverTools: {},
      message: { text: {} },
      updateModelContext: { text: {} },
      logging: {},
      sandbox: {
        permissions: resourceMeta?.permissions,
        csp: resourceMeta?.csp,
      },
    };
    const bridge = new AppBridge(null, HOST_INFO, hostCapabilities, {
      hostContext: {
        ...hostContextRef.current,
        containerDimensions: {
          maxHeight: MAX_FRAME_HEIGHT_PX,
          width: iframeRef.current?.clientWidth ?? 0,
        },
      },
    });

    bridge.addEventListener("initialized", () => {
      bridge.sendToolInput({ arguments: app.toolInput }).catch(ignore);
      bridge
        .sendToolResult({
          ...app.result,
          content: app.result.content as never,
        })
        .catch(ignore);
    });

    bridge.addEventListener("sizechange", ({ height: nextHeight }) => {
      if (typeof nextHeight === "number" && nextHeight > 0) {
        setHeight(Math.min(Math.ceil(nextHeight), MAX_FRAME_HEIGHT_PX));
      }
    });

    bridge.oncalltool = async (params) => {
      const result = await callToolRef.current({
        projectId,
        conversationId,
        toolCallId: app.toolCallId,
        name: params.name,
        arguments: params.arguments,
      });
      return result as Awaited<
        ReturnType<NonNullable<AppBridge["oncalltool"]>>
      >;
    };

    bridge.onopenlink = async ({ url }) => {
      try {
        const target = new URL(url);
        if (target.protocol !== "https:" && target.protocol !== "http:") {
          return { isError: true };
        }
        window.open(target.toString(), "_blank", "noopener,noreferrer");
        return {};
      } catch {
        return { isError: true };
      }
    };

    bridge.onmessage = async ({ content }) => {
      const text = textOf(content);
      if (!text) {
        return { isError: true };
      }
      const sent = await sendMessageRef.current(text);
      return sent ? {} : { isError: true };
    };

    bridge.onupdatemodelcontext = async ({ content, structuredContent }) => {
      const text =
        textOf(content) ||
        (structuredContent ? JSON.stringify(structuredContent) : "");
      setMcpAppModelContext({
        conversationId,
        toolCallId: app.toolCallId,
        text: text || null,
      });
      return {};
    };

    bridge.onrequestdisplaymode = async () => ({ mode: "inline" });

    let disposed = false;
    bridge
      .connect(new SandboxPostMessageTransport(frameWindow, sandboxOrigin))
      .then(() => {
        if (disposed) {
          bridge.close().catch(ignore);
          return;
        }
        bridgeRef.current = bridge;
        setBridgeReady(true);
      })
      .catch((error: unknown) => {
        setFrameError(
          error instanceof Error ? error.message : "The app could not start",
        );
      });

    return () => {
      disposed = true;
      bridgeRef.current = null;
      setBridgeReady(false);
      bridge
        .teardownResource({}, { timeout: 500 })
        .catch(ignore)
        .finally(() => {
          bridge.close().catch(ignore);
        });
    };
    // The bridge lives as long as this call's frame; its inputs are fixed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [app.toolCallId, conversationId, projectId, sandboxUrl, sandboxOrigin]);

  // Hands the view to the sandbox proxy page once it is ready, once.
  const html = resource.data?.html;
  const csp = resourceMeta?.csp;
  useEffect(() => {
    const frameWindow = iframeRef.current?.contentWindow;
    if (!canLoad || !frameWindow || html === undefined) {
      return;
    }
    const policy = buildMcpAppCsp(csp);
    let sent = false;
    const onMessage = (event: MessageEvent) => {
      if (
        sent ||
        event.source !== frameWindow ||
        (sandboxOrigin !== null && event.origin !== sandboxOrigin) ||
        (event.data as { type?: unknown } | null)?.type !==
          MCP_APP_SANDBOX_READY
      ) {
        return;
      }
      sent = true;
      const message: McpAppSandboxRenderMessage = {
        type: MCP_APP_SANDBOX_RENDER,
        html,
        csp: policy,
      };
      frameWindow.postMessage(message, sandboxOrigin ?? "*");
    };
    window.addEventListener("message", onMessage);
    return () => {
      window.removeEventListener("message", onMessage);
    };
  }, [canLoad, html, csp, sandboxOrigin]);

  useEffect(() => {
    bridgeRef.current?.setHostContext({
      ...hostContext,
      containerDimensions: {
        maxHeight: MAX_FRAME_HEIGHT_PX,
        width: iframeRef.current?.clientWidth ?? 0,
      },
    });
  }, [hostContext, bridgeReady]);

  const showBorder = resourceMeta?.prefersBorder !== false;
  const error =
    frameError ??
    (resource.error && rateLimitRetryAt === undefined
      ? resource.error.message
      : undefined);

  return (
    <div
      className={cn(
        "relative my-1.5 w-full overflow-hidden",
        showBorder && "border-border bg-background rounded-xl border",
        isCompact ? "text-[0.775rem]" : "text-sm",
      )}
      data-mcp-app-uri={app.resourceUri}
    >
      {error ? (
        <p className="text-muted-foreground p-3 text-xs">
          This result could not be shown: {error}
        </p>
      ) : (
        <>
          {!canLoad ? (
            <div className="text-muted-foreground absolute inset-0 flex items-center justify-center gap-2 text-xs">
              <Loader2 size="base" __rawClassName="animate-spin" />
              {rateLimitRetryAt !== undefined ? (
                <RetryCountdown retryAt={rateLimitRetryAt} />
              ) : (
                "Loading…"
              )}
            </div>
          ) : null}
          <iframe
            ref={iframeRef}
            title={`${app.serverToolName} result`}
            // On a sandbox origin of its own the view keeps that origin.
            // Without one it shares the app's host, so it runs opaque:
            // except under `next dev`, which answers 403 to `/_next/` loads
            // from an opaque origin (browsers send them without Referer).
            sandbox={
              sandboxOrigin !== null || IS_DEV
                ? "allow-scripts allow-forms allow-same-origin"
                : "allow-scripts allow-forms"
            }
            allow={buildAllowAttribute(resourceMeta?.permissions)}
            referrerPolicy="no-referrer"
            src={canLoad ? sandboxUrl : undefined}
            className="block w-full border-0 bg-transparent"
            style={{ height }}
          />
        </>
      )}
    </div>
  );
}

/**
 * When `error` is a rate limit, retries once after the server's delay and
 * returns when; undefined for other errors and once the retry was used.
 */
function useRateLimitRetry(error: unknown, retry: () => void) {
  const [retriedFor, setRetriedFor] = useState<unknown>(null);
  const retryRef = useRef(retry);
  retryRef.current = retry;

  // Parsed once per error: its retry time is relative to when it arrived.
  const parsed = useMemo(
    () => (error ? getInAppAgentError(error) : undefined),
    [error],
  );
  const retryAt =
    parsed?.type === "rate_limit" && retriedFor === null
      ? parsed.retryAt
      : undefined;

  useEffect(() => {
    if (retryAt === undefined) {
      return;
    }
    const timeout = setTimeout(
      () => {
        setRetriedFor(error);
        retryRef.current();
      },
      Math.max(0, retryAt - Date.now()),
    );
    return () => {
      clearTimeout(timeout);
    };
  }, [error, retryAt]);

  return retryAt;
}

function RetryCountdown({ retryAt }: { retryAt: number }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const interval = setInterval(() => {
      setNow(Date.now());
    }, 1_000);
    return () => {
      clearInterval(interval);
    };
  }, []);
  const seconds = Math.max(0, Math.ceil((retryAt - now) / 1_000));
  return <>Rate limited, retrying in {seconds}s…</>;
}
