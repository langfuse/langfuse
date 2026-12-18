import { ArrowRight } from "@langfuse/icons";

type ArrowButtonProps = {
  text: string;
  onClick: () => void;
};

/** The choice's primary action with an arrow after its label; the design-system Button has no trailing icon, so its primary look is copied here. */
export function ArrowButton({ text, onClick }: ArrowButtonProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="bg-primary text-primary-foreground hover:bg-primary/90 focus-visible:ring-foreground/20 inline-flex h-7 items-center justify-center gap-1.5 rounded-sm px-2.5 py-1 text-sm whitespace-nowrap transition-colors focus-visible:ring-3 focus-visible:outline-hidden"
    >
      {text}
      <ArrowRight size="base" aria-hidden="true" />
    </button>
  );
}
