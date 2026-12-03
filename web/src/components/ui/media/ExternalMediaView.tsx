import { useEffect, useEffectEvent } from "react";
import { useHasExternalMediaStorageAccess } from "@/src/ee/features/external-media-storage/hooks/useHasExternalMediaStorageAccess";
import type { MediaContentType } from "@/src/features/media/validation";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import { MediaFileView } from "./MediaFileView";
import { type MediaDescriptor } from "./mediaUtils";
import { useResolvedExternalMedia } from "./useResolvedExternalMedia";

const PREVIEW_AUTO_EXPAND_MAX_BYTES = 50 * 1024 * 1024;

export type ExternalMediaViewProps = {
  descriptor: S3MediaDescriptor;
};

export function ExternalMediaView({ descriptor }: ExternalMediaViewProps) {
  const projectId = useProjectIdFromURL();
  if (!projectId) return <ExternalMediaFallback uri={descriptor.uri} />;

  return (
    <ProjectExternalMediaView projectId={projectId} descriptor={descriptor} />
  );
}

function ProjectExternalMediaView({
  projectId,
  descriptor,
}: ExternalMediaViewProps & { projectId: string }) {
  const hasAccess = useHasExternalMediaStorageAccess(projectId);
  if (!hasAccess) return <ExternalMediaFallback uri={descriptor.uri} />;

  return <EnabledExternalMediaView descriptor={descriptor} />;
}

function EnabledExternalMediaView({ descriptor }: ExternalMediaViewProps) {
  const { status, url, contentLength, refreshIfNeeded } =
    useResolvedExternalMedia(descriptor, { enabled: true });
  const renewExpiringUrl = useEffectEvent(() => {
    refreshIfNeeded().catch(() => undefined);
  });

  // Unlike media chips, inline previews have no peek whose opening renews the
  // signed URL, so they renew it once a render finds it expiring.
  useEffect(() => {
    if (status === "loading") renewExpiringUrl();
  }, [status]);

  if (status === "idle" || status === "error") {
    return <ExternalMediaFallback uri={descriptor.uri} />;
  }

  if (status === "loading" || !url) {
    return <div className="bg-skeleton h-24 w-24 max-w-full rounded-md" />;
  }

  return (
    <MediaFileView
      src={url}
      contentType={descriptor.contentType as MediaContentType}
      defaultExpanded={
        contentLength !== undefined &&
        contentLength <= PREVIEW_AUTO_EXPAND_MAX_BYTES
      }
    />
  );
}

function ExternalMediaFallback({ uri }: ExternalMediaFallbackProps) {
  return (
    <span
      className="text-muted-foreground block max-w-full min-w-0 truncate text-xs"
      title={uri}
    >
      {uri}
    </span>
  );
}

type S3MediaDescriptor = Extract<MediaDescriptor, { kind: "s3" }>;

type ExternalMediaFallbackProps = {
  uri: string;
};
