import { clsx } from "clsx";
import { cva, type VariantProps } from "class-variance-authority";
import { env } from "@/src/env.mjs";

const wordmarkVariants = cva("w-auto max-w-none", {
  variants: {
    size: {
      sm: "h-6",
      md: "h-7",
      lg: "h-10",
    },
  },
  defaultVariants: {
    size: "lg",
  },
});

type LangfuseWordmarkProps = VariantProps<typeof wordmarkVariants> & {
  /** Pass `""` when a visible heading next to the wordmark already names it. */
  alt?: string;
};

/** Full "Langfuse by ClickHouse" wordmark that follows the light/dark theme. */
export const LangfuseWordmark = ({
  size,
  alt = "Langfuse by ClickHouse",
}: LangfuseWordmarkProps) => {
  const basePath = env.NEXT_PUBLIC_BASE_PATH ?? "";
  return (
    <>
      <img
        src={`${basePath}/langfuse-by-clickhouse.svg`}
        alt={alt}
        className={clsx(wordmarkVariants({ size }), "block dark:hidden")}
      />
      <img
        src={`${basePath}/langfuse-by-clickhouse-white.svg`}
        alt={alt}
        className={clsx(wordmarkVariants({ size }), "hidden dark:block")}
      />
    </>
  );
};
