/* oxlint-disable no-promise-executor-return -- baseline before rule enablement */
import { act, renderHook } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  type UseQueryOptions,
} from "@tanstack/react-query";
import { createElement, type PropsWithChildren } from "react";

import {
  useInlineExternalMedia,
  useResolvedExternalMedia,
} from "./useResolvedExternalMedia";
import { type RouterOutputs } from "@/src/utils/api";

type ResolvedMedia = RouterOutputs["media"]["resolveExternalMedia"];

const { resolveMedia } = vi.hoisted(() => ({
  resolveMedia: vi.fn<() => Promise<ResolvedMedia>>(),
}));

vi.mock("@/src/hooks/useProjectIdFromURL", () => ({
  default: () => "project-1",
}));

vi.mock("@/src/utils/api", () => ({
  api: {
    media: {
      resolveExternalMedia: {
        useQuery: (
          input: { projectId: string; uri: string },
          options: Omit<UseQueryOptions<ResolvedMedia>, "queryKey" | "queryFn">,
        ) =>
          useQuery({
            ...options,
            queryKey: [
              "media.resolveExternalMedia",
              input.projectId,
              input.uri,
            ],
            queryFn: resolveMedia,
          }),
      },
    },
  },
}));

const descriptor = {
  kind: "s3",
  contentType: "image/jpeg",
  uri: "s3://project-bucket/media/photo.jpeg",
} as const;

const queryKey = ["media.resolveExternalMedia", "project-1", descriptor.uri];
// Received at 14:04:00 (the fake clock below), valid for 5 minutes.
const cachedMedia: ResolvedMedia = {
  url: "https://signed.example.com/photo.jpeg?signature=old",
  contentLength: 1024,
  urlTtlSeconds: 300,
};
const renewedMedia: ResolvedMedia = {
  ...cachedMedia,
  url: "https://signed.example.com/photo.jpeg?signature=new",
};

describe("useResolvedExternalMedia", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-09T14:04:00.000Z"));
    resolveMedia.mockReset().mockResolvedValue(renewedMedia);
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    queryClient.setQueryData(queryKey, cachedMedia);
  });

  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
  });

  const wrapper = ({ children }: PropsWithChildren) =>
    createElement(QueryClientProvider, { client: queryClient }, children);

  it("resolves as soon as it is enabled, for views without a peek", () => {
    const { result } = renderHook(
      () => useResolvedExternalMedia(descriptor, { enabled: true }),
      { wrapper },
    );

    expect(result.current.status).toBe("ready");
    expect(result.current.url).toBe(cachedMedia.url);
  });

  it("refreshes a cached signed URL when it expires before the next open", async () => {
    const { result, rerender } = renderHook(
      () => useResolvedExternalMedia(descriptor, { enabled: true }),
      { wrapper },
    );
    await act(result.current.refreshIfNeeded);
    expect(resolveMedia).not.toHaveBeenCalled();

    vi.setSystemTime(new Date("2026-10-09T14:09:00.000Z"));
    rerender();
    expect(result.current.url).toBeUndefined();
    await act(result.current.refreshIfNeeded);

    expect(resolveMedia).toHaveBeenCalledOnce();
  });

  it("renews the signed URL while mounted, before a re-render would find it expired", async () => {
    const { result, rerender } = renderHook(
      () => useResolvedExternalMedia(descriptor, { enabled: true }),
      { wrapper },
    );

    await act(() => vi.advanceTimersByTimeAsync(4 * 60 * 1000 + 40_000));
    rerender();

    expect(resolveMedia).toHaveBeenCalledOnce();
    expect(result.current.status).toBe("ready");
    expect(result.current.url).toBe(renewedMedia.url);
  });

  it("keeps an inline preview on its shown URL while a renewal is in flight", async () => {
    let finishRenewal: (media: ResolvedMedia) => void = () => {};
    resolveMedia.mockReturnValue(
      new Promise((resolve) => (finishRenewal = resolve)),
    );
    const shownPreview = renderHook(() => useInlineExternalMedia(descriptor), {
      wrapper,
    });

    await act(() => vi.advanceTimersByTimeAsync(4 * 60 * 1000));
    expect(resolveMedia).toHaveBeenCalledOnce();
    vi.setSystemTime(new Date("2026-10-09T14:09:30.000Z"));
    shownPreview.rerender();
    const newPreview = renderHook(() => useInlineExternalMedia(descriptor), {
      wrapper,
    });

    expect(shownPreview.result.current).toMatchObject({
      status: "ready",
      url: cachedMedia.url,
    });
    expect(newPreview.result.current.status).toBe("loading");

    await act(() => {
      finishRenewal(renewedMedia);
      return vi.advanceTimersByTimeAsync(0);
    });
    expect(shownPreview.result.current.url).toBe(renewedMedia.url);
    expect(newPreview.result.current.url).toBe(renewedMedia.url);
  });

  it("keeps the cached URL when a renewal fails, and retries it once while it still works", async () => {
    resolveMedia.mockRejectedValue(new Error("Network error"));
    const media = renderHook(
      () => useResolvedExternalMedia(descriptor, { enabled: true }),
      { wrapper },
    );
    const inlinePreview = renderHook(() => useInlineExternalMedia(descriptor), {
      wrapper,
    });

    await act(() => vi.advanceTimersByTimeAsync(4 * 60 * 1000));
    expect(resolveMedia).toHaveBeenCalledOnce();
    media.rerender();
    expect(media.result.current).toMatchObject({
      status: "ready",
      url: cachedMedia.url,
    });

    await act(() => vi.advanceTimersByTimeAsync(60_000));
    expect(resolveMedia).toHaveBeenCalledTimes(2);
    media.rerender();
    inlinePreview.rerender();
    expect(media.result.current.status).toBe("error");
    expect(inlinePreview.result.current).toMatchObject({
      status: "ready",
      url: cachedMedia.url,
    });
  });
});
