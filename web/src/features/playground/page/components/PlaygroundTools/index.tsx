/* eslint-disable @repo/component-file-structure */
import React, { useCallback, useEffect } from "react";

import { usePlaygroundContext } from "@/src/features/playground/page/context/PlaygroundProvider";
import { Button } from "@/src/components/ui/button";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { ScrollArea } from "@/src/components/ui/ScrollArea";
import { PlusIcon, PencilIcon, MinusCircle, WrenchIcon } from "@langfuse/icons";
import { type LlmTool } from "@prisma/client";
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

import { type PlaygroundTool } from "@/src/features/playground/page/types";

export type PlaygroundToolDialogRequest = {
  existingLlmTool?: LlmTool;
  defaultValues?: {
    name: string;
    description: string;
    parameters: string;
  };
  onSave: (llmTool: LlmTool) => void;
  onDelete?: (llmTool: LlmTool) => void;
};

type PlaygroundToolsPopoverProps = {
  onOpenToolDialog: (request: PlaygroundToolDialogRequest) => void;
};

// Popover content component for use in CollapsibleSection action buttons
export const PlaygroundToolsPopover = ({
  onOpenToolDialog,
}: PlaygroundToolsPopoverProps) => {
  const { setTools } = usePlaygroundContext();
  const projectId = useProjectIdFromURL();
  const canCreateTools = useHasProjectAccess({
    projectId,
    scope: "llmTools:CUD",
  });

  const { data: savedTools = [] } = api.llmTools.getAll.useQuery(
    {
      projectId: projectId as string,
    },
    {
      enabled: Boolean(projectId),
      staleTime: 1000 * 60 * 5, // 5 minutes
    },
  );

  const handleSelectTool = (selectedLLMTool: LlmTool) => {
    setTools((prev: PlaygroundTool[]) => {
      let existingToolIndex = -1;
      existingToolIndex = prev.findIndex((t) => t.id === selectedLLMTool.id);

      if (existingToolIndex === -1) {
        const unsavedToolIndexWithSameName = prev.findIndex(
          (t) => t.name === selectedLLMTool.name,
        );

        if (unsavedToolIndexWithSameName !== -1) {
          existingToolIndex = unsavedToolIndexWithSameName;
        }
      }

      const newTool: PlaygroundTool = {
        id: selectedLLMTool.id,
        name: selectedLLMTool.name,
        description: selectedLLMTool.description,
        parameters: selectedLLMTool.parameters as Record<string, unknown>,
        existingLlmTool: selectedLLMTool,
      };

      if (existingToolIndex !== -1) {
        const newTools = [...prev];
        newTools[existingToolIndex] = newTool;
        return newTools;
      }

      return [...prev, newTool];
    });
  };

  const handleRemoveTool = (toolId: string) => {
    setTools(
      (prev: PlaygroundTool[]) =>
        prev.filter((t) => !(t.id === toolId)) as PlaygroundTool[],
    );
  };

  return (
    <Command className="flex flex-col">
      <CommandInput
        placeholder="Search tools..."
        className="h-8 border-none py-1 pr-1 pl-6 focus:ring-0 focus:ring-offset-0"
      />
      <CommandList className="max-h-[300px] overflow-y-auto">
        <CommandEmpty>No tools found.</CommandEmpty>
        <CommandGroup>
          {savedTools.map((tool) => (
            <CommandItem
              key={tool.id}
              value={tool.name}
              onSelect={() => handleSelectTool(tool)}
              className="flex items-center justify-between px-1 py-2"
            >
              <div className="flex min-w-0 flex-1 items-center gap-2">
                <WrenchIcon size="sm" color="muted" />
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold" title={tool.name}>
                    {tool.name}
                  </div>
                  <div className="text-muted-foreground line-clamp-1 text-xs">
                    {tool.description}
                  </div>
                </div>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="ml-2 h-7 w-7 shrink-0"
                aria-label={`Edit tool ${tool.name}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenToolDialog({
                    existingLlmTool: tool,
                    onSave: handleSelectTool,
                    onDelete: () => handleRemoveTool(tool.id),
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
          disabled={!canCreateTools}
          onClick={() =>
            onOpenToolDialog({
              onSave: handleSelectTool,
            })
          }
        >
          <PlusIcon size="base" color="default" __rawClassName="mr-2" />
          Create new tool
        </Button>
        {!canCreateTools && (
          <p className="text-muted-foreground mt-1 text-xs">
            You don&apos;t have permission to create project tools.
          </p>
        )}
      </div>
    </Command>
  );
};

type PlaygroundToolsProps = {
  onOpenToolDialog: (request: PlaygroundToolDialogRequest) => void;
};

// Main component for embedding in CollapsibleSection content
export const PlaygroundTools = ({ onOpenToolDialog }: PlaygroundToolsProps) => {
  const { tools, setTools } = usePlaygroundContext();
  const projectId = useProjectIdFromURL();

  const { data: savedTools = [] } = api.llmTools.getAll.useQuery(
    {
      projectId: projectId as string,
    },
    {
      enabled: Boolean(projectId),
      staleTime: 1000 * 60 * 5, // 5 minutes
    },
  );

  const isToolSaved = useCallback(
    (tool: PlaygroundTool) => {
      return savedTools.some(
        (savedTool) =>
          savedTool.id === tool.id &&
          savedTool.description === tool.description &&
          JSON.stringify(savedTool.parameters) ===
            JSON.stringify(tool.parameters),
      );
    },
    [savedTools],
  );

  useEffect(() => {
    tools.forEach((tool, index) => {
      if (!tool.existingLlmTool) {
        const matchingSavedTool = savedTools.find(
          (savedTool) => savedTool.name === tool.name,
        );

        if (matchingSavedTool) {
          const newTools = [...tools];
          newTools[index] = {
            ...tool,
            id: matchingSavedTool.id,
            existingLlmTool: matchingSavedTool,
          };
          setTools(newTools);
        }
      }
    });
  }, [savedTools, tools, setTools]);

  const handleSelectTool = (selectedLLMTool: LlmTool) => {
    setTools((prev: PlaygroundTool[]) => {
      let existingToolIndex = -1;
      existingToolIndex = prev.findIndex((t) => t.id === selectedLLMTool.id);

      if (existingToolIndex === -1) {
        const unsavedToolIndexWithSameName = prev.findIndex(
          (t) => t.name === selectedLLMTool.name,
        );

        if (unsavedToolIndexWithSameName !== -1) {
          existingToolIndex = unsavedToolIndexWithSameName;
        }
      }

      const newTool: PlaygroundTool = {
        id: selectedLLMTool.id,
        name: selectedLLMTool.name,
        description: selectedLLMTool.description,
        parameters: selectedLLMTool.parameters as Record<string, unknown>,
        existingLlmTool: selectedLLMTool,
      };

      if (existingToolIndex !== -1) {
        const newTools = [...prev];
        newTools[existingToolIndex] = newTool;
        return newTools;
      }

      return [...prev, newTool];
    });
  };

  const handleRemoveTool = (toolId: string) => {
    setTools(
      (prev: PlaygroundTool[]) =>
        prev.filter((t) => !(t.id === toolId)) as PlaygroundTool[],
    );
  };

  return (
    <ScrollArea layout="viewportConstrained">
      {tools.length === 0 ? (
        <div className="flex h-16 flex-col items-center justify-center p-4 text-center">
          <p className="text-muted-foreground text-xs">No tools attached.</p>
        </div>
      ) : (
        <div className="space-y-1">
          {tools.map((tool) => {
            const openAttachedTool = () =>
              onOpenToolDialog({
                existingLlmTool: tool.existingLlmTool,
                defaultValues: !isToolSaved(tool)
                  ? {
                      name: tool.name,
                      description: tool.description,
                      parameters: JSON.stringify(tool.parameters, null, 2),
                    }
                  : undefined,
                onSave: handleSelectTool,
                onDelete: () => handleRemoveTool(tool.id),
              });

            return (
              <div
                key={tool.id}
                className="bg-background hover:bg-accent/50 relative cursor-pointer rounded-md border p-2 pr-10 transition-colors duration-200"
                onClick={openAttachedTool}
              >
                <Button
                  variant="ghost"
                  size="sm"
                  className="absolute top-2 right-3 h-6 w-6 p-0"
                  aria-label={`Remove tool ${tool.name}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    e.preventDefault();
                    handleRemoveTool(tool.id);
                  }}
                >
                  <MinusCircle size="base" color="default" />
                </Button>
                <div className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2 gap-y-1">
                  <WrenchIcon
                    size="base"
                    color="muted"
                    __rawClassName="mt-0.5"
                  />
                  <div className="min-w-0">
                    <h3
                      className="truncate text-sm font-bold"
                      title={tool.name}
                    >
                      {tool.name}
                    </h3>
                    {!isToolSaved(tool) ? (
                      <span className="bg-muted text-muted-foreground mt-1 inline-flex rounded px-1 py-0.5 text-xs">
                        Unsaved
                      </span>
                    ) : null}
                  </div>
                  <p
                    className="text-muted-foreground col-start-2 line-clamp-2 text-xs break-words"
                    title={tool.description}
                  >
                    {tool.description}
                  </p>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </ScrollArea>
  );
};
