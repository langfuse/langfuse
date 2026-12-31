/* eslint-disable @repo/component-file-structure */
import React, { useCallback, useEffect } from "react";

import { usePlaygroundContext } from "@/src/features/playground/page/context/PlaygroundProvider";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { Button } from "@/src/components/ui/button";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { ScrollArea } from "@/src/components/ui/ScrollArea";
import {
  PlusIcon,
  PencilIcon,
  MinusCircle,
  BoxIcon,
  Check,
} from "@langfuse/icons";
import { type LlmSchema } from "@langfuse/shared";
import { api } from "@/src/utils/api";
import useProjectIdFromURL from "@/src/hooks/useProjectIdFromURL";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
} from "@/src/components/ui/command";
import { type PlaygroundSchema } from "@/src/features/playground/page/types";

export type StructuredOutputSchemaDialogRequest = {
  existingLlmSchema?: LlmSchema;
  defaultValues?: {
    name: string;
    description: string;
    schema: string;
  };
  onSave: (llmSchema: LlmSchema) => void;
  onDelete?: (llmSchema: LlmSchema) => void;
};

type StructuredOutputSchemaProps = {
  onOpenSchemaDialog: (request: StructuredOutputSchemaDialogRequest) => void;
};

// Popover content component for use in CollapsibleSection action buttons
export const StructuredOutputSchemaPopover = ({
  onOpenSchemaDialog,
}: StructuredOutputSchemaProps) => {
  const { structuredOutputSchema, setStructuredOutputSchema } =
    usePlaygroundContext();
  const projectId = useProjectIdFromURL();
  const canCreateSchemas = useHasProjectAccess({
    projectId,
    scope: "llmSchemas:CUD",
  });

  const { data: savedSchemas = [] } = api.llmSchemas.getAll.useQuery(
    {
      projectId: projectId as string,
    },
    {
      enabled: Boolean(projectId),
      staleTime: 1000 * 60 * 5, // 5 minutes
    },
  );

  const isSchemaSaved = useCallback(
    (schema: PlaygroundSchema) => {
      return savedSchemas.some(
        (savedSchema) =>
          savedSchema.id === schema.id &&
          savedSchema.description === schema.description &&
          JSON.stringify(savedSchema.schema) === JSON.stringify(schema.schema),
      );
    },
    [savedSchemas],
  );

  const handleSelectSchema = (selectedLLMSchema: LlmSchema) => {
    if (
      structuredOutputSchema &&
      structuredOutputSchema.id === selectedLLMSchema.id
    ) {
      // Schema already selected, just update it
      setStructuredOutputSchema({
        ...structuredOutputSchema,
        name: selectedLLMSchema.name,
        description: selectedLLMSchema.description,
        schema: selectedLLMSchema.schema as Record<string, unknown>,
        existingLlmSchema: selectedLLMSchema,
      });
    } else if (
      structuredOutputSchema &&
      structuredOutputSchema.name === selectedLLMSchema.name &&
      !isSchemaSaved(structuredOutputSchema)
    ) {
      // Replace unsaved schema with same name
      setStructuredOutputSchema({
        id: selectedLLMSchema.id,
        name: selectedLLMSchema.name,
        description: selectedLLMSchema.description,
        schema: selectedLLMSchema.schema as Record<string, unknown>,
        existingLlmSchema: selectedLLMSchema,
      });
    } else {
      // New schema
      const newPlaygroundSchema: PlaygroundSchema = {
        id: selectedLLMSchema.id,
        name: selectedLLMSchema.name,
        description: selectedLLMSchema.description,
        schema: selectedLLMSchema.schema as Record<string, unknown>,
        existingLlmSchema: selectedLLMSchema,
      };
      setStructuredOutputSchema(newPlaygroundSchema);
    }
  };

  const handleDeleteSchema = (deletedSchema: LlmSchema) => {
    if (structuredOutputSchema?.id === deletedSchema.id) {
      setStructuredOutputSchema(null);
    }
  };

  return (
    <Command className="flex flex-col">
      <CommandInput
        placeholder="Search schemas..."
        className="h-7 border-none py-1 pr-1 pl-6 focus:ring-0 focus:ring-offset-0"
      />
      <CommandList className="max-h-[300px] overflow-y-auto">
        <CommandEmpty>No schemas found.</CommandEmpty>
        <CommandGroup heading="Saved schemas">
          {savedSchemas.map((schema) => (
            <CommandItem
              key={schema.id}
              value={schema.name}
              onSelect={() => handleSelectSchema(schema)}
              className="flex items-center justify-between px-1 py-2"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <BoxIcon size="base" color="muted" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold" title={schema.name}>
                    {schema.name}
                  </div>
                  <div className="text-muted-foreground line-clamp-1 text-xs">
                    {schema.description}
                  </div>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="ml-2 h-7 w-7 shrink-0"
                aria-label={`Edit schema ${schema.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenSchemaDialog({
                    existingLlmSchema: schema,
                    onSave: handleSelectSchema,
                    onDelete: handleDeleteSchema,
                  });
                }}
              >
                <PencilIcon size="base" color="default" />
              </Button>
            </CommandItem>
          ))}
        </CommandGroup>
        <CommandSeparator />
      </CommandList>
      <div className="mt-auto p-1">
        <Button
          variant="outline"
          size="default"
          className="w-full"
          disabled={!canCreateSchemas}
          onClick={() => onOpenSchemaDialog({ onSave: handleSelectSchema })}
        >
          <PlusIcon size="base" color="default" __rawClassName="mr-2" />
          Create new schema
        </Button>
        {!canCreateSchemas && (
          <p className="text-muted-foreground mt-1 text-xs">
            You don&apos;t have permission to create project schemas.
          </p>
        )}
      </div>
    </Command>
  );
};

// Main component for embedding in CollapsibleSection content
export const StructuredOutputSchemaSection = ({
  onOpenSchemaDialog,
}: StructuredOutputSchemaProps) => {
  const { structuredOutputSchema, setStructuredOutputSchema } =
    usePlaygroundContext();
  const projectId = useProjectIdFromURL();

  const { data: savedSchemas = [] } = api.llmSchemas.getAll.useQuery(
    {
      projectId: projectId as string,
    },
    {
      enabled: Boolean(projectId),
      staleTime: 1000 * 60 * 5, // 5 minutes
    },
  );

  const isSchemaSaved = useCallback(
    (schema: PlaygroundSchema) => {
      return savedSchemas.some(
        (savedSchema) =>
          savedSchema.id === schema.id &&
          savedSchema.description === schema.description &&
          JSON.stringify(savedSchema.schema) === JSON.stringify(schema.schema),
      );
    },
    [savedSchemas],
  );

  useEffect(() => {
    if (structuredOutputSchema && !structuredOutputSchema.existingLlmSchema) {
      const matchingSavedSchema = savedSchemas.find(
        (savedSchema) => savedSchema.name === structuredOutputSchema.name,
      );

      if (matchingSavedSchema) {
        setStructuredOutputSchema({
          ...structuredOutputSchema,
          id: matchingSavedSchema.id,
          existingLlmSchema: matchingSavedSchema,
        });
      }
    }
  }, [savedSchemas, structuredOutputSchema, setStructuredOutputSchema]);

  const handleSelectSchema = (selectedLLMSchema: LlmSchema) => {
    if (
      structuredOutputSchema &&
      structuredOutputSchema.id === selectedLLMSchema.id
    ) {
      // Schema already selected, just update it
      setStructuredOutputSchema({
        ...structuredOutputSchema,
        name: selectedLLMSchema.name,
        description: selectedLLMSchema.description,
        schema: selectedLLMSchema.schema as Record<string, unknown>,
        existingLlmSchema: selectedLLMSchema,
      });
    } else if (
      structuredOutputSchema &&
      structuredOutputSchema.name === selectedLLMSchema.name &&
      !isSchemaSaved(structuredOutputSchema)
    ) {
      // Replace unsaved schema with same name
      setStructuredOutputSchema({
        id: selectedLLMSchema.id,
        name: selectedLLMSchema.name,
        description: selectedLLMSchema.description,
        schema: selectedLLMSchema.schema as Record<string, unknown>,
        existingLlmSchema: selectedLLMSchema,
      });
    } else {
      // New schema
      const newPlaygroundSchema: PlaygroundSchema = {
        id: selectedLLMSchema.id,
        name: selectedLLMSchema.name,
        description: selectedLLMSchema.description,
        schema: selectedLLMSchema.schema as Record<string, unknown>,
        existingLlmSchema: selectedLLMSchema,
      };
      setStructuredOutputSchema(newPlaygroundSchema);
    }
  };

  const handleRemoveSchema = () => {
    setStructuredOutputSchema(null);
  };

  const openAttachedSchema = () => {
    if (!structuredOutputSchema) return;

    onOpenSchemaDialog({
      existingLlmSchema: structuredOutputSchema.existingLlmSchema,
      defaultValues: !isSchemaSaved(structuredOutputSchema)
        ? {
            name: structuredOutputSchema.name,
            description: structuredOutputSchema.description,
            schema: JSON.stringify(structuredOutputSchema.schema, null, 2),
          }
        : undefined,
      onSave: handleSelectSchema,
      onDelete: () => handleRemoveSchema(),
    });
  };

  return (
    <ScrollArea layout="heightConstrained">
      {!structuredOutputSchema ? (
        <div className="flex h-16 flex-col items-center justify-center p-4 text-center">
          <p className="text-muted-foreground text-xs">No schema provided.</p>
        </div>
      ) : (
        <div className="w-0 min-w-full">
          <div
            className="bg-background hover:bg-accent/50 relative cursor-pointer rounded-md border p-2 pr-10 transition-colors duration-200"
            onClick={openAttachedSchema}
          >
            <Button
              variant="ghost"
              size="sm"
              className="absolute top-2 right-3 h-6 w-6 p-0"
              aria-label={`Remove schema ${structuredOutputSchema.name}`}
              onClick={(e) => {
                e.stopPropagation();
                e.preventDefault();
                handleRemoveSchema();
              }}
            >
              <MinusCircle size="base" color="default" />
            </Button>
            <div className="min-w-0 space-y-1">
              <div className="flex items-center gap-2">
                <h3
                  className="truncate text-sm font-bold"
                  title={structuredOutputSchema.name}
                >
                  {structuredOutputSchema.name}
                </h3>
                <Badge
                  color="success"
                  size="md"
                  leadingIcon={Check}
                  text="Active"
                />
              </div>
              {!isSchemaSaved(structuredOutputSchema) ? (
                <span className="bg-muted text-muted-foreground inline-flex rounded px-1 py-0.5 text-xs">
                  Unsaved
                </span>
              ) : null}
              <p
                className="text-muted-foreground line-clamp-2 text-xs break-words"
                title={structuredOutputSchema.description}
              >
                {structuredOutputSchema.description}
              </p>
            </div>
          </div>
        </div>
      )}
    </ScrollArea>
  );
};
