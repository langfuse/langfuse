import { ArrowRight } from "@langfuse/icons";

type ArrowButtonProps =
  | { isLoading: true; text: string }
  | { isLoading: false; text: string; onClick: () => void };

/** The choice's primary action with an arrow after its label; the design-system Button has no trailing icon, so its primary look is copied here. While loading it is a grey pill of the same size. */
export function ArrowButton(props: ArrowButtonProps) {
  if (props.isLoading) {
    return (
      <span
        aria-hidden="true"
        className="bg-background inline-flex h-8 animate-pulse items-center gap-1.5 rounded-md px-3 py-1 text-sm whitespace-nowrap text-transparent select-none"
      >
        {props.text}
        <span className="size-3.5" />
      </span>
    );
  }
  return (
    <button
      type="button"
      onClick={props.onClick}
      className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-foreground/20 inline-flex h-8 items-center justify-center gap-1.5 rounded-md px-3 py-1 text-sm whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:outline-hidden"
    >
      {props.text}
      <ArrowRight size="base" aria-hidden="true" />
    </button>
  );
}
