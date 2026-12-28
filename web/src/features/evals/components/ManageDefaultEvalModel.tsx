import { Button } from "@/src/components/ui/button";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { api } from "@/src/utils/api";
import { cn } from "@/src/utils/tailwind";
import { Check, Pencil, TriangleAlert } from "@langfuse/icons";
import Link from "next/link";

export function ManageDefaultEvalModel({
  projectId,
  setUpMessage,
  variant = "default",
  showEditButton = true,
  labelEmphasis = "strong",
}: {
  projectId: string;
  setUpMessage?: React.ReactNode;
  variant?: "default" | "color-coded";
  showEditButton?: boolean;
  /** `strong` matches default banner styling; `normal` suits inline form descriptions. */
  labelEmphasis?: "strong" | "normal";
}) {
  const hasDefaultModelReadAccess = useHasProjectAccess({
    projectId,
    scope: "evalDefaultModel:read",
  });
  const hasDefaultModelWriteAccess = useHasProjectAccess({
    projectId,
    scope: "evalDefaultModel:CUD",
  });

  const { data: defaultModel } = api.defaultLlmModel.fetchDefaultModel.useQuery(
    { projectId },
    { enabled: hasDefaultModelReadAccess },
  );

  return (
    <div className="flex items-center">
      {!showEditButton &&
        (defaultModel ? (
          <Check size="base" __rawClassName="text-dark-green mr-2" />
        ) : (
          <TriangleAlert size="base" __rawClassName="text-dark-yellow mr-2" />
        ))}
      {defaultModel ? (
        <span
          className={cn(
            "text-sm text-nowrap",
            labelEmphasis === "strong" && "font-bold",
            labelEmphasis === "normal" && "font-normal",
            variant === "color-coded" && "text-dark-green",
          )}
        >
          {"Default model: "}
          {defaultModel.provider} / {defaultModel.model}
        </span>
      ) : (
        <span
          className={cn(
            "text-sm",
            labelEmphasis === "strong" && "font-bold",
            labelEmphasis === "normal" && "font-normal",
            variant === "color-coded" && "text-dark-yellow",
          )}
        >
          {setUpMessage ?? "No default model set"}
        </span>
      )}
      {showEditButton && (
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          asChild
          disabled={!hasDefaultModelWriteAccess}
        >
          <Link
            href={`/project/${projectId}/evals/default-model`}
            target="_blank"
          >
            <Pencil
              size="base"
              __rawClassName={cn(
                variant === "color-coded" &&
                  !defaultModel &&
                  "text-dark-yellow",
              )}
            />
          </Link>
        </Button>
      )}
    </div>
  );
}
