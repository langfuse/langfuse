import { type ReactNode } from "react";

/** A keyboard-operable action inside the existing card surface. */
export function AgentCardAction({
  children,
  label,
  onClick,
}: {
  children: ReactNode;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className="hover:bg-accent/50 focus-visible:ring-ring flex w-full items-center gap-3 p-4 text-left text-sm focus-visible:ring-2 focus-visible:outline-hidden focus-visible:ring-inset"
    >
      {children}
    </button>
  );
}
