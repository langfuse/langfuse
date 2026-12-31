import { Fragment, useEffect, useRef, useState } from "react";

import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import { cn } from "@/src/utils/tailwind";

/** PermissionSection is a titled group of resources, each with the actions allowed on it. */
export type PermissionSection = {
  label: string;
  rows: {
    title: string;
    actions: string[];
    /** missingLabels marks actions that are withheld, with the reason shown on hover. */
    missingLabels?: Partial<Record<string, string>>;
  }[];
};

/** PermissionBadge shows an action, dashed with a tooltip when it is missing. */
const PermissionBadge = ({
  action,
  missingLabel,
}: {
  action: string;
  missingLabel: string | undefined;
}) => {
  if (missingLabel === undefined)
    return <Badge color="outline" size="sm" text={action} />;

  return (
    <Tooltip label={missingLabel}>
      {({ getTriggerProps }) => (
        <span
          {...getTriggerProps()}
          tabIndex={0}
          aria-disabled
          className="inline-flex outline-none"
        >
          <Badge color="outline" size="sm" text={action} disabled />
        </span>
      )}
    </Tooltip>
  );
};

/** SectionHeader adds a shadow while pinned. */
const SectionHeader = ({ label }: { label: string }) => {
  const ref = useRef<HTMLSpanElement>(null);
  const [stuck, setStuck] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let root: HTMLElement | null = el.parentElement;
    while (root && getComputedStyle(root).overflowY === "visible")
      root = root.parentElement;
    const observer = new IntersectionObserver(
      // Pinned headers clip by one pixel.
      ([entry]) => setStuck(entry.intersectionRatio < 1),
      { root, threshold: [1] },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return (
    <span
      ref={ref}
      className={cn(
        "bg-modal text-muted-foreground sticky -top-px z-10 col-span-full block px-4 pt-4 pb-2 text-[0.65rem] font-bold tracking-wider uppercase",
        stuck && "shadow-[0_8px_8px_-4px_hsl(var(--modal))]",
      )}
    >
      {label}
    </span>
  );
};

/** PermissionSections lists permissions by section, one row of action badges per resource. */
export const PermissionSections = ({
  sections,
}: {
  sections: PermissionSection[];
}) => (
  <div className="grid grid-cols-1 items-center gap-x-6 gap-y-1 pb-5 sm:grid-cols-[max-content_1fr] sm:gap-y-2">
    {sections.map((section) => (
      <Fragment key={section.label}>
        <SectionHeader label={section.label} />
        {section.rows.map((row) => (
          <div key={row.title} className="contents">
            <span className="pl-4 text-xs leading-tight font-bold whitespace-nowrap">
              {row.title}
            </span>
            <div className="flex flex-wrap gap-1 px-4 pb-2 sm:pb-0 sm:pl-0">
              {row.actions.map((action) => (
                <PermissionBadge
                  key={action}
                  action={action}
                  missingLabel={row.missingLabels?.[action]}
                />
              ))}
            </div>
          </div>
        ))}
      </Fragment>
    ))}
  </div>
);
