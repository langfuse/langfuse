/* eslint-disable no-nested-ternary, @typescript-eslint/no-use-before-define */
import React, { useMemo, useRef, useState } from "react";
import * as AccordionPrimitive from "@radix-ui/react-accordion";
import { useRouter } from "next/router";
import { Plus } from "@langfuse/icons";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { InlineErrorState } from "@/src/components/design-system/InlineErrorState/InlineErrorState";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";

import {
  api,
  reportNonTrpcError,
  reportTrpcErrorWithoutToast,
} from "@/src/utils/api";
import { AIAssistedInput } from "@/src/components/ui/AIAssistedInput";
import { Button } from "@/src/components/ui/button";
import {
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/src/components/ui/card";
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
import { Label } from "@/src/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/src/components/ui/select";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useLangfuseCloudRegion } from "@/src/features/organizations/hooks";
import { useProject } from "@/src/features/projects/hooks";
import {
  partitionWidgetQueryFiltersToView,
  UNSUPPORTED_NUMERIC_METADATA_REASON,
} from "@/src/features/dashboard/lib/dashboardUiTableToViewMapping";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import {
  resolveMonitorNameForSave,
  type MonitorNameResolution,
} from "@/src/features/monitors/fns/resolveMonitorNameForSave";
import { formatInlineActionError } from "@/src/utils/formatInlineActionError";
import { cn } from "@/src/utils/tailwind";

import {
  CreateMonitorSchema,
  type CreateMonitor,
  type Monitor,
  type MonitorNoData,
  MonitorNoDataModeSchema,
  type MonitorRenotify,
  MonitorSeveritySchema,
  MonitorStatusSchema,
  type MonitorThresholdOperator,
  MonitorThresholdOperatorSchema,
  type MonitorView,
  type MonitorWindow,
  MonitorWindowSchema,
  UpdateMonitorSchema,
  type UpdateMonitor,
} from "@langfuse/shared/monitors";
import { type FilterState } from "@langfuse/shared";
import { getMetricUnit, isNumericMetadataFilter } from "@langfuse/shared/query";

import { default as TagManager } from "@/src/features/tag/components/TagManager";
import { MonitorChartPreview } from "./MonitorChartPreview";
import { getMonitorFilterOptionsLookbackFrom } from "../helpers/monitorTimeRanges";
import { MonitorAutomationsPanel } from "./MonitorAutomationsPanel";
import { MonitorMetricDefinition } from "./MonitorMetricDefinition";
import { MonitorSeverityBadge } from "./MonitorSeverityBadge";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { SwitchInput } from "@/src/components/design-system/SwitchInput/SwitchInput";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import {
  operatorLabels,
  operatorSymbol,
  windowLabels,
} from "../helpers/monitorLabels";
import { renderNamePlaceholder } from "../helpers/renderMonitorLabels";

/** createDefaults returns the form defaults for a brand-new monitor. */
const createDefaults = (
  projectId: string,
  prefill?: Partial<
    Pick<CreateMonitor, "view" | "filters" | "metric" | "window" | "tags">
  >,
  initialTriggerIds: string[] = [],
): Partial<CreateMonitor> => ({
  projectId,
  view: prefill?.view ?? "observations",
  filters: prefill?.filters ?? [],
  metric: prefill?.metric ?? { measure: "count", aggregation: "count" },
  window: prefill?.window ?? "5m",
  thresholdOperator: MonitorThresholdOperatorSchema.enum.GT,
  warningThreshold: null,
  noData: { mode: MonitorNoDataModeSchema.enum.SUBSTITUTE_ZERO },
  renotify: { mode: "OFF" },
  notifyOnRecovery: true,
  tags: prefill?.tags ?? [],
  triggerIds: initialTriggerIds,
  status: MonitorStatusSchema.enum.ACTIVE,
});

/** monitorToDefaults maps a persisted Monitor into the edit form's defaults. */
const monitorToDefaults = (monitor: Monitor): UpdateMonitor => ({
  id: monitor.id,
  projectId: monitor.projectId,
  view: monitor.view,
  filters: monitor.filters,
  metric: monitor.metric,
  window: monitor.window,
  thresholdOperator: monitor.thresholdOperator,
  alertThreshold: monitor.alertThreshold,
  warningThreshold: monitor.warningThreshold,
  noData: monitor.noData,
  renotify: monitor.renotify,
  notifyOnRecovery: monitor.notifyOnRecovery,
  name: monitor.name,
  tags: monitor.tags,
  triggerIds: monitor.triggerIds,
  // status omitted: the pause/resume toolbar owns it.
});

/** nameOrPlaceholder falls back to the placeholder when the name is blank. */
const nameOrPlaceholder = (
  name: string | undefined,
  placeholder: string,
): string => name || placeholder;

type MonitorAnalyticsSource =
  | "alerts"
  | "evaluator_score"
  | "evaluator_cost"
  | "all_evaluator_cost";

const monitorCreateAnalyticsProperties = (
  source: MonitorAnalyticsSource,
  monitor: Pick<CreateMonitor, "view" | "metric" | "window">,
) => ({
  source,
  view: monitor.view,
  measure: monitor.metric.measure,
  aggregation: monitor.metric.aggregation,
  window: monitor.window,
});

/** MonitorForm renders the create/edit form for a Monitor. */
export const MonitorForm = ({
  projectId,
  monitor,
  prefill,
  analyticsSource = "alerts",
  initialTriggerIds = [],
  onNameChange,
  secondaryAction,
}: {
  projectId: string;
  monitor?: Monitor;
  prefill?: Partial<
    Pick<CreateMonitor, "view" | "filters" | "metric" | "window" | "tags">
  >;
  analyticsSource?: MonitorAnalyticsSource;
  initialTriggerIds?: string[];
  /** onNameChange fires on every form change so the host (e.g. the edit page header) can mirror the live name. */
  onNameChange?: (name: string) => void;
  /** secondaryAction renders left of the submit button, e.g. the edit page's delete button. */
  secondaryAction?: React.ReactNode;
}) => {
  /** router is the Next router used to redirect after a successful create. */
  const router = useRouter();
  const capture = usePostHogClientCapture();
  const { isLangfuseCloud } = useLangfuseCloudRegion();
  const { organization } = useProject(projectId);
  const nameAIAssistanceAvailable =
    isLangfuseCloud && Boolean(organization?.aiFeaturesEnabled);
  const unavailableAIAssistance =
    isLangfuseCloud && organization && !organization.aiFeaturesEnabled
      ? ({ state: "aiFeaturesOff", organizationId: organization.id } as const)
      : ({ state: "unavailable" } as const);
  /** isEdit is true when the form is bound to an existing monitor. */
  const isEdit = Boolean(monitor);
  /** hasAccess gates write controls behind the alerts:CUD RBAC scope. */
  const hasAccess = useHasProjectAccess({ projectId, scope: "alerts:CUD" });
  /** utils is the tRPC utils handle used to invalidate caches after mutations. */
  const utils = api.useUtils();

  /** schema selects the Zod schema to validate against based on isEdit. */
  const schema = isEdit ? UpdateMonitorSchema : CreateMonitorSchema;
  /** defaultValues seeds the form from the existing monitor on edit, otherwise from createDefaults. */
  const defaultValues = isEdit
    ? monitorToDefaults(monitor as Monitor)
    : createDefaults(projectId, prefill, initialTriggerIds);

  /** namePlaceholderRef holds the latest computed name placeholder for the resolver. */
  const namePlaceholderRef = useRef("");

  /** resolver wraps zodResolver, filling a blank name with the computed placeholder before validation. */
  const resolver = useMemo(() => {
    const base = zodResolver(schema as any);
    return ((values, context, options) => {
      const v = values as { name?: string };
      const mapped = {
        ...values,
        name: nameOrPlaceholder(v.name, namePlaceholderRef.current),
      };
      return base(mapped as any, context, options);
    }) as typeof base;
  }, [schema]);

  /** form is the react-hook-form instance bound to schema and defaultValues. */
  const form = useForm<CreateMonitor | UpdateMonitor>({
    resolver,
    defaultValues: defaultValues as CreateMonitor,
    mode: "onChange",
  });

  const [titleSuggestionError, setTitleSuggestionError] = useState<
    string | null
  >(null);

  const suggestName = api.monitors.suggestName.useMutation({
    onError: (error) => reportTrpcErrorWithoutToast(error, "monitors"),
  });
  const generateNameSuggestion = async (): Promise<string | null> => {
    if (!nameAIAssistanceAvailable) return null;
    return suggestName.mutateAsync({
      projectId,
      description: namePlaceholderRef.current,
    });
  };
  const showTitleSuggestionFallback = (shouldFocus = false) => {
    setTitleSuggestionError("Couldn't suggest a title. Enter one yourself.");
    if (shouldFocus) {
      requestAnimationFrame(() => {
        const titleInput = document.getElementById("monitor-title");
        titleInput?.scrollIntoView({ behavior: "smooth", block: "center" });
        titleInput?.focus();
      });
    }
  };
  const requestNameSuggestion = async () => {
    setTitleSuggestionError(null);
    let generatedName: string | null;
    try {
      generatedName = await generateNameSuggestion();
    } catch (error) {
      reportNonTrpcError(error, "monitors");
      showTitleSuggestionFallback();
      return;
    }
    if (!generatedName) {
      showTitleSuggestionFallback();
      return;
    }
    form.setValue("name", generatedName, {
      shouldDirty: true,
      shouldValidate: true,
    });
    onNameChange?.(generatedName);
  };

  /** createMutation creates a new monitor and returns to the monitors list on success. */
  const createMutation = api.monitors.create.useMutation({
    onSuccess: async (_data, variables) => {
      await utils.monitors.invalidate();
      capture(
        "monitors:create",
        monitorCreateAnalyticsProperties(analyticsSource, variables),
      );
      router.replace(`/project/${projectId}/alerts`);
    },
    onError: (e) => {
      reportTrpcErrorWithoutToast(e, "monitors");
    },
  });

  /** updateMutation saves edits to an existing monitor and returns to the monitors list on success. */
  const updateMutation = api.monitors.update.useMutation({
    onSuccess: async () => {
      await utils.monitors.invalidate();
      router.replace(`/project/${projectId}/alerts`);
    },
    onError: (e) => {
      reportTrpcErrorWithoutToast(e, "monitors");
    },
  });

  const submitError = isEdit
    ? updateMutation.error
      ? formatInlineActionError(
          updateMutation.error,
          "Couldn't save the alert. Try again.",
        )
      : null
    : createMutation.error
      ? formatInlineActionError(
          createMutation.error,
          "Couldn't create the alert. Try again.",
        )
      : null;

  /** onSubmit strips unsupported filter rows and dispatches the create or update mutation. */
  const onSubmit = form.handleSubmit(
    async (values) => {
      if (isEdit) {
        updateMutation.reset();
      } else {
        createMutation.reset();
      }
      setTitleSuggestionError(null);
      let nameResolution: MonitorNameResolution;
      try {
        nameResolution = await resolveMonitorNameForSave({
          name: form.getValues("name"),
          fallbackName: namePlaceholderRef.current,
          aiAvailable: nameAIAssistanceAvailable,
          generateName: generateNameSuggestion,
        });
      } catch (error) {
        reportNonTrpcError(error, "monitors");
        showTitleSuggestionFallback(true);
        return;
      }
      if (
        nameResolution.status === "generation-failed" ||
        nameResolution.status === "validation-failed"
      ) {
        showTitleSuggestionFallback(true);
        return;
      }

      const normalizedValues = {
        ...values,
        name: nameResolution.name,
        filters: partitionWidgetQueryFiltersToView(
          values.view as Parameters<
            typeof partitionWidgetQueryFiltersToView
          >[0],
          "v2",
          (values.filters ?? []) as FilterState,
        ).mappedFilters,
      } as typeof values;

      if (isEdit && monitor) {
        // status omitted: the pause/resume toolbar owns it.
        updateMutation.mutate({
          ...(normalizedValues as UpdateMonitor),
          id: monitor.id,
        });
      } else {
        createMutation.mutate(normalizedValues as CreateMonitor);
      }
    },
    /** onInvalid scroll to the first error message */
    () => {
      requestAnimationFrame(() => {
        document
          .querySelector('[id$="-form-item-message"]')
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      });
    },
  );

  /** watched is the live snapshot of form values used to derive preview state, dropdown contents, and placeholders. */
  const watched = useWatch({ control: form.control });
  const monitorWindow = (watched.window ?? "5m") as MonitorWindow;

  /** filterOptionsLookbackFrom lower-bounds discovery at max(20×window, 7d) so even a small monitor window still yields value suggestions. */
  const filterOptionsLookbackFrom = useMemo(
    () => getMonitorFilterOptionsLookbackFrom(monitorWindow, Date.now()),
    [monitorWindow],
  );

  /** monitorFilterOptions loads the project's existing monitor tags for the tag picker's available-options list. */
  const monitorFilterOptions = api.monitors.getFilterOptions.useQuery(
    { projectId },
    {
      staleTime: Infinity,
      refetchOnWindowFocus: false,
      meta: { silentAllErrors: true },
    },
  );

  /** namePlaceholder builds an auto-suggested name from the current view + metric + threshold (e.g. "Sum of Observations Latency is below 100"). */
  const namePlaceholder = useMemo(
    () =>
      renderNamePlaceholder({
        view: (watched.view ?? "observations") as MonitorView,
        metric: {
          measure: watched.metric?.measure ?? "count",
          aggregation: watched.metric?.aggregation ?? "count",
        },
        thresholdOperator: (watched.thresholdOperator ??
          MonitorThresholdOperatorSchema.enum.GT) as MonitorThresholdOperator,
        alertThreshold: watched.alertThreshold,
      }),
    [
      watched.view,
      watched.metric?.measure,
      watched.metric?.aggregation,
      watched.thresholdOperator,
      watched.alertThreshold,
    ],
  );

  namePlaceholderRef.current = namePlaceholder;

  /** previewFilters (mappedFilters) holds the picked view's runnable filters for the preview query. */
  const { mappedFilters: previewFilters, unsupportedFilters } = useMemo(
    () =>
      partitionWidgetQueryFiltersToView(
        (watched.view ?? "observations") as Parameters<
          typeof partitionWidgetQueryFiltersToView
        >[0],
        "v2",
        (watched.filters ?? []) as FilterState,
      ),
    [watched.view, watched.filters],
  );
  /** saveBlockedReason blocks Save while a numeric metadata filter is hidden by the view, matching the widget editor. */
  const saveBlockedReason = unsupportedFilters.some(isNumericMetadataFilter)
    ? `${UNSUPPORTED_NUMERIC_METADATA_REASON} Remove them before saving this alert.`
    : null;

  /** formError is a typed view onto react-hook-form's flat error map. */
  const formError = form.formState.errors as Record<
    string,
    { message?: string } | undefined
  >;
  /** submitting is true while the form is submitting or either mutation is pending. */
  const submitting =
    form.formState.isSubmitting ||
    createMutation.isPending ||
    updateMutation.isPending ||
    suggestName.isPending;
  /** thresholdUnitLabel names the unit the thresholds are compared in, e.g. "milliseconds". */
  const thresholdUnitLabel = getMetricUnit(
    (watched.view ?? "observations") as MonitorView,
    {
      measure: watched.metric?.measure ?? "count",
      aggregation: watched.metric?.aggregation ?? "count",
    },
  );
  /** isIncomplete is true while a new alert is missing required fields. */
  const isIncomplete = !isEdit && !form.formState.isValid;

  return (
    <Form {...form}>
      <form onSubmit={onSubmit} className="flex h-full gap-4 overflow-hidden">
        <div className="@container h-full min-h-0 w-full min-w-0 md:w-1/3 md:min-w-80">
          <div className="flex h-full flex-col">
            <CardHeader>
              <FormHeading
                isEdit={isEdit}
                name={nameOrPlaceholder(watched.name, namePlaceholder)}
              />
            </CardHeader>
            <CardContent className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-0">
              {/* Fades content out as it slides under the form header. */}
              <div
                aria-hidden
                className="from-background pointer-events-none sticky top-0 z-20 -mb-3 h-3 bg-linear-to-b to-transparent"
              />
              <Section title="Metric Definition" step={1} hasNextStep>
                <MonitorMetricDefinition
                  form={form}
                  view={(watched.view ?? "observations") as MonitorView}
                  aggregation={
                    (watched.metric?.aggregation ??
                      "count") as CreateMonitor["metric"]["aggregation"]
                  }
                  projectId={projectId}
                  filterOptionsLookbackFrom={filterOptionsLookbackFrom}
                  disabled={!hasAccess}
                />
                {formError.query && (
                  <p className="text-destructive text-xs">
                    {formError.query.message}
                  </p>
                )}
              </Section>

              <Section title="Alert Conditions" step={2} hasNextStep>
                <FormField
                  control={form.control}
                  name="thresholdOperator"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center gap-2 space-y-0">
                      <span className="text-muted-foreground text-sm whitespace-nowrap">
                        Trigger when the value is
                      </span>
                      <Select
                        value={field.value}
                        onValueChange={(next) => {
                          field.onChange(next);
                          // A warning band before a "not equal" alert has no
                          // meaningful ordering, so drop any stale value.
                          if (
                            next === MonitorThresholdOperatorSchema.enum.NEQ
                          ) {
                            form.setValue("warningThreshold", null, {
                              shouldValidate: true,
                            });
                          }
                        }}
                        disabled={!hasAccess}
                      >
                        <FormControl>
                          <SelectTrigger className="w-auto">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {MonitorThresholdOperatorSchema.options.map((op) => (
                            <SelectItem key={op} value={op}>
                              {operatorLabels[op]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="alertThreshold"
                  render={({ field }) => (
                    <FormItem>
                      <div className="flex items-center gap-2">
                        <MonitorSeverityBadge
                          severity={MonitorSeveritySchema.enum.ALERT}
                        />
                        <span className="hidden text-sm whitespace-nowrap @sm:inline">
                          Threshold
                        </span>
                        <span className="mr-1.5 ml-1 font-mono text-xs font-bold">
                          {
                            operatorSymbol[
                              (watched.thresholdOperator ??
                                MonitorThresholdOperatorSchema.enum
                                  .GT) as keyof typeof operatorSymbol
                            ]
                          }
                        </span>
                        <FormControl>
                          <ThresholdInput
                            unit={thresholdUnitLabel}
                            placeholder="0"
                            value={field.value ?? ""}
                            onChange={(e) => {
                              const raw = e.target.value;
                              field.onChange(raw === "" ? null : Number(raw));
                            }}
                            disabled={!hasAccess}
                          />
                        </FormControl>
                      </div>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="warningThreshold"
                  render={({ field }) => (
                    <FormItem
                      hidden={
                        watched.thresholdOperator ===
                        MonitorThresholdOperatorSchema.enum.NEQ
                      }
                    >
                      <div className="flex items-center gap-2">
                        <MonitorSeverityBadge
                          severity={MonitorSeveritySchema.enum.WARNING}
                        />
                        <span className="hidden text-sm whitespace-nowrap @sm:inline">
                          Threshold
                        </span>
                        <span className="mr-1.5 ml-1 font-mono text-xs font-bold">
                          {
                            operatorSymbol[
                              (watched.thresholdOperator ??
                                MonitorThresholdOperatorSchema.enum
                                  .GT) as keyof typeof operatorSymbol
                            ]
                          }
                        </span>
                        <FormControl>
                          <ThresholdInput
                            unit={thresholdUnitLabel}
                            placeholder="optional"
                            value={field.value ?? ""}
                            onChange={(e) => {
                              const raw = e.target.value;
                              field.onChange(raw === "" ? null : Number(raw));
                            }}
                            disabled={!hasAccess}
                          />
                        </FormControl>
                      </div>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                {formError.threshold && (
                  <p className="text-destructive text-xs">
                    {formError.threshold.message}
                  </p>
                )}
                <FormField
                  control={form.control}
                  name="window"
                  render={({ field }) => (
                    <FormItem className="flex flex-row items-center gap-2 space-y-0">
                      <span className="text-muted-foreground text-sm whitespace-nowrap">
                        Over the past
                      </span>
                      <Select
                        value={field.value}
                        onValueChange={field.onChange}
                        disabled={!hasAccess}
                      >
                        <FormControl>
                          <SelectTrigger className="w-auto">
                            <SelectValue />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {MonitorWindowSchema.options.map((w) => (
                            <SelectItem key={w} value={w}>
                              {windowLabels[w]}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </FormItem>
                  )}
                />
                <AccordionPrimitive.Root type="single" collapsible>
                  <AccordionPrimitive.Item value="advanced">
                    <AccordionPrimitive.Header className="flex">
                      <AccordionPrimitive.Trigger className="flex flex-1 items-center justify-start gap-2 py-2 text-sm font-bold transition-all hover:underline [&>svg]:order-first [&>svg]:-rotate-90 [&[data-state=open]>svg]:rotate-0">
                        <DropdownIndicator nudge />
                        Advanced Options
                      </AccordionPrimitive.Trigger>
                    </AccordionPrimitive.Header>
                    <AccordionPrimitive.Content className="data-[state=closed]:animate-accordion-up data-[state=open]:animate-accordion-down overflow-hidden text-sm transition-all">
                      <div className="space-y-6 px-1 pt-2 pb-4">
                        <FormField
                          control={form.control}
                          name="noData"
                          render={({ field }) => (
                            <FormItem>
                              <NoDataField
                                value={field.value as MonitorNoData}
                                onChange={field.onChange}
                                disabled={!hasAccess}
                              />
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="renotify"
                          render={({ field }) => (
                            <FormItem>
                              <RenotifyField
                                value={field.value as MonitorRenotify}
                                onChange={field.onChange}
                                disabled={!hasAccess}
                              />
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                        <FormField
                          control={form.control}
                          name="notifyOnRecovery"
                          render={({ field }) => (
                            <FormItem>
                              <div className="space-y-2">
                                <Label htmlFor="monitor-notify-on-recovery">
                                  Recovery notifications
                                </Label>
                                <SwitchInput
                                  id="monitor-notify-on-recovery"
                                  description="Notify when the alert returns to OK."
                                  name={field.name}
                                  checked={field.value ?? true}
                                  onBlur={field.onBlur}
                                  onCheckedChange={field.onChange}
                                  ref={field.ref}
                                  disabled={!hasAccess}
                                />
                              </div>
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>
                    </AccordionPrimitive.Content>
                  </AccordionPrimitive.Item>
                </AccordionPrimitive.Root>
              </Section>

              <Section title="Notifications" step={3}>
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Title</FormLabel>
                      <FormControl>
                        <AIAssistedInput
                          id="monitor-title"
                          maxLength={200}
                          placeholder={namePlaceholder}
                          disabled={!hasAccess}
                          value={field.value ?? ""}
                          onChange={(e) => {
                            if (titleSuggestionError) {
                              setTitleSuggestionError(null);
                            }
                            field.onChange(e);
                            onNameChange?.(e.target.value ?? "");
                          }}
                          fieldName="title"
                          aiAssistance={
                            !nameAIAssistanceAvailable
                              ? unavailableAIAssistance
                              : suggestName.isPending
                                ? { state: "generating" }
                                : {
                                    state: "idle",
                                    onGenerate: () => {
                                      requestNameSuggestion().catch(
                                        () => undefined,
                                      );
                                    },
                                  }
                          }
                        />
                      </FormControl>
                      {titleSuggestionError ? (
                        <FormDescription role="status">
                          {titleSuggestionError}
                        </FormDescription>
                      ) : null}
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="tags"
                  render={({ field }) => (
                    <FormItem>
                      <FormControl>
                        <TagManager
                          itemName="alert"
                          tags={(field.value ?? []) as string[]}
                          allTags={
                            monitorFilterOptions.data?.tags.map(
                              (t) => t.value,
                            ) ?? []
                          }
                          hasAccess={hasAccess}
                          isLoading={monitorFilterOptions.isPending}
                          mutateTags={field.onChange}
                          renderAddTagTrigger={({ Trigger }) => (
                            <Trigger asChild>
                              <Button
                                type="button"
                                variant="default"
                                size="sm"
                                className="gap-1"
                              >
                                <Plus size="base" />
                                Add tag
                              </Button>
                            </Trigger>
                          )}
                        />
                      </FormControl>
                      {monitorFilterOptions.isError ? (
                        <InlineErrorState
                          message="Couldn't load existing tags"
                          onRetry={() => {
                            monitorFilterOptions.refetch();
                          }}
                          isRetrying={monitorFilterOptions.isFetching}
                        />
                      ) : null}
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name="triggerIds"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Automations</FormLabel>
                      <FormMessage />
                      <FormDescription>
                        Send Alerts to Slack, Webhooks, and GitHub Actions.
                      </FormDescription>
                      <FormControl>
                        <MonitorAutomationsPanel
                          projectId={projectId}
                          hasAccess={hasAccess}
                          triggerIds={(field.value ?? []) as string[]}
                          onTriggerIdsChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              </Section>
              {/* Fades content out as it slides under the action bar. */}
              <div
                aria-hidden
                className="from-background pointer-events-none sticky bottom-0 z-20 -mt-3 h-3 bg-linear-to-t to-transparent"
              />
            </CardContent>
            <CardFooter className="mt-auto flex-col items-stretch gap-2 pt-4">
              {saveBlockedReason && (
                <p role="alert" className="text-destructive text-xs">
                  {saveBlockedReason}
                </p>
              )}
              <FormError message={submitError} announce />
              <div className="flex w-full items-center justify-end gap-2">
                {!isEdit && (
                  <ConfirmationDialogController
                    title="Discard this alert?"
                    text="Your changes to this alert will be lost."
                    confirmLabel="Discard"
                    variant="destructive"
                    onConfirm={async () => {
                      await router.push(`/project/${projectId}/alerts`);
                    }}
                  >
                    {({ openDialog }) => (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={openDialog}
                      >
                        Cancel
                      </Button>
                    )}
                  </ConfirmationDialogController>
                )}
                {secondaryAction}
                {/* Looks disabled while incomplete but stays clickable, so a click still reveals the field errors. */}
                <Button
                  type="submit"
                  className={cn(
                    isIncomplete &&
                      "hover:bg-primary cursor-not-allowed opacity-50",
                  )}
                  aria-disabled={isIncomplete || undefined}
                  disabled={!hasAccess || submitting || !!saveBlockedReason}
                >
                  {isEdit ? "Save Alert" : "Create Alert"}
                </Button>
              </div>
            </CardFooter>
          </div>
        </div>

        <div className="hidden h-full w-2/3 min-w-56 flex-col gap-6 overflow-y-auto overscroll-contain md:flex">
          <MonitorChartPreview
            projectId={projectId}
            view={(watched.view ?? "observations") as MonitorView}
            filters={previewFilters}
            measure={watched.metric?.measure ?? "count"}
            aggregation={
              (watched.metric?.aggregation ??
                "count") as CreateMonitor["metric"]["aggregation"]
            }
            window={(watched.window ?? "5m") as MonitorWindow}
            thresholdOperator={
              watched.thresholdOperator ??
              MonitorThresholdOperatorSchema.enum.GT
            }
            alertThreshold={watched.alertThreshold}
            warningThreshold={watched.warningThreshold ?? null}
          />
        </div>
      </form>
    </Form>
  );
};

/** FormHeading titles the form: the alert being edited, or a description of a new one. */
function FormHeading({ isEdit, name }: { isEdit: boolean; name: string }) {
  if (isEdit) {
    return <CardTitle>Edit Alert &ldquo;{name}&rdquo;</CardTitle>;
  }
  return (
    <>
      <CardTitle>Alert Configuration</CardTitle>
      <CardDescription>
        Receive notifications when a metric crosses a threshold. (eg.
        &ldquo;sudden cost increase&rdquo;, &ldquo;accuracy has dropped&rdquo;)
      </CardDescription>
    </>
  );
}

/** Header pins a section title to the top of the scrolling CardContent. */
const Header = ({ title, step }: { title: string; step?: number }) => (
  <div className="sticky top-0 z-10">
    <h3 className="bg-background flex items-center gap-2 pt-2 text-lg font-bold">
      {step != null ? (
        <span className="bg-foreground text-background flex h-6 w-6 items-center justify-center rounded-full text-sm font-bold">
          {step}
        </span>
      ) : null}
      {title}
    </h3>
    {/* Fades content out as it slides under the pinned title. */}
    <div
      aria-hidden
      className="from-background h-3 bg-linear-to-b to-transparent"
    />
  </div>
);

/** Section wraps a Header and its body in the layout used by every MonitorForm section, linking its step to the next one. */
const Section = ({
  title,
  step,
  hasNextStep = false,
  children,
}: {
  title: string;
  step?: number;
  hasNextStep?: boolean;
  children: React.ReactNode;
}) => (
  <div className="relative">
    {hasNextStep && (
      <div
        aria-hidden
        className="bg-border absolute top-9 bottom-0 left-3 w-px -translate-x-1/2"
      />
    )}
    <Header title={title} step={step} />
    <div className="space-y-4 pr-2 pb-4 pl-8">{children}</div>
  </div>
);

/** ThresholdInput is a number input with the threshold's unit as a muted suffix inside the same box. */
const ThresholdInput = ({
  unit,
  ...props
}: Omit<React.ComponentProps<typeof Input>, "type" | "className"> & {
  unit?: string;
}) => (
  <div className="border-input bg-background focus-within:border-foreground/40 focus-within:ring-foreground/10 flex h-8 min-w-0 flex-1 items-center rounded-md border pr-2 focus-within:ring-3">
    <Input
      type="number"
      className="h-full min-w-10 flex-1 appearance-none border-0 bg-transparent focus:ring-0"
      {...props}
    />
    {unit && (
      <span
        className="text-muted-foreground min-w-0 truncate pl-1 text-sm"
        title={unit}
      >
        {unit}
      </span>
    )}
  </div>
);

/** NoDataField renders the no-data mode picker plus its dependent fields. */
const NoDataField = ({
  value,
  onChange,
  disabled,
}: {
  value: MonitorNoData;
  onChange: (next: MonitorNoData) => void;
  disabled?: boolean;
}) => (
  <div className="space-y-2">
    <Label>When there is no data</Label>
    <Select
      value={value.mode}
      onValueChange={(mode) =>
        onChange(
          mode === MonitorNoDataModeSchema.enum.NOTIFY_NO_DATA
            ? {
                mode: MonitorNoDataModeSchema.enum.NOTIFY_NO_DATA,
                intervalMinutes: 60,
              }
            : {
                mode: mode as Exclude<MonitorNoData["mode"], "NOTIFY_NO_DATA">,
              },
        )
      }
      disabled={disabled}
    >
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={MonitorNoDataModeSchema.enum.SUBSTITUTE_ZERO}>
          <span className="inline-flex items-center gap-1.5">
            Treat missing data as
            <code className="bg-secondary rounded border px-0.5">0</code>
          </span>
        </SelectItem>
        <SelectItem value={MonitorNoDataModeSchema.enum.SUBSTITUTE_OK}>
          <span className="inline-flex items-center gap-1.5">
            Treat missing data as
            <MonitorSeverityBadge severity={MonitorSeveritySchema.enum.OK} />
          </span>
        </SelectItem>
        <SelectItem value={MonitorNoDataModeSchema.enum.NOTIFY_NO_DATA}>
          <span className="inline-flex items-center gap-1.5">
            Notify
            <MonitorSeverityBadge
              severity={MonitorSeveritySchema.enum.NO_DATA}
            />
          </span>
        </SelectItem>
        <SelectItem value={MonitorNoDataModeSchema.enum.SHOW_NO_DATA}>
          <span className="inline-flex items-center gap-1.5">
            Silence
            <MonitorSeverityBadge
              severity={MonitorSeveritySchema.enum.NO_DATA}
            />
          </span>
        </SelectItem>
        <SelectItem value={MonitorNoDataModeSchema.enum.LAST_SEVERITY}>
          <span className="inline-flex items-center gap-1.5">
            Keep the previous
            <Badge color="inverted" text="SEVERITY" />
          </span>
        </SelectItem>
      </SelectContent>
    </Select>
    {value.mode === MonitorNoDataModeSchema.enum.NOTIFY_NO_DATA && (
      <div className="flex items-center gap-2">
        <Label className="text-muted-foreground text-xs">Notify after</Label>
        <Input
          type="number"
          min={1}
          max={60 * 24}
          value={value.intervalMinutes}
          onChange={(e) =>
            onChange({
              mode: MonitorNoDataModeSchema.enum.NOTIFY_NO_DATA,
              intervalMinutes: Math.max(1, Number(e.target.value) || 1),
            })
          }
          disabled={disabled}
          className="w-24"
        />
        <Label className="text-muted-foreground text-xs">minutes</Label>
      </div>
    )}
  </div>
);

/** RenotifyField renders the renotify mode picker plus its interval input. */
const RenotifyField = ({
  value,
  onChange,
  disabled,
}: {
  value: MonitorRenotify;
  onChange: (next: MonitorRenotify) => void;
  disabled?: boolean;
}) => (
  <div className="space-y-2">
    <Label>Renotify</Label>
    <Select
      value={value.mode}
      onValueChange={(mode) =>
        onChange(
          mode === "EVERY"
            ? { mode: "EVERY", intervalMinutes: 60 }
            : { mode: "OFF" },
        )
      }
      disabled={disabled}
    >
      <SelectTrigger>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="OFF">Off (alert only on transitions)</SelectItem>
        <SelectItem value="EVERY">Re-alert at a regular interval</SelectItem>
      </SelectContent>
    </Select>
    {value.mode === "EVERY" && (
      <div className="flex items-center gap-2">
        <Label className="text-muted-foreground text-xs">
          Re-alert every (minutes)
        </Label>
        <Input
          type="number"
          min={1}
          max={60 * 24 * 7}
          value={value.intervalMinutes}
          onChange={(e) =>
            onChange({
              mode: "EVERY",
              intervalMinutes: Math.max(1, Number(e.target.value) || 1),
            })
          }
          disabled={disabled}
          className="w-32"
        />
      </div>
    )}
  </div>
);

/** @internal */
export const __test = {
  createDefaults,
  monitorToDefaults,
  nameOrPlaceholder,
  monitorCreateAnalyticsProperties,
};
