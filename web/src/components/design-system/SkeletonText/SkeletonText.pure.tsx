import type { CSSProperties } from "react";

type SkeletonTextProps =
  | {
      /** Approximate width in characters of the surrounding font. */
      length: number;
      text?: never;
    }
  | {
      /** The words the bars stand for, drawn transparent: the bars wrap and size exactly as the words will. */
      text: string;
      length?: never;
    };

/** One cap-high bar per line, the same bar the length variant draws, behind transparent words. */
const TEXT_BARS: CSSProperties = {
  backgroundImage: "linear-gradient(var(--color-muted), var(--color-muted))",
  backgroundSize: "100% 1cap",
  backgroundPosition: "0 55%",
  backgroundRepeat: "no-repeat",
};

export function SkeletonText(props: SkeletonTextProps) {
  if (props.text !== undefined) {
    return (
      <span
        aria-hidden="true"
        className="animate-pulse box-decoration-clone text-transparent select-none"
        style={TEXT_BARS}
      >
        {props.text}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="bg-skeleton inline-block h-[1cap] max-w-full rounded-sm"
      style={{ width: `${props.length}ch` }}
    />
  );
}
