import { cn } from "@/src/utils/tailwind";

const RULE =
  "border-border h-px w-10 border-t border-dashed md:h-auto md:w-px md:grow md:border-t-0 md:border-l";

type OrDividerProps = {
  /** In the skeleton: the circle grey and its word hidden, the same size. */
  isPlaceholder: boolean;
};

/** The dashed "or" between the two path cards: a row on phones, a column beside the cards from md up. */
export function OrDivider({ isPlaceholder }: OrDividerProps) {
  return (
    <div
      aria-hidden="true"
      className="text-muted-foreground flex items-center justify-center gap-2 md:flex-col md:py-6"
    >
      <span className={RULE} />
      <span
        className={cn(
          "bg-background grid size-8 shrink-0 place-items-center rounded-full border text-xs font-bold",
          isPlaceholder && "bg-skeleton border-transparent text-transparent",
        )}
      >
        OR
      </span>
      <span className={RULE} />
    </div>
  );
}
