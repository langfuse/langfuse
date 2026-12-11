import type { ComponentProps } from "react";

import { ActionPill } from "../ActionPill/ActionPill";

type ManualSetupLink = Pick<
  Extract<ComponentProps<typeof ActionPill>, { href: string }>,
  "text" | "lead" | "href" | "onAfterClick"
>;

type ManualSetupLineProps = {
  question: string;
  links: ManualSetupLink[];
};

/** The by-hand way, under a prompt: a question and its links, as matching pills. */
export function ManualSetupLine({ question, links }: ManualSetupLineProps) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-5">
      <p className="text-muted-foreground text-sm">{question}</p>
      <div className="flex flex-wrap items-center gap-2">
        {links.map((link) => (
          <ActionPill key={link.href} {...link} />
        ))}
      </div>
    </div>
  );
}
