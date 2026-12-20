import {
  File,
  Image as ImageIcon,
  Video,
  Volume2,
  type IconComponent,
} from "@langfuse/icons";
import { getMappedMediaLabel } from "@/src/fns/getMappedMediaLabel";

export type MediaFileCardProps = {
  contentType: string;
  fileName: string;
  onClick: () => void;
};

const MEDIA_TYPE_ICON: Record<string, IconComponent> = {
  image: ImageIcon,
  audio: Volume2,
  video: Video,
};

export function MediaFileCard({
  contentType,
  fileName,
  onClick,
}: MediaFileCardProps) {
  const mediaType = contentType.split("/")[0] ?? "";
  const MediaIcon = Object.hasOwn(MEDIA_TYPE_ICON, mediaType)
    ? MEDIA_TYPE_ICON[mediaType]
    : undefined;
  const Icon = MediaIcon ?? File;
  const isPreviewable = MediaIcon !== undefined;
  const mappedFileLabel = getMappedMediaLabel(contentType);
  const mimeSubtypeLabel = contentType.split("/")[1]?.toUpperCase() || "FILE";
  const fileLabel = mappedFileLabel ?? mimeSubtypeLabel;

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={
        isPreviewable
          ? `Show ${fileName} inline`
          : `Open ${fileName} in new tab`
      }
      aria-expanded={isPreviewable ? false : undefined}
      title={fileName}
      className="from-accent-light-green/30 to-muted hover:from-accent-light-green/40 hover:to-muted/90 dark:from-accent-dark-green/20 dark:to-muted dark:hover:from-accent-dark-green/30 group relative flex h-24 w-24 shrink-0 flex-col items-center justify-center gap-2 rounded-md border bg-linear-to-br px-2 transition-colors"
    >
      <Icon size="lg" />
      <div className="flex w-full min-w-0 flex-col items-center gap-1">
        <span
          className={
            mappedFileLabel
              ? "shrink-0 text-sm font-bold whitespace-nowrap"
              : "w-full truncate text-sm font-bold"
          }
          title={contentType}
        >
          {fileLabel}
        </span>
        <span
          className="text-muted-foreground w-full truncate text-xs"
          title={fileName}
        >
          {fileName}
        </span>
      </div>
    </button>
  );
}
