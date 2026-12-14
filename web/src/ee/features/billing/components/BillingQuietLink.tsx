import { InlineButton } from "@/src/components/design-system/InlineButton/InlineButton";

/** Small grey text for a secondary action on the plan card: a link with `href`, a button with `onClick`. */
export function BillingQuietLink(
  props: { label: string } & (
    | { href: string }
    | { onClick: () => void; disabled?: boolean }
  ),
) {
  if ("href" in props) {
    return (
      <span className="inline-flex text-xs">
        <InlineButton text={props.label} href={props.href} />
      </span>
    );
  }
  return (
    <span className="inline-flex text-xs">
      <InlineButton
        text={props.label}
        disabled={props.disabled}
        onClick={props.onClick}
      />
    </span>
  );
}
