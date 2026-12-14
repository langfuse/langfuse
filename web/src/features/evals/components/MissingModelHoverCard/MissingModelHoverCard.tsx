import { type ComponentProps } from "react";
import Link from "next/link";
import { HoverCard } from "@/src/components/design-system/HoverCard/HoverCard";

export function MissingModelHoverCard({
  projectId,
  children,
}: {
  projectId: string;
  children: ComponentProps<typeof HoverCard>["children"];
}) {
  return (
    <HoverCard
      aria-label="Evaluation model required"
      content={
        <div
          className="max-w-xs space-y-2 p-3 text-sm"
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => {
            if (event.key !== "Escape" && event.key !== "Tab") {
              event.stopPropagation();
            }
          }}
        >
          <p>Requires project-level evaluation model</p>
          <Link
            href={`/project/${projectId}/evals/default-model`}
            className="block text-blue-600 hover:underline"
            target="_blank"
            rel="noopener noreferrer"
          >
            Configure default model
          </Link>
        </div>
      }
    >
      {children}
    </HoverCard>
  );
}
