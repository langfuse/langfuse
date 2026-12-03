import type { ReactNode } from "react";

export type GatewayTableContainerProps = {
  children: ReactNode;
};

/**
 * Lets a gateway `TableCard` fill the remaining height of a bounded flex page
 * (scrolling internally when rows overflow while hugging content when rows are
 * few). `TableCardContainer` otherwise caps height at `60dvh` and `TableCard`
 * adds `mb-4` for scrollable settings pages.
 */
export function GatewayTableContainer({
  children,
}: GatewayTableContainerProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col [&>div]:flex-1 [&>div>div:has(table)]:mb-0 [&>div>div:has(table)>*]:max-h-none [&>div>div:has(table)>*]:min-h-0">
      {children}
    </div>
  );
}
