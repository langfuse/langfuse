import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/router";
import { APP_PROTOCOL, type AppMount } from "../contracts";
import {
  appRequestSchema,
  emptyParamsSchema,
  isAppMessage,
  locationParamsSchema,
  projectCallResponseSchema,
  readAppSearch,
  writeAppSearch,
} from "../runtime";

/** A pinned mount owns one iframe and one channel, independently of query state. */
export function AppFrame({ mount }: { mount: AppMount }) {
  const key = [
    mount.projectId,
    mount.placement.id,
    mount.placement.version,
    mount.placement.revision,
    mount.context.viewer.id,
    mount.context.resource?.type,
    mount.context.resource?.id,
    mount.context.resource?.traceId,
  ].join(":");
  return <AppFrameSession key={key} initialMount={mount} />;
}

function AppFrameSession({ initialMount }: { initialMount: AppMount }) {
  const [mount] = useState(initialMount);
  const [status, setStatus] = useState("Loading app…");
  const frame = useRef<HTMLIFrameElement>(null);
  const router = useRouter();
  const [navigation] = useState(router);
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const channelId = crypto.randomUUID();
    const hostOrigin = window.location.origin;
    const mountedPath = window.location.pathname;
    const targetOrigin = mount.source.mode === "hosted" ? "*" : hostOrigin;
    const pending = new Map<string, AbortController>();
    let active = true;
    let ready = false;
    let count = 0;
    let countWindow = Date.now();
    let navigationPending = false;
    let navigationGeneration = 0;
    let lastNavigation = 0;
    const post = (message: Record<string, unknown>) => {
      if (active && element.contentWindow)
        element.contentWindow.postMessage(
          { protocol: APP_PROTOCOL, channelId, ...message },
          targetOrigin,
        );
    };
    const response = (
      requestId: string,
      result: unknown,
      serverRequestId?: string,
    ) =>
      post({
        type: "response",
        requestId,
        ok: true,
        result,
        ...(serverRequestId ? { serverRequestId } : {}),
      });
    const error = (requestId: string, code: string, message: string) =>
      post({
        type: "response",
        requestId,
        ok: false,
        error: { code, message },
      });
    const stop = () => {
      active = false;
      for (const controller of pending.values()) controller.abort();
      pending.clear();
    };
    const locationChanged = () => {
      if (window.location.pathname !== mountedPath) {
        stop();
        return;
      }
      if (ready && mount.placement.surface === "app")
        post({
          type: "location",
          location: { search: readAppSearch(window.location.search) },
        });
    };
    const historyChanged = () => {
      navigationGeneration++;
      locationChanged();
    };
    const routeStarting = (url: string) => {
      if (new URL(url, hostOrigin).pathname !== mountedPath) {
        navigationGeneration++;
        stop();
      }
    };
    const receive = async (event: MessageEvent) => {
      if (
        !active ||
        event.source !== element.contentWindow ||
        !isAppMessage(event.data)
      )
        return;
      if (Date.now() - countWindow > 1000) {
        countWindow = Date.now();
        count = 0;
      }
      if (++count > 50) return;
      if (event.data.type === "navigated") {
        setStatus(
          "The app navigated. Reload this page to open a new app session.",
        );
        stop();
        return;
      }
      if (event.data.type === "ready") {
        if (ready) return;
        ready = true;
        setStatus("");
        const context =
          mount.placement.surface === "app"
            ? {
                ...mount.context,
                location: { search: readAppSearch(window.location.search) },
              }
            : mount.context;
        post({
          type: "context",
          context,
          layout: {
            scrollbars:
              mount.placement.surface === "app" ||
              mount.placement.config.scrollbars,
          },
        });
        return;
      }
      if (!ready || event.data.channelId !== channelId) return;
      if (
        event.data.type === "cancel" &&
        typeof event.data.requestId === "string"
      ) {
        pending.get(event.data.requestId)?.abort();
        return;
      }
      const request = appRequestSchema.safeParse(event.data);
      if (!request.success) return;
      const { requestId, method, params } = request.data;
      if (pending.has(requestId)) {
        error(requestId, "DUPLICATE_REQUEST", "Request is already running");
        return;
      }
      if (method === "location.setSearch") {
        const parsed = locationParamsSchema.safeParse(params);
        if (mount.placement.surface !== "app" || !parsed.success) {
          error(
            requestId,
            "INVALID_REQUEST",
            "Navigation requires a standalone app and query state",
          );
          return;
        }
        if (navigationPending || Date.now() - lastNavigation < 200) {
          error(
            requestId,
            "RATE_LIMITED",
            "Wait before updating app navigation",
          );
          return;
        }
        lastNavigation = Date.now();
        const generation = navigationGeneration;
        navigationPending = true;
        try {
          const search = writeAppSearch(
            window.location.search,
            parsed.data.search,
          );
          if (search !== window.location.search)
            await navigation[parsed.data.history](
              `${mountedPath}${search}${window.location.hash}`,
              undefined,
              { shallow: true, scroll: false },
            );
          if (active && generation === navigationGeneration) {
            const canonical = readAppSearch(window.location.search);
            response(requestId, { search: canonical });
            post({ type: "location", location: { search: canonical } });
          }
        } catch {
          if (active)
            error(
              requestId,
              "INVALID_REQUEST",
              "Unable to update app navigation",
            );
        } finally {
          navigationPending = false;
        }
        return;
      }
      if (
        mount.source.mode !== "hosted" ||
        method !== "project.get" ||
        !emptyParamsSchema.safeParse(params).success
      ) {
        error(
          requestId,
          "METHOD_NOT_ALLOWED",
          "This method is not available to this app",
        );
        return;
      }
      if (pending.size >= 2) {
        error(requestId, "BUSY", "Too many requests are running");
        return;
      }
      const controller = new AbortController();
      pending.set(requestId, controller);
      const timeout = window.setTimeout(() => controller.abort(), 10_000);
      try {
        const result = await fetch(`${navigation.basePath}/api/apps/call`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId: mount.projectId,
            placementId: mount.placement.id,
            version: mount.placement.version,
            placementRevision: mount.placement.revision,
            resource: mount.context.resource,
            method,
            params: {},
          }),
          signal: controller.signal,
        });
        const text = await result.text();
        if (!active || controller.signal.aborted) return;
        if (text.length > 262_144) {
          error(requestId, "RESULT_TOO_LARGE", "App result is too large");
          return;
        }
        if (!result.ok) {
          error(
            requestId,
            result.status === 409 ? "STALE_PLACEMENT" : "REQUEST_FAILED",
            "App request was rejected. Reload to refresh access and configuration.",
          );
          return;
        }
        const parsed = projectCallResponseSchema.safeParse(JSON.parse(text));
        if (!parsed.success) {
          error(requestId, "INVALID_RESULT", "App result could not be read");
          return;
        }
        response(requestId, parsed.data.result, parsed.data.requestId);
      } catch {
        if (active && !controller.signal.aborted)
          error(requestId, "REQUEST_FAILED", "App request failed");
      } finally {
        window.clearTimeout(timeout);
        pending.delete(requestId);
        if (active && controller.signal.aborted)
          error(
            requestId,
            "CANCELLED",
            "App request was cancelled or timed out",
          );
      }
    };
    const onMessage = (event: MessageEvent) => {
      const expectedOrigin =
        mount.source.mode === "hosted" ? "null" : hostOrigin;
      if (event.origin !== expectedOrigin) {
        return;
      }
      receive(event).catch(() => {
        if (active)
          setStatus("App communication failed. Reload this page to try again.");
      });
    };
    window.addEventListener("message", onMessage);
    window.addEventListener("popstate", historyChanged);
    navigation.events.on("routeChangeComplete", locationChanged);
    navigation.events.on("routeChangeStart", routeStarting);
    if (mount.source.mode === "hosted") {
      if (element.srcdoc !== mount.source.html)
        element.srcdoc = mount.source.html;
    } else {
      const query = new URLSearchParams({
        projectId: mount.projectId,
        version: String(mount.placement.version),
        revision: String(mount.placement.revision),
      });
      const source = `${navigation.basePath}/api/apps/frame/${encodeURIComponent(mount.placement.id)}?${query}`;
      if (element.getAttribute("src") !== source) element.src = source;
    }
    const loadTimeout = window.setTimeout(() => {
      if (!ready && active)
        setStatus(
          "The app did not become ready. Check its message contract and reload this page.",
        );
    }, 15_000);
    return () => {
      stop();
      window.clearTimeout(loadTimeout);
      window.removeEventListener("message", onMessage);
      window.removeEventListener("popstate", historyChanged);
      navigation.events.off("routeChangeComplete", locationChanged);
      navigation.events.off("routeChangeStart", routeStarting);
    };
  }, [mount, navigation]);
  const height =
    mount.placement.surface === "app"
      ? "70vh"
      : `${mount.placement.config.heightPx}px`;
  return (
    <div
      data-sentry-block
      className="ph-no-capture w-full"
      style={{ minHeight: 120, height }}
    >
      {status ? (
        <p role="status" className="text-muted-foreground pb-2 text-sm">
          {status}
        </p>
      ) : null}
      <iframe
        ref={frame}
        title="App"
        className="h-full w-full border-0"
        sandbox={
          mount.source.mode === "hosted"
            ? "allow-scripts"
            : "allow-scripts allow-same-origin allow-forms"
        }
        referrerPolicy="no-referrer"
        allow="camera 'none'; microphone 'none'; geolocation 'none'; clipboard-read 'none'; clipboard-write 'none'; display-capture 'none'; payment 'none'; usb 'none'; serial 'none'; publickey-credentials-get 'none'"
      />
    </div>
  );
}
