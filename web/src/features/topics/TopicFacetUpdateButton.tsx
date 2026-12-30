import { type Ref } from "react";
import { Sparkles } from "@langfuse/icons";
import { Button } from "@/src/components/design-system/Button/Button";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";

/** Updates all outdated built-in facets for new traces in one click. */
export function TopicFacetUpdateButton({
  ref,
  facetNames,
  updating,
  error,
  onUpdate,
}: {
  ref?: Ref<HTMLButtonElement>;
  facetNames: readonly string[];
  updating: boolean;
  error: string | null;
  onUpdate: () => void;
}) {
  const available =
    facetNames.length === 1
      ? "A newer version of 1 built-in facet is available"
      : `Newer versions of ${facetNames.length} built-in facets are available`;
  return (
    <>
      <Tooltip
        placement="bottom"
        label={`${available}: ${facetNames.join(", ")}.\nClick to update for new traces. Topics are rebuilt, so names can change.`}
      >
        {({ getTriggerProps }) => (
          // The button is disabled while updating, so the tooltip listens on a wrapper.
          <span {...getTriggerProps()} className="inline-flex">
            <Button
              ref={ref}
              text="Update available"
              icon={Sparkles}
              variant="outline"
              size="sm"
              loading={updating}
              onClick={onUpdate}
            />
          </span>
        )}
      </Tooltip>
      <FormError announce message={error} />
    </>
  );
}
