import type { ComponentProps } from "react";
import type { IconComponent } from "@langfuse/icons";

import { TemplatePreview } from "@/src/components/TemplatePreview/TemplatePreview";
import { cn } from "@/src/utils/tailwind";

import styles from "./GatewayTemplateCard.module.css";

export type GatewayTemplateCardPreview =
  | {
      kind: "icon";
      icon: IconComponent;
      colorClassName?: string;
      /** Adjusts preview box for wide horizontal marks (`wide`) or tall wordmarks like AWS (`wordmark`). */
      scale?: "default" | "wide" | "wordmark";
    }
  | {
      kind: "image";
      src: string;
      /** Optional dark-theme asset for marks whose brand guidelines require a distinct light-on-dark variant. */
      darkSrc?: string;
      scale?: "default" | "wide";
    }
  | {
      kind: "chip";
      label: string;
      value: string;
    };

export type GatewayTemplateCardProps = {
  name: string;
  description: string;
  previewHue: ComponentProps<typeof TemplatePreview>["hue"];
  hoverLabel?: string;
  preview: GatewayTemplateCardPreview;
  /** Omit to render a non-interactive card surface (for example, in a hidden height sizer). */
  onSelect?: () => void;
};

/** Selectable template card with a preview well, title, and one-line description. */
export function GatewayTemplateCard({
  name,
  description,
  previewHue,
  hoverLabel = "Configure",
  preview,
  onSelect,
}: GatewayTemplateCardProps) {
  const surface = (
    <CardSurface
      name={name}
      description={description}
      previewHue={previewHue}
      hoverLabel={hoverLabel}
      preview={preview}
    />
  );

  if (!onSelect) return surface;

  return (
    <button
      type="button"
      onClick={onSelect}
      className="focus-visible:ring-ring h-full w-full cursor-pointer rounded-lg bg-transparent p-0 text-left focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
    >
      {surface}
    </button>
  );
}

type CardSurfaceProps = Omit<GatewayTemplateCardProps, "onSelect"> & {
  hoverLabel: string;
};

function CardSurface({
  name,
  description,
  previewHue,
  hoverLabel,
  preview,
}: CardSurfaceProps) {
  return (
    <div
      className={cn(
        styles.card,
        "group/card bg-popover relative flex h-full flex-col overflow-hidden rounded-lg border text-left transition-shadow",
      )}
    >
      <div className="px-3 pt-3">
        <TemplatePreview hue={previewHue} hoverLabel={hoverLabel}>
          <CardPreviewContent preview={preview} />
        </TemplatePreview>
      </div>
      <div className="flex flex-1 flex-col gap-1 px-3 pt-3 pb-3.5">
        <span className="text-foreground text-sm font-bold" title={name}>
          {name}
        </span>
        <p
          className="text-muted-foreground text-xs leading-relaxed"
          title={description}
        >
          {description}
        </p>
      </div>
    </div>
  );
}

const PREVIEW_ICON_SCALE_CLASS = {
  default: undefined,
  wide: "size-10",
  wordmark: "size-16",
} as const;

const PREVIEW_IMAGE_SCALE_CLASS = {
  default: "size-7",
  wide: "h-7 w-10",
} as const;

function CardPreviewContent({
  preview,
}: {
  preview: GatewayTemplateCardPreview;
}) {
  if (preview.kind === "chip") {
    return <TemplatePreview.Chip label={preview.label} value={preview.value} />;
  }

  if (preview.kind === "image") {
    const sizeClass = PREVIEW_IMAGE_SCALE_CLASS[preview.scale ?? "default"];
    return (
      <>
        <img
          src={preview.src}
          alt=""
          aria-hidden
          className={cn(
            "shrink-0 object-contain",
            sizeClass,
            preview.darkSrc && "dark:hidden",
          )}
        />
        {preview.darkSrc ? (
          <img
            src={preview.darkSrc}
            alt=""
            aria-hidden
            className={cn(
              "hidden shrink-0 object-contain dark:block",
              sizeClass,
            )}
          />
        ) : null}
      </>
    );
  }

  const Icon = preview.icon;
  return (
    <span className={preview.colorClassName}>
      <Icon
        size="xl"
        __rawClassName={PREVIEW_ICON_SCALE_CLASS[preview.scale ?? "default"]}
        aria-hidden
      />
    </span>
  );
}
