import type { Ref } from "react";

import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Spinner } from "@/src/components/design-system/Spinner/Spinner";
import { UpsertModelFormDialogContent } from "@/src/features/models/components/UpsertModelFormDialog/UpsertModelFormDialogContent";
import type { GetModelResult } from "@/src/features/models/validation";
import { api } from "@/src/utils/api";

const EXISTING_MODEL_LOOKUP_LIMIT = 50;
const FALLBACK_PRICES = { input: 0.000001, output: 0.000002 };

export type GatewayModelPriceDialogContentProps = {
  organizationId: string;
  modelName: string;
  onCreated: () => void;
  closeDialog: () => void;
  closeGuardRef?: Ref<() => boolean>;
};

/**
 * Opens the shared organization model form in edit mode when an organization
 * definition with the same exact name already exists (e.g. non-matching
 * pattern or empty prices), and in create mode otherwise.
 */
export function GatewayModelPriceDialogContent({
  organizationId,
  modelName,
  onCreated,
  closeDialog,
  closeGuardRef,
}: GatewayModelPriceDialogContentProps) {
  const { existingModel, isPending } = useOrganizationModelByName(
    organizationId,
    modelName,
  );

  if (isPending) {
    return (
      <Dialog title="Loading model" size="sm">
        <Dialog.Body>
          <div className="flex items-center justify-center py-8">
            <Spinner size="md" variant="muted" />
          </div>
        </Dialog.Body>
      </Dialog>
    );
  }

  if (existingModel) {
    return (
      <UpsertModelFormDialogContent
        owner={{ scope: "organization", organizationId }}
        action="edit"
        modelData={withEditablePricingTiers(existingModel)}
        closeDialog={closeDialog}
        closeGuardRef={closeGuardRef}
      />
    );
  }

  return (
    <UpsertModelFormDialogContent
      owner={{ scope: "organization", organizationId }}
      action="create"
      prefilledModelData={{ modelName }}
      onCreated={onCreated}
      closeDialog={closeDialog}
      closeGuardRef={closeGuardRef}
    />
  );
}

function useOrganizationModelByName(organizationId: string, modelName: string) {
  const query = api.organizationModels.getAll.useQuery({
    orgId: organizationId,
    searchString: modelName,
    page: 0,
    limit: EXISTING_MODEL_LOOKUP_LIMIT,
  });

  const existingModel = query.data?.models.find(
    (model) => model.scope === "ORGANIZATION" && model.modelName === modelName,
  );

  return {
    existingModel,
    isPending: query.isPending,
  };
}

function withEditablePricingTiers(model: GetModelResult): GetModelResult {
  const hasAnyPrice = model.pricingTiers.some(
    (tier) => Object.keys(tier.prices).length > 0,
  );
  if (hasAnyPrice) return model;

  return {
    ...model,
    pricingTiers: [
      {
        id: "default",
        name: "Standard",
        isDefault: true,
        priority: 0,
        conditions: [],
        prices: FALLBACK_PRICES,
      },
    ],
  };
}
