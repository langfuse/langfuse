import { type SyntheticEvent, useRef, useState } from "react";
import { SquareArrowOutUpRight } from "@langfuse/icons";

import { MediaFileCard } from "@/src/components/MediaFileCard/MediaFileCard";
import { Button } from "@/src/components/ui/button";
import {
  COMPACT_IMAGE_MAX_HEIGHT_REM,
  ResizableImage,
} from "@/src/components/ui/ResizableImage";
import type { MediaContentType } from "@/src/features/media/validation";
import { cn } from "@/src/utils/tailwind";

export type MediaFileViewProps = {
  src: string;
  contentType: MediaContentType;
  defaultExpanded?: boolean;
};

export function MediaFileView({
  src,
  contentType,
  defaultExpanded = false,
}: MediaFileViewProps) {
  const mimeType = String(contentType);
  const fileType = mimeType.split("/")[0];
  const isImage = fileType === "image";
  const isAudio = fileType === "audio";
  const isVideo = fileType === "video";
  const isPreviewable = isImage || isAudio || isVideo;
  const [isExpanded, setIsExpanded] = useState(
    defaultExpanded && isPreviewable,
  );
  const [compactImageWidth, setCompactImageWidth] = useState<string>();
  const fileName = src.split("/").pop()?.split("?")[0] || "";

  const openInNewTab = () => {
    window.open(src, "_blank", "noopener,noreferrer");
  };
  const expandPreview = () => {
    if (!isImage || compactImageWidth) {
      setIsExpanded(true);
      return;
    }

    const image = new window.Image();
    image.onload = () => {
      const { naturalWidth, naturalHeight } = image;
      if (naturalWidth && naturalHeight) {
        setCompactImageWidth(
          `${COMPACT_IMAGE_MAX_HEIGHT_REM * (naturalWidth / naturalHeight)}rem`,
        );
      }
      setIsExpanded(true);
    };
    image.onerror = () => setIsExpanded(true);
    image.src = src;
  };
  const handleFileCardClick = () => {
    if (isPreviewable) {
      expandPreview();
      return;
    }
    openInNewTab();
  };

  return (
    <div
      className={cn(
        "flex flex-col gap-2",
        isPreviewable && isExpanded ? "basis-full" : "shrink-0",
      )}
    >
      {isPreviewable && isExpanded ? (
        <div className="flex max-w-3xl items-start gap-2">
          <div className={cn(isImage ? "contents" : "min-w-0 flex-1")}>
            <MediaFilePreview
              src={src}
              fileName={fileName}
              fileType={fileType as MediaFilePreviewProps["fileType"]}
              compactImageWidth={compactImageWidth}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={openInNewTab}
            aria-label={`Open ${fileName} in new tab`}
            title={`Open ${fileName} in new tab`}
            className="shrink-0"
          >
            <SquareArrowOutUpRight size="base" color="default" />
          </Button>
        </div>
      ) : (
        <MediaFileCard
          contentType={contentType}
          fileName={fileName}
          onClick={handleFileCardClick}
        />
      )}
    </div>
  );
}

function MediaFilePreview({
  src,
  fileName,
  fileType,
  compactImageWidth,
}: MediaFilePreviewProps) {
  if (fileType === "image") {
    return (
      <ImagePreview
        src={src}
        fileName={fileName}
        compactImageWidth={compactImageWidth}
      />
    );
  }

  if (fileType === "audio") {
    return (
      <div className="max-w-xl min-w-72">
        <AudioPlayer src={src} />
      </div>
    );
  }

  return <VideoPlayer src={src} />;
}

/**
 * Follows the latest URL until the image has loaded, then keeps it on the URL
 * it loaded from while only the signature changes. A renewed signed URL would
 * download the whole image again, although a loaded `<img>` makes no further
 * requests. An image that has not loaded yet (it loads lazily) needs the
 * latest URL, because the one it started with may have expired.
 */
function ImagePreview({
  src,
  fileName,
  compactImageWidth,
}: Omit<MediaFilePreviewProps, "fileType">) {
  const [loadedSrc, setLoadedSrc] = useState<string>();
  const shownSrc =
    loadedSrc && withoutQuery(loadedSrc) === withoutQuery(src)
      ? loadedSrc
      : src;
  return (
    <ResizableImage
      src={shownSrc}
      onLoad={() => setLoadedSrc(shownSrc)}
      alt={fileName}
      isDefaultVisible={true}
      shouldValidateImageSource={false}
      fitContent
      compactWidth={compactImageWidth}
    />
  );
}

function AudioPlayer({ src }: { src: string }) {
  const playback = usePlaybackAcrossSrcChanges();
  return (
    <audio
      controls
      className="w-full"
      preload="metadata"
      src={src}
      {...playback}
    >
      Your browser does not support the audio element.
    </audio>
  );
}

function VideoPlayer({ src }: { src: string }) {
  const playback = usePlaybackAcrossSrcChanges();
  return (
    <video
      controls
      className="w-full"
      preload="metadata"
      playsInline
      src={src}
      {...playback}
    >
      Your browser does not support the video element.
    </video>
  );
}

/**
 * Keeps the position, play state and speed when `src` changes, e.g. when a
 * signed URL is renewed. The URL must sit on the media element: a changed
 * `<source>` child is ignored until `load()`. Changing it resets the element,
 * and the reset reports position 0 with no media loaded, so those updates are
 * skipped. The reset restores `defaultPlaybackRate`, so the speed is kept there.
 */
function usePlaybackAcrossSrcChanges() {
  const playback = useRef({ time: 0, playing: false });
  return {
    onRateChange: (event: SyntheticEvent<HTMLMediaElement>) => {
      const element = event.currentTarget;
      if (element.defaultPlaybackRate !== element.playbackRate) {
        element.defaultPlaybackRate = element.playbackRate;
      }
    },
    onTimeUpdate: (event: SyntheticEvent<HTMLMediaElement>) => {
      const element = event.currentTarget;
      if (element.readyState === HTMLMediaElement.HAVE_NOTHING) return;
      playback.current.time = element.currentTime;
    },
    onPlay: () => {
      playback.current.playing = true;
    },
    onPause: () => {
      playback.current.playing = false;
    },
    onLoadedMetadata: (event: SyntheticEvent<HTMLMediaElement>) => {
      const element = event.currentTarget;
      const { time, playing } = playback.current;
      if (time > 0) element.currentTime = time;
      if (playing) element.play().catch(() => undefined);
    },
  };
}

function withoutQuery(url: string) {
  return url.split("?")[0];
}

type MediaFilePreviewProps = {
  src: string;
  fileName: string;
  fileType: "image" | "audio" | "video";
  compactImageWidth?: string;
};
