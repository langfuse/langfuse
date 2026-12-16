import { useCallback, useId, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Hash,
  LayoutGrid,
  Plug,
  Wrench,
  type IconComponent,
} from "@langfuse/icons";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod/v4";

import { Banner } from "@/src/components/design-system/Banner/Banner";
import { Dialog } from "@/src/components/design-system/Dialog/Dialog";
import { Form } from "@/src/components/design-system/Form/Form";
import { FormField } from "@/src/components/design-system/FormField/FormField";
import {
  AllowedGatewayItemsPreview,
  type AllowedGatewayPreviewItem,
} from "@/src/features/ai-gateway/components/AllowedGatewayItemsPreview/AllowedGatewayItemsPreview";
import { GatewayAppliesToField } from "@/src/features/ai-gateway/components/GatewayAppliesToField/GatewayAppliesToField";
import {
  GatewayPatternsInput,
  type GatewayPatternSuggestionOption,
} from "@/src/features/ai-gateway/components/GatewayPatternsInput/GatewayPatternsInput";
import type {
  GatewayEveryoneOptionOverride,
  GatewayTargetPicker,
} from "@/src/features/ai-gateway/components/GatewayTargetsInput/GatewayTargetsInput";
import { PolicyToggleRow } from "@/src/features/ai-gateway/components/PolicyToggleRow/PolicyToggleRow";
import { GATEWAY_ACCESS_POLICY_MAX_NAME_LENGTH } from "@/src/features/ai-gateway/constants/gatewayAccessPolicies";
import { GATEWAY_MCP_TOOL_PATTERN_HELP } from "@/src/features/ai-gateway/constants/gatewayMcpToolPatternHelp";
import {
  GATEWAY_DEFAULT_EVERYONE_LABEL,
  GATEWAY_TARGET_MAX_ASSIGNMENTS,
} from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { compileGatewayPatternMatcher } from "@/src/features/ai-gateway/fns/gatewayPatterns/compileGatewayPatternMatcher";
import { describeGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayPattern";
import {
  getGatewayMcpToolPatternSuggestions,
  type GatewayMcpToolPatternSuggestion,
} from "@/src/features/ai-gateway/fns/getGatewayMcpToolPatternSuggestions";
import type { GatewayMcpAccessCatalog } from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import { GatewayMcpToolPatternsRequiredIncludeFormSchema } from "@/src/features/ai-gateway/types/gatewayMcpToolPatternsSchema";
import { createGatewayTargetsFormSchema } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

const EMPTY_CATALOG: GatewayMcpAccessCatalog = { servers: [] };

const formSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Policies need a name")
    .max(GATEWAY_ACCESS_POLICY_MAX_NAME_LENGTH),
  patterns: GatewayMcpToolPatternsRequiredIncludeFormSchema,
  readOnlyOnly: z.boolean(),
  targets: createGatewayTargetsFormSchema({
    emptyMessage: "Select who this policy applies to",
    maxTargets: GATEWAY_TARGET_MAX_ASSIGNMENTS,
  }),
});

export type GatewayMcpAccessPolicyFormValues = z.infer<typeof formSchema>;

export type GatewayMcpAccessPolicyFormDialogProps = {
  mode: "create" | "edit";
  initialValues: GatewayMcpAccessPolicyFormValues;
  catalog: GatewayMcpAccessCatalog | undefined;
  isCatalogLoading?: boolean;
  targetPicker: GatewayTargetPicker;
  everyoneOption?: GatewayEveryoneOptionOverride;
  isSubmitting: boolean;
  errorMessage: string | null;
  onSubmit: (values: GatewayMcpAccessPolicyFormValues) => void;
};

export function GatewayMcpAccessPolicyFormDialog({
  mode,
  initialValues,
  catalog,
  isCatalogLoading = false,
  targetPicker,
  everyoneOption = { label: GATEWAY_DEFAULT_EVERYONE_LABEL },
  isSubmitting,
  errorMessage,
  onSubmit,
}: GatewayMcpAccessPolicyFormDialogProps) {
  const formId = useId();
  const form = useForm<GatewayMcpAccessPolicyFormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: initialValues,
    mode: "onChange",
  });

  const patterns = form.watch("patterns");
  const readOnlyOnly = form.watch("readOnlyOnly");
  const resolvedCatalog = catalog ?? EMPTY_CATALOG;

  const getSuggestions = useCallback(
    (query: string): GatewayPatternSuggestionOption[] =>
      getGatewayMcpToolPatternSuggestions(query, resolvedCatalog, patterns).map(
        (suggestion) => ({
          pattern: suggestion.pattern,
          icon: toMcpSuggestionIcon(suggestion),
        }),
      ),
    [resolvedCatalog, patterns],
  );

  const previewItems = useMemo<AllowedGatewayPreviewItem[] | undefined>(() => {
    if (!catalog) return undefined;
    const matcher = compileGatewayPatternMatcher(patterns);
    return catalog.servers.flatMap((server) =>
      server.tools.map((tool) => {
        const slug = `${server.name}:${tool.name}`;
        return {
          slug,
          primaryLabel: tool.name,
          secondaryLabel: server.name,
          allowed:
            matcher !== null &&
            (!readOnlyOnly || tool.type === "read_only") &&
            matcher(slug.toLowerCase()),
        };
      }),
    );
  }, [catalog, patterns, readOnlyOnly]);

  const unavailableServerNames = useMemo(
    () =>
      resolvedCatalog.servers
        .filter((server) => server.toolsUnavailable)
        .map((server) => server.name),
    [resolvedCatalog.servers],
  );

  const unavailableToolsNote =
    unavailableServerNames.length > 0
      ? `Couldn't list the tools of ${unavailableServerNames.join(", ")}, so they aren't shown below. Assigned callers can still call tools these patterns match.`
      : null;

  const pickerNotice =
    unavailableServerNames.length > 0 ? (
      <UnavailableServerToolsNotice serverNames={unavailableServerNames} />
    ) : undefined;

  const handleValidSubmit = (values: GatewayMcpAccessPolicyFormValues) => {
    onSubmit(values);
  };

  return (
    <Dialog
      title={mode === "create" ? "Add access policy" : "Edit access policy"}
      size="md"
      noCapture
      actions={[
        {
          label: mode === "create" ? "Add policy" : "Save changes",
          type: "submit",
          form: formId,
          loading: isSubmitting,
          disabled: !form.formState.isValid,
        },
      ]}
    >
      <Dialog.Body>
        <Form
          id={formId}
          density="compact"
          actions={[]}
          onSubmit={form.handleSubmit(handleValidSubmit)}
        >
          <p className="text-muted-foreground text-sm">
            Policies targeting a group, user, or API key replace the{" "}
            {GATEWAY_DEFAULT_EVERYONE_LABEL} policy. If a caller matches
            multiple policies, their allowed tools are combined.
          </p>

          <Form.InputField
            control={form.control}
            name="name"
            label="Name"
            placeholder="e.g. Support agents"
          />

          <div className="flex flex-col gap-2">
            <FormField
              control={form.control}
              name="patterns"
              label="Tools"
              description={GATEWAY_MCP_TOOL_PATTERN_HELP}
            >
              {({ inputDescribedById, value, onChange, onBlur, ref }) => (
                <GatewayPatternsInput
                  label="Tools"
                  describedById={inputDescribedById}
                  name="patterns"
                  patterns={value}
                  allLabel="All tools"
                  placeholder="Add servers, tools or patterns"
                  emptyMessage="No matching servers or tools."
                  describePattern={describeMcpToolPattern}
                  getSuggestions={getSuggestions}
                  loadingMessage={
                    isCatalogLoading ? "Loading tools…" : undefined
                  }
                  notice={pickerNotice}
                  onPatternsChange={onChange}
                  onBlur={onBlur}
                  inputRef={ref}
                />
              )}
            </FormField>

            {patterns.length === 0 ? (
              <p className="text-muted-foreground text-xs">
                Nothing allowed yet.
              </p>
            ) : null}
            {patterns.length > 0 && previewItems !== undefined ? (
              <AllowedGatewayItemsPreview
                items={previewItems}
                singularLabel="tool"
                pluralLabel="tools"
                searchPlaceholder="Search tools"
                noSearchMatchMessage="No tools match your search."
                emptyMessage="No tools available for your MCP servers."
                unknownSourcesNote={unavailableToolsNote}
              />
            ) : null}
          </div>

          <Controller
            control={form.control}
            name="readOnlyOnly"
            render={({ field, fieldState }) => (
              <PolicyToggleRow
                label="Only allow read-only tools"
                description="Blocks tools that aren't annotated as read-only by the server."
                name={field.name}
                checked={field.value}
                onBlur={field.onBlur}
                onCheckedChange={field.onChange}
                ref={field.ref}
                aria-invalid={Boolean(fieldState.error)}
              />
            )}
          />

          <GatewayAppliesToField
            control={form.control}
            name="targets"
            picker={targetPicker}
            everyoneOption={everyoneOption}
          />

          {errorMessage !== null ? (
            <Banner variant="error" title="Policy could not be saved">
              {errorMessage}
            </Banner>
          ) : null}
        </Form>
      </Dialog.Body>
    </Dialog>
  );
}

function UnavailableServerToolsNotice({
  serverNames,
}: {
  serverNames: readonly string[];
}) {
  const firstServer = serverNames[0] ?? "server";
  const title =
    serverNames.length === 1
      ? `Couldn't list tools for ${firstServer}`
      : `Couldn't list tools for ${serverNames.length} servers`;
  const body =
    serverNames.length === 1
      ? `Connect or check authentication for ${firstServer} to browse its tools. You can still add patterns like ${firstServer}:*.`
      : `Tools for ${serverNames.join(", ")} couldn't be listed. You can still add patterns like ${firstServer}:*.`;

  return (
    <Banner variant="info" title={title}>
      {body}
    </Banner>
  );
}

function describeMcpToolPattern(pattern: string): string {
  return describeGatewayPattern(pattern, {
    itemPlural: "tools",
    sourceSingular: "server",
  });
}

function toMcpSuggestionIcon(
  suggestion: GatewayMcpToolPatternSuggestion,
): IconComponent {
  switch (suggestion.kind) {
    case "all-tools":
      return LayoutGrid;
    case "server":
      return Plug;
    case "tool":
      return Wrench;
    case "typed-pattern":
      return Hash;
  }
}
