import { type ReactNode, useEffect, useRef } from "react";

import { type PlanDialogLinkSource } from "@/src/ee/features/billing/utils/planDialogLink";

type PlanPickerLinkOpenerProps = {
  /** The source of a link in the address that asks for the picker, or null. */
  linkSource: PlanDialogLinkSource | null;
  /** Opens the picker and takes the link's parameters out of the address. */
  onOpenFromLink: (source: PlanDialogLinkSource) => void;
  children: ReactNode;
};

/** Opens the plan picker once for each link that asks for it, also when the link is followed on the billing page itself. */
export function PlanPickerLinkOpener({
  linkSource,
  onOpenFromLink,
  children,
}: PlanPickerLinkOpenerProps) {
  const openedFor = useRef<PlanDialogLinkSource | null>(null);
  useEffect(() => {
    if (linkSource === null) {
      openedFor.current = null;
      return;
    }
    if (openedFor.current === linkSource) return;
    openedFor.current = linkSource;
    onOpenFromLink(linkSource);
  }, [linkSource, onOpenFromLink]);

  return children;
}
