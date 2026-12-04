import { Button } from "@/src/components/design-system/Button/Button";

/** Small grey text for a secondary action on the plan card: a link with `href`, a button with `onClick`. */
export function BillingQuietLink(
  props: { label: string } & (
    | { href: string }
    | { onClick: () => void; disabled?: boolean }
  ),
) {
  if ("href" in props) {
    return (
      <Button variant="text" size="sm" text={props.label} href={props.href} />
    );
  }
  return (
    <Button
      variant="text"
      size="sm"
      text={props.label}
      disabled={props.disabled}
      onClick={props.onClick}
    />
  );
}
