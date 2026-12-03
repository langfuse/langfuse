import { render, screen, waitFor } from "@testing-library/react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
  type UseQueryOptions,
} from "@tanstack/react-query";
import { type PropsWithChildren } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ExternalMediaView } from "./ExternalMediaView";
import { type RouterOutputs } from "@/src/utils/api";

type ResolvedMedia = RouterOutputs["media"]["resolveExternalMedia"];

const { resolveMedia } = vi.hoisted(() => ({
  resolveMedia: vi.fn<() => Promise<ResolvedMedia>>(),
}));

vi.mock("@/src/hooks/useProjectIdFromURL", () => ({
  default: () => "project-1",
}));

vi.mock(
  "@/src/ee/features/external-media-storage/hooks/useHasExternalMediaStorageAccess",
  () => ({ useHasExternalMediaStorageAccess: () => true }),
);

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
  contentType: "application/pdf",
  uri: "s3://project-bucket/media/report.pdf",
} as const;

const queryKey = ["media.resolveExternalMedia", "project-1", descriptor.uri];
// Received at 09:00:00 (the fake clock below), valid for 5 minutes.
const cachedMedia: ResolvedMedia = {
  url: "https://signed.example.com/media/report.pdf?signature=old",
  contentLength: 1024,
  urlTtlSeconds: 300,
};

describe("ExternalMediaView", () => {
  let queryClient: QueryClient;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-10-22T09:00:00.000Z"));
    resolveMedia.mockReset();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
    queryClient.setQueryData(queryKey, cachedMedia);
  });

  afterEach(() => {
    queryClient.clear();
    vi.useRealTimers();
  });

  const wrapper = ({ children }: PropsWithChildren) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );

  it("renews an expiring signed URL on re-render instead of showing the raw URI", async () => {
    resolveMedia.mockResolvedValue({
      ...cachedMedia,
      url: "https://signed.example.com/media/report.pdf?signature=new",
    });
    const { rerender } = render(<ExternalMediaView descriptor={descriptor} />, {
      wrapper,
    });
    expect(screen.getByText("report.pdf")).toBeInTheDocument();

    vi.setSystemTime(new Date("2026-10-22T09:04:40.000Z"));
    rerender(<ExternalMediaView descriptor={descriptor} />);

    expect(screen.queryByText(descriptor.uri)).not.toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByText("report.pdf")).toBeInTheDocument(),
    );
    expect(resolveMedia).toHaveBeenCalledTimes(1);
  });
});
