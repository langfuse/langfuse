import cloneDeep from "lodash/cloneDeep";
import isEqual from "lodash/isEqual";
import {
  useEffect,
  useId,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import { Input } from "@/src/components/ui/input";
import {
  buildFormValues,
  type ModelFormSource,
} from "@/src/features/models/fns/buildFormValues";
import { isGeneratedMatchPattern } from "@/src/features/models/fns/isGeneratedMatchPattern";
import { matchPatternFor } from "@/src/features/models/fns/matchPatternFor";
import {
  type FormUpsertModel,
  FormUpsertModelSchema,
} from "@/src/features/models/validation";
import { PricingSection } from "@/src/features/models/components/PricingSection/PricingSection";

/**
 * The model form without its data source: the caller saves the values and
 * decides where a created model leads. Editing keeps the dialog open.
 */
export function ModelFormDialogContent({
  source,
  title,
  description,
  isSubmitting,
  onSubmit,
  onCreated,
  onDiscard,
  closeGuardRef,
}: {
  source: ModelFormSource;
  title: string;
  description?: string;
  isSubmitting: boolean;
  onSubmit: (values: FormUpsertModel) => Promise<{ id: string }>;
  onCreated: (modelId: string) => void;
  onDiscard?: () => void;
  closeGuardRef?: Ref<() => boolean>;
}) {
  const formId = useId();
  const [formError, setFormError] = useState<string | null>(null);
  const [showSavedConfirmation, setShowSavedConfirmation] = useState(false);
  const savedResetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const allowCloseRef = useRef(false);
  const openDiscardDialogRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      if (savedResetTimerRef.current) {
        clearTimeout(savedResetTimerRef.current);
      }
    };
  }, []);
  const form = useForm({
    resolver: zodResolver(FormUpsertModelSchema),
    defaultValues: buildFormValues(source),
  });
  // Read `isDirty` during render so React Hook Form's Proxy tracks dirty changes.
  const { isDirty } = form.formState;
  useImperativeHandle(closeGuardRef, () => () => {
    if (allowCloseRef.current) return true;
    if (isSubmitting) return false;
    if (!isDirty || !onDiscard) {
      return true;
    }
    openDiscardDialogRef.current?.();
    return false;
  });

  const handleSubmit = async (values: FormUpsertModel) => {
    setFormError(null);
    if (savedResetTimerRef.current) {
      clearTimeout(savedResetTimerRef.current);
      savedResetTimerRef.current = null;
    }
    setShowSavedConfirmation(false);
    // Snapshot before the await: nothing typed while the save is in flight may
    // become part of the saved baseline, or the dirty guard would let it go.
    // getValues() copies only the top level, so the clone is load-bearing.
    const submitted = cloneDeep(form.getValues());

    try {
      const saved = await onSubmit(values);

      // Editing is a checkpoint, not an exit: keep the dialog and its context.
      if (source.action === "edit") {
        const live = form.getValues();
        form.reset(submitted); // what we saved is the new clean baseline
        if (!isEqual(live, submitted)) {
          // Typed while the save was in flight: still the user's unsaved work.
          form.reset(live, { keepDefaultValues: true });
        } else {
          setShowSavedConfirmation(true);
          savedResetTimerRef.current = setTimeout(() => {
            savedResetTimerRef.current = null;
            setShowSavedConfirmation(false);
          }, 2000);
        }
        return;
      }

      form.reset(submitted);
      allowCloseRef.current = true;
      onCreated(saved.id);
    } catch (error) {
      setFormError(error instanceof Error ? error.message : String(error));
    }
  };

  const editSubmitLabel = showSavedConfirmation && !isDirty ? "Saved" : "Save";
  const submitLabel = source.action === "edit" ? editSubmitLabel : "Submit";

  return (
    <>
      <Dialog
        title={title}
        size="lg"
        actions={[
          {
            id: "submit-model",
            type: "submit",
            form: formId,
            label: submitLabel,
            loading: isSubmitting,
          },
        ]}
      >
        <Dialog.Body separators="both">
          {description ? (
            <p className="text-muted-foreground">{description}</p>
          ) : null}
          <Form {...form}>
            <form
              id={formId}
              onSubmit={form.handleSubmit(handleSubmit)}
              className="flex flex-col gap-6"
            >
              <FormField
                control={form.control}
                name="modelName"
                disabled={source.action === "edit"}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Model Name</FormLabel>
                    <FormDescription>
                      Shown on matched generations and used to reference the
                      model in the API. The match pattern, not the name, decides
                      which model applies. Keep the name and match pattern to
                      track price changes.
                    </FormDescription>
                    <FormControl>
                      <Input
                        {...field}
                        onChange={(e) => {
                          const previousName = form.getValues("modelName");
                          const nextName = e.target.value;
                          field.onChange(e);

                          // Follow the name only while the pattern is still the
                          // one we generated — a hand-written or cloned pattern
                          // is the user's, and typing a name must not touch it.
                          const pattern = form.getValues("matchPattern");
                          if (
                            !pattern ||
                            isGeneratedMatchPattern(pattern, previousName)
                          ) {
                            form.setValue(
                              "matchPattern",
                              nextName ? matchPatternFor(nextName) : "",
                            );
                          }
                        }}
                      />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name="matchPattern"
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>Match pattern</FormLabel>
                    <FormDescription>
                      Regular expression (Postgres syntax) matched against the
                      model name of ingested generations. If several models
                      match, project models win over organization models, then
                      Langfuse defaults. For an exact, case-insensitive match,
                      use (?i)^(modelname)$
                    </FormDescription>
                    <FormControl>
                      <Input {...field} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <PricingSection form={form} />
            </form>
          </Form>
        </Dialog.Body>
        {formError ? (
          <div className="shrink-0 px-4 pt-3">
            <Banner variant="error" title="Error">
              <p className="ph-no-capture">{formError}</p>
            </Banner>
          </div>
        ) : null}
      </Dialog>
      {/* Sibling of the outer Dialog so its Root does not capture the form's Portal. */}
      <DialogController
        renderDialog={({ closeDialog }) => (
          <Dialog
            title="Discard unsaved changes?"
            size="sm"
            closeLabel="Keep editing"
            text="Your unsaved changes to this model definition will be lost."
            actions={[
              {
                label: "Discard",
                variant: "destructive",
                onClick: () => {
                  closeDialog();
                  allowCloseRef.current = true;
                  onDiscard?.();
                },
              },
            ]}
          />
        )}
      >
        {({ openDialog }) => {
          openDiscardDialogRef.current = openDialog;
          return null;
        }}
      </DialogController>
    </>
  );
}
