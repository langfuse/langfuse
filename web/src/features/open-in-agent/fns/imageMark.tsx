import { forwardRef, useId } from "react";
import type { IconComponent, IconProps } from "@langfuse/icons";

const PIXELS = { sm: 12, base: 14, lg: 20, xl: 28 } as const;

/** imageMark turns a bundled brand image into an icon, for places that take icons only (menus, icon buttons). */
export function imageMark(
  src: string,
  displayName: string,
  /** Black marks turn white in dark mode. */
  isDarkInk = false,
): IconComponent {
  const Mark = forwardRef<SVGSVGElement, IconProps>(function Mark(props, ref) {
    const {
      size = "base",
      "aria-hidden": ariaHidden,
      "aria-label": ariaLabel,
    } = props;
    const clipId = useId();
    const pixels = PIXELS[size];
    return (
      <svg
        ref={ref}
        aria-hidden={ariaHidden}
        aria-label={ariaLabel}
        // Menus and buttons space their icons through this class; the mark keeps that spacing.
        className={[props.__rawClassName, isDarkInk ? "dark:invert" : undefined]
          .filter(Boolean)
          .join(" ")}
        width={pixels}
        height={pixels}
        viewBox="0 0 16 16"
      >
        <clipPath id={clipId}>
          <rect width="16" height="16" rx="3.5" />
        </clipPath>
        <image
          href={src}
          width="16"
          height="16"
          clipPath={`url(#${clipId})`}
          preserveAspectRatio="xMidYMid slice"
        />
      </svg>
    );
  });
  Mark.displayName = displayName;
  return Mark;
}
