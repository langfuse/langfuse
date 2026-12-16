import { ArrowUpRight } from "@langfuse/icons";

import { cn } from "@/src/utils/tailwind";

export type GatewayDialogDescriptionProps = {
  text?: string;
  link?: {
    label: string;
    href: string;
  };
  bordered?: boolean;
};

/** Subtitle strip rendered directly beneath a `Dialog` header with an optional external link. */
export function GatewayDialogDescription({
  text,
  link,
  bordered = false,
}: GatewayDialogDescriptionProps) {
  return (
    <p
      className={cn(
        "bg-modal text-muted-foreground relative -mt-3 shrink-0 px-4 pb-3 text-sm",
        bordered && "border-b",
      )}
    >
      {text ? `${text}${link ? " " : ""}` : null}
      {link ? (
        <a
          href={link.href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground hover:text-foreground/80 focus-visible:ring-ring inline-flex items-center gap-0.5 rounded-sm whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
        >
          <span className="underline underline-offset-2">{link.label}</span>
          <ArrowUpRight size="sm" aria-hidden />
        </a>
      ) : null}
    </p>
  );
}
