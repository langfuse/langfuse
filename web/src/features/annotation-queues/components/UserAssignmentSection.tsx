import { type RouterOutputs } from "@/src/utils/api";
import { MoreHorizontal, X } from "@langfuse/icons";
import { Button } from "@/src/components/ui/button";
import { ControlledMultiSelectTagInput } from "@/src/components/design-system/fields/ControlledMultiSelectTagInput/ControlledMultiSelectTagInput";
import { Button as DesignSystemButton } from "@/src/components/design-system/Button/Button";
import { useRef, useState } from "react";

interface UserAssignmentSectionProps {
  selectedUserIds: string[];
  onChange: (userIds: string[]) => void;
  users: RouterOutputs["members"]["byProjectId"]["users"];
  assignedUsers: RouterOutputs["annotationQueueAssignments"]["byQueueId"]["assignments"];
  totalAssignedUsers: number;
  /** The assigned count is still loading or failed to load, so 0 isn't "no one" yet. */
  isAssignedCountPending?: boolean;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  searchResults: RouterOutputs["members"]["byProjectId"]["users"];
  isLoading: boolean;
  hasMoreResults: boolean;
  canWrite: boolean;
  isRemoving: boolean;
  onRemove: (userId: string) => void;
  /** Opens the invite dialog; set only for someone who may invite. */
  onInvite?: (opener: HTMLElement) => void;
}

export const UserAssignmentSection = ({
  selectedUserIds,
  onChange,
  users,
  assignedUsers,
  totalAssignedUsers,
  isAssignedCountPending = false,
  searchQuery,
  onSearchChange,
  searchResults,
  isLoading,
  hasMoreResults,
  canWrite,
  isRemoving,
  onRemove,
  onInvite,
}: UserAssignmentSectionProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const selectedUsers = selectedUserIds.map((id) => {
    const user = users.find((user) => user.id === id);
    return { value: id, label: user?.name || user?.email || id };
  });

  const hasMoreAssignedUsers = totalAssignedUsers > assignedUsers.length;
  // Picked but not saved still counts, so the line doesn't say "no one" beside a chosen reviewer.
  const hasNoReviewers =
    !isAssignedCountPending &&
    totalAssignedUsers === 0 &&
    selectedUserIds.length === 0;

  return (
    <div className="space-y-4" ref={containerRef}>
      <ControlledMultiSelectTagInput
        aria-label="Users to assign"
        value={selectedUsers}
        onValueChange={(selection) =>
          onChange(selection.map(({ value }) => value))
        }
        search={{
          value: searchQuery,
          onValueChange: onSearchChange,
          placeholder: "Search users to add...",
        }}
        options={searchResults
          .filter((user) => !selectedUserIds.includes(user.id))
          .map((user) => ({
            value: user.id,
            label: user.name || user.email,
            secondaryLabel: user.name ? user.email : undefined,
          }))}
        loading={isLoading ? { message: "Loading users..." } : undefined}
        disabled={!canWrite}
        placeholder="Search users to add..."
        emptyMessage="No users found."
        openState={{
          open: pickerOpen,
          onOpenChange: (open) => {
            setPickerOpen(open);
            if (open) {
              setTimeout(() => {
                containerRef.current?.scrollIntoView({
                  behavior: "smooth",
                  block: "center",
                });
              }, 100);
            }
          },
        }}
      />
      {hasMoreResults && !isLoading && (
        <p className="text-muted-foreground text-xs">
          More results available, refine your search.
        </p>
      )}

      {/* One invite line at a time: before anyone is assigned, then for whoever is missing. */}
      {onInvite && (
        <div className="text-muted-foreground flex flex-wrap items-center gap-x-1 text-xs">
          <span>
            {hasNoReviewers
              ? "No one assigned yet."
              : "Only project members can be assigned. Missing someone?"}
          </span>
          <DesignSystemButton
            type="button"
            variant="text"
            size="sm"
            text={
              hasNoReviewers
                ? "Invite teammates to review this queue"
                : "Invite teammates"
            }
            onClick={(event) => onInvite(event.currentTarget)}
          />
        </div>
      )}

      {/* Assigned Users Section */}
      {totalAssignedUsers > 0 && (
        <div className="space-y-2">
          <h4 className="text-muted-foreground text-sm">
            Assigned to ({totalAssignedUsers})
          </h4>
          <div className="bg-background max-h-32 overflow-y-auto rounded-md border">
            {assignedUsers.map((user, index) => {
              const userName = user.name || "Unnamed User";

              return (
                <div key={user.id}>
                  <div className="flex items-center justify-between gap-3 px-3 py-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-3">
                        <p
                          className="truncate text-xs font-bold"
                          title={userName}
                        >
                          {userName}
                        </p>
                        <p
                          className="text-muted-foreground truncate text-xs"
                          title={user.email ?? undefined}
                        >
                          {user.email}
                        </p>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      disabled={!canWrite || isRemoving}
                      onClick={() => onRemove(user.id)}
                    >
                      <X size="base" color="default" />
                    </Button>
                  </div>
                  {(index < assignedUsers.length - 1 ||
                    hasMoreAssignedUsers) && (
                    <div className="border-border/50 border-b" />
                  )}
                </div>
              );
            })}
            {hasMoreAssignedUsers && (
              <div className="text-muted-foreground flex items-center gap-3 px-3 py-2">
                <MoreHorizontal size="base" />
                <div className="min-w-0 flex-1">
                  <p className="text-xs italic">
                    {totalAssignedUsers - assignedUsers.length} more assigned
                    users
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
