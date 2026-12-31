/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { useRef, type ReactNode } from "react";

import { parseJsonPrioritised, type Prisma } from "@langfuse/shared";

import {
  DialogController,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { NewDatasetItemForm } from "@/src/features/datasets/components/NewDatasetItemForm";
import { type MetadataDomainClient } from "@/src/utils/clientSideDomainTypes";

type DatasetItemDialogState = {
  traceId?: string;
  observationId?: string;
  fromDatasetId?: string;
  datasetId?: string;
  input: Prisma.JsonValue | null;
  output: Prisma.JsonValue | null;
  metadata: MetadataDomainClient;
  sourceReviewed?: boolean;
};

export function NewDatasetItemFromExistingObjectDialogController(props: {
  projectId: string;
  children: (control: {
    openDialog: (payload: DatasetItemDialogState) => void;
  }) => ReactNode;
}) {
  const submissionPending = useRef(false);
  const currentInstance = useRef(0);
  const normalizePrefillValue = (
    value: Prisma.JsonValue | null,
  ): Prisma.JsonValue | null => {
    if (value === null || value === undefined) {
      return null;
    }

    if (typeof value === "string") {
      const parsed = parseJsonPrioritised(value);
      return parsed !== undefined ? parsed : value;
    }

    return value;
  };

  return (
    <DialogController<DatasetItemDialogState & { instance: number }>
      closeOnInteractionOutside={false}
      onBeforeClose={() => !submissionPending.current}
      size="lg"
      renderContent={({ state, closeDialog }) => (
        <>
          <DialogHeader>
            <DialogTitle>Add item to datasets</DialogTitle>
          </DialogHeader>
          <NewDatasetItemForm
            key={state.instance}
            traceId={state.traceId}
            observationId={state.observationId}
            projectId={props.projectId}
            datasetId={state.datasetId}
            input={normalizePrefillValue(state.input)}
            output={normalizePrefillValue(state.output)}
            metadata={state.metadata}
            fromTraceContext={Boolean(state.traceId) && !state.fromDatasetId}
            sourceReviewed={state.sourceReviewed}
            onPendingChange={(pending) => {
              if (currentInstance.current === state.instance)
                submissionPending.current = pending;
            }}
            onFormSuccess={() => {
              if (currentInstance.current === state.instance) closeDialog();
            }}
            className="h-full overflow-y-auto"
            currentDatasetId={state.fromDatasetId}
          />
        </>
      )}
    >
      {({ openDialog }) =>
        props.children({
          openDialog: (payload) => {
            if (submissionPending.current) return;
            openDialog({ ...payload, instance: ++currentInstance.current });
          },
        })
      }
    </DialogController>
  );
}
