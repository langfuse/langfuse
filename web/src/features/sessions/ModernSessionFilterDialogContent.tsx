/* eslint-disable @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { type FilterState } from "@langfuse/shared";
import { type FilterBuilderColumn } from "@/src/components/design-system/ControlledFilterBuilderEditor/ControlledFilterBuilderEditor";
import { useState } from "react";

import { Button } from "@/src/components/ui/button";
import {
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/src/components/ui/dialog";
import { FilterBuilderEditor } from "@/src/components/design-system/FilterBuilderEditor/FilterBuilderEditor";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { ScopedPopoverLayer } from "@/src/context/LayerContext/ScopedPopoverLayer";

export type ModernSessionFilterDialogViewActions =
  | { type: "none" }
  | {
      type: "create";
      onCreate: (filters: FilterState) => void;
    }
  | {
      type: "update";
      viewName: string;
      isUpdating: boolean;
      onCreate: (filters: FilterState) => void;
      onUpdate: (filters: FilterState) => void;
    };

type ModernSessionFilterDialogContentProps = {
  initialFilters: FilterState;
  filterColumns: FilterBuilderColumn[];
  viewActions: ModernSessionFilterDialogViewActions;
  error?: string;
  onCancel: () => void;
  onApplyFilters: (filters: FilterState) => void;
};

export function ModernSessionFilterDialogContent({
  initialFilters,
  filterColumns,
  viewActions,
  error,
  onCancel,
  onApplyFilters,
}: ModernSessionFilterDialogContentProps) {
  const [filters, setFilters] = useState(initialFilters);
  const isUpdating = viewActions.type === "update" && viewActions.isUpdating;

  return (
    <DialogContent size="lg">
      <DialogHeader>
        <DialogTitle>Filter observations</DialogTitle>
      </DialogHeader>
      <DialogBody className="overflow-y-auto">
        <ScopedPopoverLayer>
          <FilterBuilderEditor
            columns={filterColumns}
            value={filters}
            onChange={setFilters}
          />
        </ScopedPopoverLayer>
        <FormError message={error ?? null} announce />
      </DialogBody>
      <DialogFooter>
        <Button variant="outline" disabled={isUpdating} onClick={onCancel}>
          Cancel
        </Button>
        {viewActions.type !== "none" ? (
          <Button
            variant="outline"
            disabled={isUpdating}
            onClick={() => viewActions.onCreate(filters)}
          >
            Save as new view
          </Button>
        ) : null}
        {viewActions.type === "update" ? (
          <Button
            variant="outline"
            loading={viewActions.isUpdating}
            onClick={() => viewActions.onUpdate(filters)}
          >
            Update &quot;{viewActions.viewName}&quot;
          </Button>
        ) : null}
        <Button disabled={isUpdating} onClick={() => onApplyFilters(filters)}>
          Apply filters
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
