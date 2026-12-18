import TagCommandItem from "@/src/features/tag/components/TagCommandItem";
import { TagInput } from "@/src/features/tag/components/TagInput";
import TagList from "@/src/features/tag/components/TagList";
import { useTagManager } from "@/src/features/tag/hooks/useTagManager";
import {
  PopoverController,
  type PopoverTrigger,
} from "@/src/components/ui/popover";
import { Command, CommandGroup, CommandItem, CommandList } from "cmdk";
import { cn } from "@/src/utils/tailwind";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { Label } from "@/src/components/ui/label";

type TagManagerProps = {
  itemName: "prompt" | "trace" | "alert";
  tags: string[];
  allTags: string[];
  hasAccess: boolean;
  isLoading: boolean;
  mutateTags: (value: string[]) => void;
  isTableCell?: boolean;
  allowTagRemoval?: boolean;
  renderAddTagTrigger?: (control: {
    Trigger: typeof PopoverTrigger;
  }) => React.ReactNode;
  alignPopover?: "start" | "center" | "end";
};

const TagManager = ({
  itemName,
  tags,
  allTags,
  hasAccess,
  isLoading,
  mutateTags,
  isTableCell = false,
  allowTagRemoval = true,
  renderAddTagTrigger,
  alignPopover,
}: TagManagerProps) => {
  const {
    selectedTags,
    inputValue,
    availableTags,
    handleItemCreate,
    setInputValue,
    setSelectedTags,
  } = useTagManager({ initialTags: tags, allTags });
  const capture = usePostHogClientCapture();
  const filteredTags = availableTags.filter(
    (value) =>
      value.toLowerCase().includes(inputValue.trim().toLowerCase()) &&
      !selectedTags.includes(value),
  );
  const canCreateTag =
    inputValue !== "" &&
    !filteredTags.some(
      (value) => value.toLowerCase() === inputValue.toLowerCase(),
    );

  const handlePopoverChange = (open: boolean) => {
    if (open) {
      capture("tag:modal_open");
    }
    if (!open && selectedTags !== tags) {
      setInputValue("");
      mutateTags(selectedTags);
    }
  };

  const tagEditor = (
    <>
      <Label className="text-base capitalize">{itemName} Tags</Label>
      <Command
        shouldFilter={false} // we do not use cmdk's filter feature as it does not support virtualization for large lists
      >
        <TagInput
          value={inputValue}
          onValueChange={setInputValue}
          selectedTags={selectedTags}
          setSelectedTags={setSelectedTags}
          allowTagRemoval={allowTagRemoval}
        />
        <CommandList>
          <CommandGroup
            heading={filteredTags.length > 0 ? "Available Tags" : ""}
            className={cn(
              "mt-2 max-h-52 overflow-auto text-sm font-bold *:[[cmdk-group-heading]]:mb-2",
              filteredTags.length > 0 && "mb-2",
            )}
          >
            {filteredTags.slice(0, 20).map((value: string) => (
              <TagCommandItem
                key={value}
                value={value}
                selectedTags={selectedTags}
                setSelectedTags={setSelectedTags}
              />
            ))}
          </CommandGroup>
          {canCreateTag && (
            <CommandItem
              key={inputValue}
              value={inputValue.trim()}
              className="text-muted-foreground hover:bg-secondary/80 flex min-h-8 cursor-pointer items-center rounded-sm px-3 py-1 text-sm"
              onSelect={handleItemCreate}
            >
              Create new tag: &quot;{inputValue.trim()}&quot;
            </CommandItem>
          )}
        </CommandList>
      </Command>
    </>
  );

  const stopTableCellEvent = (event: React.SyntheticEvent) => {
    if (isTableCell) {
      event.stopPropagation();
    }
  };

  if (!hasAccess) {
    return (
      <div className={cn("flex gap-x-1 gap-y-1", !isTableCell && "flex-wrap")}>
        <TagList selectedTags={selectedTags} isLoading={isLoading} viewOnly />
      </div>
    );
  }

  return (
    <PopoverController
      align={alignPopover ?? "center"}
      contentClassName="w-72 space-y-2"
      disabled={false}
      modal={false}
      onOpenChange={handlePopoverChange}
      renderContent={() => (
        <div onClick={stopTableCellEvent} onKeyDown={stopTableCellEvent}>
          {tagEditor}
        </div>
      )}
    >
      {({ Trigger }) =>
        renderAddTagTrigger ? (
          <div className="flex cursor-pointer items-start gap-1">
            {renderAddTagTrigger({ Trigger })}
            {selectedTags.length > 0 && (
              <div className="flex flex-1 flex-wrap gap-1">
                <TagList selectedTags={selectedTags} isLoading={isLoading} />
              </div>
            )}
          </div>
        ) : (
          <Trigger className="select-none" asChild>
            <div
              className={cn(
                "flex gap-x-1 gap-y-1",
                !isTableCell && "flex-wrap",
              )}
              onClick={stopTableCellEvent}
            >
              <TagList selectedTags={selectedTags} isLoading={isLoading} />
            </div>
          </Trigger>
        )
      }
    </PopoverController>
  );
};

export default TagManager;
