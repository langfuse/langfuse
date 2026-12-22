import { useCallback, useId, useMemo } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  Hash,
  LayoutGrid,
  Plug,
  Wrench,
  type IconComponent,
} from "@langfuse/icons";
import { useForm } from "react-hook-form";
import { z } from "zod/v4";

import type { AsyncAutocompleteNotice } from "@/src/components/AsyncAutocompleteInput/AsyncAutocompleteInput";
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
import { GATEWAY_ACCESS_POLICY_MAX_NAME_LENGTH } from "@/src/features/ai-gateway/constants/gatewayAccessPolicies";
import { GATEWAY_MCP_TOOL_PATTERN_HELP } from "@/src/features/ai-gateway/constants/gatewayMcpToolPatternHelp";
import {
  GATEWAY_DEFAULT_EVERYONE_LABEL,
  GATEWAY_TARGET_MAX_ASSIGNMENTS,
} from "@/src/features/ai-gateway/constants/gatewayTargetConstants";
import { formatVirtualMcpToolName } from "@/src/features/ai-gateway/fns/formatVirtualMcpToolName";
import { filterGatewayMcpToolsByPolicy } from "@/src/features/ai-gateway/fns/gatewayPatterns/filterGatewayMcpToolsByPolicy";
import type { GatewayPatternNouns } from "@/src/features/ai-gateway/fns/gatewayPatterns/describeGatewayWordMatch";
import {
  getGatewayPatternSuggestions,
  type GatewayPatternCatalog,
  type GatewayPatternSuggestion,
} from "@/src/features/ai-gateway/fns/gatewayPatterns/getGatewayPatternSuggestions";
import { toTypedGatewayPattern } from "@/src/features/ai-gateway/fns/gatewayPatterns/toTypedGatewayPattern";
import {
  type GatewayMcpAccessCatalog,
  GatewayMcpEffectivePolicySchema,
} from "@/src/features/ai-gateway/types/gatewayMcpAccessPolicy";
import { GatewayMcpToolPatternsRequiredIncludeFormSchema } from "@/src/features/ai-gateway/types/gatewayMcpToolPatternsSchema";
import { createGatewayTargetsFormSchema } from "@/src/features/ai-gateway/types/gatewayTargetAssignment";

const TOOL_PATTERN_NOUNS: GatewayPatternNouns = {
  itemSingular: "tool",
  itemPlural: "tools",
  sourceSingular: "server",
  matchItemNameOnly: true,
};

const EMPTY_CATALOG: GatewayMcpAccessCatalog = { servers: [] };

const formSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Policies need a name")
    .max(GATEWAY_ACCESS_POLICY_MAX_NAME_LENGTH),
  patterns: GatewayMcpToolPatternsRequiredIncludeFormSchema,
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
  onRequestServerTools?: (serverIds: readonly string[]) => void;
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
  onRequestServerTools,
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
  const resolvedCatalog = catalog ?? EMPTY_CATALOG;

  const patternCatalog = useMemo<GatewayPatternCatalog>(
    () => ({
      sources: resolvedCatalog.servers.map((server) => ({
        name: server.name,
        isCatalogUnknown:
          server.toolsUnavailable || server.toolsLoaded === false,
      })),
      items: resolvedCatalog.servers.flatMap((server) =>
        server.tools.map((toolName) => ({
          slug: `${server.name}:${toolName}`,
          name: toolName,
          meta: undefined,
        })),
      ),
    }),
    [resolvedCatalog.servers],
  );

  const handlePickerQueryChange = useCallback(
    (query: string) => {
      if (!onRequestServerTools) return;
      const trimmed = query.trim();
      const term = (
        trimmed.startsWith("-") ? trimmed.slice(1).trim() : trimmed
      ).toLowerCase();
      const serverPrefix = (term.split(":")[0] ?? "").trim();
      if (serverPrefix.length < 2 || serverPrefix.includes("*")) return;
      const matchingIds = resolvedCatalog.servers
        .filter(
          (server) =>
            server.toolsLoaded === false &&
            server.name.toLowerCase().includes(serverPrefix),
        )
        .slice(0, 2)
        .map((server) => server.id);
      if (matchingIds.length > 0) onRequestServerTools(matchingIds);
    },
    [onRequestServerTools, resolvedCatalog.servers],
  );

  const handlePatternsChange = useCallback(
    (nextPatterns: string[], onFieldChange: (value: string[]) => void) => {
      onFieldChange(nextPatterns);
      if (!onRequestServerTools) return;
      const namedServers = new Set<string>();
      for (const raw of nextPatterns) {
        const term = raw.startsWith("-") ? raw.slice(1).trim() : raw.trim();
        const colon = term.indexOf(":");
        if (colon <= 0) continue;
        const serverPart = term.slice(0, colon).toLowerCase();
        if (!serverPart.includes("*")) namedServers.add(serverPart);
      }
      if (namedServers.size === 0) return;
      const matchingIds = resolvedCatalog.servers
        .filter(
          (server) =>
            server.toolsLoaded === false &&
            namedServers.has(server.name.toLowerCase()),
        )
        .map((server) => server.id);
      if (matchingIds.length > 0) onRequestServerTools(matchingIds);
    },
    [onRequestServerTools, resolvedCatalog.servers],
  );

  const getSuggestions = useCallback(
    (query: string): GatewayPatternSuggestionOption[] => {
      const options = { matchItemNameOnly: true };
      // Suggestions match over `server:tool`, so entries without a server need `*:`.
      const scopedPatterns = patterns.flatMap(
        (pattern) => toTypedGatewayPattern(pattern, options) ?? [],
      );
      return getGatewayPatternSuggestions(
        query,
        patternCatalog,
        scopedPatterns,
        {
          ...options,
          allSearchText: "all tools",
          allowAllWhenNonEmpty: true,
          maxEmptyExamples: 3,
        },
      ).map((suggestion) => ({
        pattern: suggestion.pattern,
        icon: toMcpSuggestionIcon(suggestion),
      }));
    },
    [patternCatalog, patterns],
  );

  const previewItems = useMemo<AllowedGatewayPreviewItem[] | undefined>(() => {
    if (!catalog) return undefined;
    const policy = GatewayMcpEffectivePolicySchema.parse({ patterns });
    return catalog.servers.flatMap((server) => {
      const sources = server.virtualSources ?? [
        { serverName: server.name, tools: server.tools },
      ];
      return sources.flatMap(({ serverName: sourceServerName, tools }) => {
        const allowedTools = new Set(
          filterGatewayMcpToolsByPolicy({
            policy,
            serverName: server.name,
            sourceServerName,
            tools,
          }),
        );
        return tools.map((tool) => {
          const label = server.virtualSources
            ? formatVirtualMcpToolName(sourceServerName, tool)
            : tool;
          return {
            slug: `${server.name}:${label}`,
            primaryLabel: label,
            secondaryLabel: server.name,
            allowed: allowedTools.has(tool),
          };
        });
      });
    });
  }, [catalog, patterns]);

  const unavailableServerNames = useMemo(
    () =>
      resolvedCatalog.servers
        .filter((server) => server.toolsUnavailable)
        .map((server) => server.name),
    [resolvedCatalog.servers],
  );

  const unloadedServerNames = useMemo(
    () =>
      resolvedCatalog.servers
        .filter(
          (server) => server.toolsLoaded === false && !server.toolsUnavailable,
        )
        .map((server) => server.name),
    [resolvedCatalog.servers],
  );

  const unknownSourcesNote = useMemo(() => {
    const notes: string[] = [];
    if (unavailableServerNames.length > 0) {
      notes.push(
        `Couldn't list the tools of ${unavailableServerNames.join(", ")}, so they aren't shown below.`,
      );
    }
    if (unloadedServerNames.length > 0) {
      notes.push(
        `Tools for ${unloadedServerNames.join(", ")} aren't loaded yet — type a server name above to load them.`,
      );
    }
    if (notes.length === 0) return null;
    return `${notes.join(" ")} Assigned callers can still call tools these patterns match.`;
  }, [unavailableServerNames, unloadedServerNames]);

  const pickerNotice = useMemo<AsyncAutocompleteNotice | undefined>(
    () => buildUnavailableServerToolsNotice(unavailableServerNames),
    [unavailableServerNames],
  );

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
                  nouns={TOOL_PATTERN_NOUNS}
                  getSuggestions={getSuggestions}
                  loadingMessage={
                    isCatalogLoading ? "Loading tools…" : undefined
                  }
                  notice={pickerNotice}
                  onQueryChange={handlePickerQueryChange}
                  onPatternsChange={(next) =>
                    handlePatternsChange(next, onChange)
                  }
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
                emptyMessage={
                  unloadedServerNames.length > 0
                    ? "Type a server name above to load and preview its tools."
                    : "No tools available for your MCP servers."
                }
                unknownSourcesNote={unknownSourcesNote}
              />
            ) : null}
          </div>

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

function buildUnavailableServerToolsNotice(
  serverNames: readonly string[],
): AsyncAutocompleteNotice | undefined {
  if (serverNames.length === 0) return undefined;
  const firstServer = serverNames[0] ?? "server";
  const title =
    serverNames.length === 1
      ? `Couldn't list tools for ${firstServer}`
      : `Couldn't list tools for ${serverNames.length} servers`;
  const description =
    serverNames.length === 1
      ? `Connect or check authentication for ${firstServer} to browse its tools. You can still add patterns like ${firstServer}:*.`
      : `Tools for ${serverNames.join(", ")} couldn't be listed. You can still add patterns like ${firstServer}:*.`;
  return { variant: "info", title, description };
}

function toMcpSuggestionIcon(
  suggestion: GatewayPatternSuggestion,
): IconComponent {
  switch (suggestion.kind) {
    case "all":
      return LayoutGrid;
    case "source":
      return Plug;
    case "item":
      return Wrench;
    case "virtual":
    case "pattern":
    case "typed-pattern":
      return Hash;
  }
}
