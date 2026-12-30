import type { IconComponent } from "@langfuse/icons";

import { cn } from "@/src/utils/tailwind";

const ICON_SCALE_CLASSES = {
  dropdown: {
    default: undefined,
    wide: undefined,
    wordmark: undefined,
  },
  tile: {
    default: undefined,
    wide: undefined,
    wordmark: undefined,
  },
  preview: {
    default: undefined,
    wide: "size-10",
    wordmark: "size-16",
  },
} as const;

const IMAGE_SCALE_CLASSES = {
  dropdown: {
    default: "size-4",
    wide: "size-4",
  },
  tile: {
    default: "size-5",
    wide: "h-5 w-7",
  },
  preview: {
    default: "size-7",
    wide: "h-7 w-10",
  },
} as const;

const ICON_SIZE = {
  dropdown: "base",
  tile: "lg",
  preview: "xl",
} as const;

export type GatewayLogo =
  | {
      kind: "icon";
      icon: IconComponent;
      colorClassName?: string;
      /** Adjusts box for wide horizontal marks (`wide`) or tall wordmarks like AWS (`wordmark`). */
      scale?: "default" | "wide" | "wordmark";
    }
  | {
      kind: "image";
      src: string;
      /** Optional dark-theme asset for marks whose brand guidelines require a distinct light-on-dark variant. */
      darkSrc?: string;
      scale?: "default" | "wide";
    };

export type GatewayLogoMarkProps = {
  logo: GatewayLogo;
  size: "dropdown" | "tile" | "preview";
};

/** Renders a brand icon or light/dark SVG image mark at tile or template-preview scale. */
export function GatewayLogoMark({ logo, size }: GatewayLogoMarkProps) {
  if (logo.kind === "image") {
    const sizeClass = IMAGE_SCALE_CLASSES[size][logo.scale ?? "default"];
    return (
      <>
        <img
          src={logo.src}
          alt=""
          aria-hidden
          className={cn(
            "shrink-0 object-contain",
            sizeClass,
            logo.darkSrc && "dark:hidden",
          )}
        />
        {logo.darkSrc ? (
          <img
            src={logo.darkSrc}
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

  const Icon = logo.icon;
  return (
    <span className={logo.colorClassName}>
      <Icon
        size={ICON_SIZE[size]}
        __rawClassName={ICON_SCALE_CLASSES[size][logo.scale ?? "default"]}
        aria-hidden
      />
    </span>
  );
}
