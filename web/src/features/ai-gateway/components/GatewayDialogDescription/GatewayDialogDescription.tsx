import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";
import { cn } from "@/src/utils/tailwind";

export type GatewayDialogDescriptionProps = {
  text?: string;
  link?: {
    label: string;
    href: string;
  };
  bordered?: boolean;
};

/** Subtitle strip rendered directly beneath a `Dialog` header with an optional inline link. */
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
      {link ? <InlineButton text={link.label} href={link.href} /> : null}
    </p>
  );
}
