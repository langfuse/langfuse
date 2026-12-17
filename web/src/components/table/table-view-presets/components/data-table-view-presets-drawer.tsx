/* eslint-disable @repo/no-length-as-boolean */
/* eslint-disable no-nested-ternary, @repo/component-file-structure, @typescript-eslint/no-deprecated -- Legacy UI usage retained during migration to design-system components. */
import { Button } from "@/src/components/ui/button";
import {
  Check,
  X,
  Plus,
  Link,
  MoreVertical,
  Pen,
  Lock,
  TrashIcon,
} from "@langfuse/icons";
import { Badge } from "@/src/components/design-system/Badge/Badge";
import { FormError } from "@/src/components/design-system/FormError/FormError";
import { LangfuseIcon } from "@/src/components/design-system/LangfuseIcon/LangfuseIcon";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip";
import {
  DrawerTrigger,
  DrawerContent,
  DrawerHeader,
  DrawerTitle,
  Drawer,
  DrawerClose,
} from "@/src/components/ui/drawer";
import { Separator } from "@/src/components/ui/separator";
import { useViewData } from "@/src/components/table/table-view-presets/hooks/useViewData";
import {
  Command,
  CommandInput,
  CommandList,
  CommandEmpty,
  CommandGroup,
  CommandItem,
} from "@/src/components/ui/command";
import { useViewMutations } from "@/src/components/table/table-view-presets/hooks/useViewMutations";
import { cn } from "@/src/utils/tailwind";
import { Avatar } from "@/src/components/design-system/Avatar/Avatar";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogBody,
} from "@/src/components/ui/dialog";
import { Input } from "@/src/components/ui/input";
import {
  type VisibilityState,
  type ColumnOrderState,
} from "@tanstack/react-table";
import {
  type OrderByState,
  type FilterState,
  type TableViewPresetTableName,
  type TableViewPresetState,
  buildCurrentPageSavedViewPermalink,
  tableViewPresetPermalinkUsesCurrentPath,
} from "@langfuse/shared";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { ControlledDropdownMenu } from "@/src/components/design-system/ControlledDropdownMenu/ControlledDropdownMenu";
import { ConfirmationDialogController } from "@/src/components/design-system/ConfirmationDialogController/ConfirmationDialogController";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";
import { api, reportNonTrpcError } from "@/src/utils/api";
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/src/components/ui/form";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { z } from "zod";
import { useCopyToClipboard } from "@/src/hooks/useCopyToClipboard.pure";
import { formatActionError } from "@/src/features/rbac/fns/formatActionError";
import { useUniqueNameValidation } from "@/src/hooks/useUniqueNameValidation";
import { usePostHogClientCapture } from "@/src/features/posthog-analytics/usePostHogClientCapture";
import { useHasProjectAccess } from "@/src/features/rbac/utils/checkProjectAccess";
import { useDefaultViewMutations } from "../hooks/useDefaultViewMutations";
import { summarizeTableViewPreset } from "../lib/viewPreview";
import { TableViewPresetsButton } from "./TableViewPresetsButton";

/**
 * Prefix for system preset IDs. These are page-specific presets defined in code
 * (not stored in DB). Using this prefix prevents DB lookups and allows special handling.
 * Convention: `__langfuse_{preset_name}__`
 */
const SYSTEM_PRESET_ID_PREFIX = "__langfuse_";

/** Check if a view ID is a system preset (defined in code, not stored in DB) */
export const isSystemPresetId = (id: string | undefined | null): boolean =>
  !!id?.startsWith(SYSTEM_PRESET_ID_PREFIX);

interface SystemPreset {
  id: string;
  name: string;
  isSystem: true;
}

const SYSTEM_PRESETS: { DEFAULT: SystemPreset } = {
  DEFAULT: {
    id: "__langfuse_default__",
    name: "My view (default)",
    isSystem: true,
  },
};

export interface SystemFilterPreset {
  id: string;
  name: string;
  description?: string;
  filters: FilterState;
}

interface TableViewPresetsDrawerContentProps {
  viewConfig: {
    tableName: TableViewPresetTableName;
    projectId: string;
    controllers: {
      selectedViewId: string | null;
      /** The view whose full state was actually applied this session (null on a
       * shared-link visit where the view is intentionally not applied). */
      appliedViewId: string | null;
      viewUpdateTarget?: {
        viewId: string;
        columnsApplied: boolean;
      } | null;
      handleSetViewId: (viewId: string | null) => void;
      applyViewState: (
        viewData: TableViewPresetState,
        meta?: {
          trigger: "select" | "permalink" | "default" | "system_preset";
          viewId?: string | null;
        },
      ) => void;
    };
  };
  currentState: {
    orderBy: OrderByState;
    filters: FilterState;
    columnOrder: ColumnOrderState;
    columnVisibility: VisibilityState;
    searchQuery: string;
  };
  /** Page-specific system filter presets (e.g. "Last Generation in Trace") */
  systemFilterPresets?: SystemFilterPreset[];
}

interface TableViewPresetsDrawerProps extends TableViewPresetsDrawerContentProps {
  /** Optional DOM id on the trigger button so other UI can open the drawer. */
  triggerId?: string;
}

type TableViewPresetsDrawerRootProps = {
  tableName: TableViewPresetTableName;
  children: ReactNode;
} & (
  | { open?: never; onOpenChange?: never }
  | { open: boolean; onOpenChange: (open: boolean) => void }
);

const useTableViewPresetsDrawerData = ({
  tableName,
  projectId,
}: {
  tableName: TableViewPresetTableName;
  projectId: string;
}) => {
  const { TableViewPresetsList } = useViewData({ tableName, projectId });
  const { data: defaultAssignments } =
    api.TableViewPresets.getDefaultAssignments.useQuery(
      { projectId, viewName: tableName },
      { enabled: !!projectId },
    );

  return { TableViewPresetsList, defaultAssignments };
};

function formatOrderBy(orderBy?: OrderByState) {
  return orderBy?.column ? `${orderBy.column} ${orderBy.order}` : "none";
}

function buildSystemFilterPresetState(
  preset: SystemFilterPreset,
): TableViewPresetState {
  return {
    filters: preset.filters,
    columnOrder: [],
    columnVisibility: {},
    orderBy: null,
    searchQuery: "",
  };
}

type TableViewPresetsDrawerContextValue = {
  generation: number;
  generationRef: RefObject<number>;
  isOpenRef: RefObject<boolean>;
};

const DEFAULT_DRAWER_GENERATION_REF: RefObject<number> = { current: 0 };
const DEFAULT_DRAWER_OPEN_REF: RefObject<boolean> = { current: false };

const TableViewPresetsDrawerContext =
  createContext<TableViewPresetsDrawerContextValue>({
    generation: 0,
    generationRef: DEFAULT_DRAWER_GENERATION_REF,
    isOpenRef: DEFAULT_DRAWER_OPEN_REF,
  });

export function TableViewPresetsDrawerRoot({
  tableName,
  onOpenChange,
  children,
  ...props
}: TableViewPresetsDrawerRootProps) {
  const capture = usePostHogClientCapture();
  const [drawerGeneration, setDrawerGeneration] = useState(0);
  const [uncontrolledOpen, setUncontrolledOpen] = useState(false);
  const isDrawerOpen = props.open ?? uncontrolledOpen;
  const isDrawerOpenRef = useRef(isDrawerOpen);
  const drawerGenerationRef = useRef(drawerGeneration);
  const wasDrawerOpenRef = useRef(isDrawerOpen);

  useEffect(() => {
    if (wasDrawerOpenRef.current && !isDrawerOpen) {
      drawerGenerationRef.current += 1;
    }
    wasDrawerOpenRef.current = isDrawerOpen;
    isDrawerOpenRef.current = isDrawerOpen;
    return () => {
      isDrawerOpenRef.current = false;
    };
  }, [isDrawerOpen]);

  const drawerContextValue = useMemo(
    () => ({
      generation: drawerGeneration,
      generationRef: drawerGenerationRef,
      isOpenRef: isDrawerOpenRef,
    }),
    [drawerGeneration],
  );

  return (
    <TableViewPresetsDrawerContext.Provider value={drawerContextValue}>
      <Drawer
        {...props}
        forceDirection="responsive-left"
        onOpenChange={(open) => {
          isDrawerOpenRef.current = open;
          if (props.open === undefined) {
            setUncontrolledOpen(open);
          }
          if (!open) {
            wasDrawerOpenRef.current = false;
            drawerGenerationRef.current += 1;
            setDrawerGeneration((generation) => generation + 1);
          }
          onOpenChange?.(open);
          capture(
            open ? "saved_views:drawer_open" : "saved_views:drawer_close",
            {
              tableName,
            },
          );
        }}
      >
        {children}
      </Drawer>
    </TableViewPresetsDrawerContext.Provider>
  );
}

export function TableViewPresetsDrawer({
  viewConfig,
  currentState,
  systemFilterPresets,
  triggerId,
}: TableViewPresetsDrawerProps) {
  const { tableName, projectId, controllers } = viewConfig;
  const { TableViewPresetsList, defaultAssignments } =
    useTableViewPresetsDrawerData({ tableName, projectId });
  const drawerPresetCount =
    TableViewPresetsList?.filter(
      (view) =>
        !view.category ||
        !view.isSystem ||
        view.id === defaultAssignments?.userDefaultViewId ||
        view.id === defaultAssignments?.projectDefaultViewId,
    ).length ?? 0;
  const selectedView =
    TableViewPresetsList?.find(
      // Categorized presets show their selection in the pattern controls.
      (view) => view.id === controllers.selectedViewId && !view.category,
    ) ??
    systemFilterPresets?.find((view) => view.id === controllers.selectedViewId);

  return (
    <TableViewPresetsDrawerRoot tableName={tableName}>
      <DrawerTrigger asChild>
        <TableViewPresetsButton
          id={triggerId}
          count={drawerPresetCount}
          selectedView={
            selectedView
              ? {
                  name: selectedView.name,
                  defaultLabel:
                    selectedView.id === defaultAssignments?.userDefaultViewId
                      ? "Your default"
                      : selectedView.id ===
                          defaultAssignments?.projectDefaultViewId
                        ? "Project default"
                        : null,
                }
              : null
          }
        />
      </DrawerTrigger>
      <TableViewPresetsDrawerContentBody
        viewConfig={viewConfig}
        currentState={currentState}
        systemFilterPresets={systemFilterPresets}
        TableViewPresetsList={TableViewPresetsList}
        defaultAssignments={defaultAssignments}
      />
    </TableViewPresetsDrawerRoot>
  );
}

export function TableViewPresetsDrawerContent({
  viewConfig,
  currentState,
  systemFilterPresets,
}: TableViewPresetsDrawerContentProps) {
  const { tableName, projectId } = viewConfig;
  const { TableViewPresetsList, defaultAssignments } =
    useTableViewPresetsDrawerData({ tableName, projectId });

  return (
    <TableViewPresetsDrawerContentBody
      viewConfig={viewConfig}
      currentState={currentState}
      systemFilterPresets={systemFilterPresets}
      TableViewPresetsList={TableViewPresetsList}
      defaultAssignments={defaultAssignments}
    />
  );
}

function TableViewPresetsDrawerContentBody({
  viewConfig,
  currentState,
  systemFilterPresets,
  TableViewPresetsList,
  defaultAssignments,
}: TableViewPresetsDrawerContentProps &
  ReturnType<typeof useTableViewPresetsDrawerData>) {
  const [searchQuery, setSearchQueryLocal] = useState("");
  const {
    generation: drawerGeneration,
    generationRef: drawerGenerationRef,
    isOpenRef: isDrawerOpenRef,
  } = useContext(TableViewPresetsDrawerContext);
  const [drawerErrorState, setDrawerErrorState] = useState<{
    message: string;
    generation: number;
  } | null>(null);
  const drawerError =
    drawerErrorState && drawerErrorState.generation === drawerGeneration
      ? drawerErrorState.message
      : null;
  const setDrawerError = useCallback(
    (message: string | null) =>
      setDrawerErrorState(
        message ? { message, generation: drawerGeneration } : null,
      ),
    [drawerGeneration],
  );
  const [createError, setCreateError] = useState<string | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [copiedViewId, setCopiedViewId] = useState<string | null>(null);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const isMountedRef = useRef(true);
  const isCreateDialogOpenRef = useRef(false);
  const createDialogSessionRef = useRef(0);
  const pendingCreateSessionRef = useRef(0);
  const isRenameDialogOpenRef = useRef(false);
  const renameDialogSessionRef = useRef(0);
  const pendingRenameSessionRef = useRef(0);
  const pendingUpdateGenerationRef = useRef(0);
  const pendingPermalinkGenerationRef = useRef(0);
  const pendingDefaultGenerationRef = useRef(0);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      isRenameDialogOpenRef.current = false;
    };
  }, []);

  useEffect(() => {
    isCreateDialogOpenRef.current = isCreateDialogOpen;
    return () => {
      isCreateDialogOpenRef.current = false;
    };
  }, [isCreateDialogOpen]);

  const { copy: copyToClipboard, isCopied: isPermalinkRecentlyCopied } =
    useCopyToClipboard({ successDuration: 1500 });
  const { tableName, projectId, controllers } = viewConfig;
  const {
    handleSetViewId,
    applyViewState,
    selectedViewId,
    appliedViewId,
    viewUpdateTarget,
  } = controllers;
  const updateViewId = selectedViewId ?? viewUpdateTarget?.viewId;
  const {
    createMutation,
    updateConfigMutation,
    updateNameMutation,
    deleteMutation,
    generatePermalinkMutation,
  } = useViewMutations({
    handleSetViewId,
    applyViewState,
    onError: (error, action) => {
      if (action === "create") {
        const isInlineVisible =
          isCreateDialogOpenRef.current &&
          pendingCreateSessionRef.current === createDialogSessionRef.current;
        if (!isInlineVisible) return false;
        setCreateError(
          formatActionError(error, "Couldn't save view. Try again."),
        );
        return true;
      }
      if (action === "rename") {
        const isInlineVisible =
          isRenameDialogOpenRef.current &&
          pendingRenameSessionRef.current === renameDialogSessionRef.current;
        if (!isInlineVisible) return false;
        setRenameError(
          formatActionError(error, "Couldn't rename view. Try again."),
        );
        return true;
      }
      if (action === "update") {
        const isInlineVisible =
          isDrawerOpenRef.current &&
          pendingUpdateGenerationRef.current === drawerGenerationRef.current;
        if (!isInlineVisible) return false;
        setDrawerError(
          formatActionError(error, "Couldn't update view. Try again."),
        );
        return true;
      }
      if (action === "permalink") {
        const isInlineVisible =
          isDrawerOpenRef.current &&
          pendingPermalinkGenerationRef.current === drawerGenerationRef.current;
        if (!isInlineVisible) return false;
        setDrawerError(
          formatActionError(error, "Couldn't generate permalink. Try again."),
        );
        return true;
      }
      if (action === "delete") {
        return isMountedRef.current;
      }
      return false;
    },
  });
  const capture = usePostHogClientCapture();

  const form = useForm({
    resolver: zodResolver(z.object({ name: z.string().min(1) })),
    defaultValues: {
      name: "",
    },
  });

  const hasWriteAccess = useHasProjectAccess({
    projectId,
    scope: "TableViewPresets:CUD",
  });

  const { setViewAsDefault, clearViewDefault, isSettingDefault } =
    useDefaultViewMutations({
      tableName,
      projectId,
      onError: (error, action) => {
        const isInlineVisible =
          isDrawerOpenRef.current &&
          pendingDefaultGenerationRef.current === drawerGenerationRef.current;
        if (!isInlineVisible) return false;
        setDrawerError(
          formatActionError(
            error,
            action === "set"
              ? "Couldn't set default view. Try again."
              : "Couldn't clear default view. Try again.",
          ),
        );
        return true;
      },
    });

  const [dropdownId, setDropdownId] = useState<string | null>(null);
  const [activeDropdownItem, setActiveDropdownItem] = useState<{
    viewId: string;
    itemId: string;
  } | null>(null);

  const allViewNames = useMemo(
    () => TableViewPresetsList?.map((view) => ({ value: view.name })) ?? [],
    [TableViewPresetsList],
  );

  // Categorized system presets are surfaced by the category chip row beneath
  // the search bar, so they are excluded from the drawer list to avoid showing
  // the same preset in two places. Name lookups and uniqueness checks above
  // still use the full list. Two exceptions stay in the drawer:
  // - a categorized USER view (the name-dedup lets a same-named user view
  //   displace a system preset into the chips) — a personal view must never
  //   vanish from "My Views", it is its only management surface (rename,
  //   delete, defaults, permalink);
  // - a categorized system preset that IS the current user/project default
  //   (assignable pre-chips; the row still exists in default_views) — this
  //   row is the only place carrying the default badge and the "Remove as
  //   my/project default" menu, so hiding it would leave the assignment
  //   auto-applying on every load with no UI to inspect or clear it. Once
  //   the default is removed, the row leaves the drawer again.
  const drawerPresetList = useMemo(
    () =>
      TableViewPresetsList?.filter(
        (view) =>
          !view.category ||
          !view.isSystem ||
          view.id === defaultAssignments?.userDefaultViewId ||
          view.id === defaultAssignments?.projectDefaultViewId,
      ),
    [TableViewPresetsList, defaultAssignments],
  );

  useUniqueNameValidation({
    currentName: form.watch("name"),
    allNames: allViewNames,
    form,
    errorMessage: "View name already exists.",
    whitelistedName: form.formState.defaultValues?.name,
  });

  const handleSelectView = (view: TableViewPresetState & { id: string }) => {
    setDrawerError(null);
    capture("saved_views:view_selected", {
      tableName,
      viewId: view.id,
    });

    handleSetViewId(view.id);
    applyViewState(view, { trigger: "select", viewId: view.id });
  };

  const handleSelectSystemFilterPreset = useCallback(
    (preset: SystemFilterPreset) => {
      setDrawerError(null);
      capture("saved_views:system_preset_selected", {
        tableName,
        presetId: preset.id,
      });
      handleSetViewId(preset.id);
      applyViewState(buildSystemFilterPresetState(preset), {
        trigger: "system_preset",
        viewId: preset.id,
      });
    },
    [capture, tableName, handleSetViewId, applyViewState, setDrawerError],
  );

  const handleCreateView = async (createdView: { name: string }) => {
    setCreateError(null);
    const requestSession = createDialogSessionRef.current;
    pendingCreateSessionRef.current = requestSession;
    capture("saved_views:create", {
      tableName,
    });

    try {
      await createMutation.mutateAsync({
        name: createdView.name,
        tableName,
        projectId,
        orderBy: currentState.orderBy,
        filters: currentState.filters,
        columnOrder: currentState.columnOrder,
        columnVisibility: currentState.columnVisibility,
        searchQuery: currentState.searchQuery,
      });
      if (
        isCreateDialogOpenRef.current &&
        createDialogSessionRef.current === requestSession
      ) {
        isCreateDialogOpenRef.current = false;
        createDialogSessionRef.current += 1;
        setIsCreateDialogOpen(false);
      }
    } catch (error) {
      reportNonTrpcError(error, "saved_views");
    }
  };

  const handleUpdateViewConfig = (updatedView: {
    id: string;
    name: string;
  }) => {
    setDrawerError(null);
    pendingUpdateGenerationRef.current = drawerGenerationRef.current;
    capture("saved_views:update_config", {
      tableName,
      viewId: updatedView.id,
    });

    // Column order/visibility are the visitor's per-table localStorage, which
    // only reflects this view when the view was actually applied this session.
    // On a shared-link visit the view is intentionally not applied, so
    // `currentState`'s columns are the visitor's own unrelated layout — sending
    // them would silently overwrite the saved view's columns. In that case keep
    // the view's stored column layout instead (LFE-10486). Filters/sort/search
    // always come from the live state, since updating those to what the visitor
    // currently sees is exactly the intent.
    const viewWasApplied =
      appliedViewId === updatedView.id ||
      (viewUpdateTarget?.viewId === updatedView.id &&
        viewUpdateTarget.columnsApplied);
    const storedView = TableViewPresetsList?.find(
      (view) => view.id === updatedView.id,
    );
    const columnOrder =
      viewWasApplied || !storedView
        ? currentState.columnOrder
        : storedView.columnOrder;
    const columnVisibility =
      viewWasApplied || !storedView
        ? currentState.columnVisibility
        : storedView.columnVisibility;

    updateConfigMutation.mutate({
      projectId,
      name: updatedView.name,
      id: updatedView.id,
      tableName,
      orderBy: currentState.orderBy,
      filters: currentState.filters,
      columnOrder,
      columnVisibility,
      searchQuery: currentState.searchQuery,
    });
  };

  const handleUpdateViewName = async (updatedView: {
    id: string;
    name: string;
  }) => {
    setRenameError(null);
    const requestSession = renameDialogSessionRef.current;
    pendingRenameSessionRef.current = requestSession;
    capture("saved_views:update_name", {
      tableName,
      viewId: updatedView.id,
    });

    try {
      await updateNameMutation.mutateAsync({
        id: updatedView.id,
        name: updatedView.name,
        tableName,
        projectId,
      });
      return (
        isRenameDialogOpenRef.current &&
        renameDialogSessionRef.current === requestSession
      );
    } catch (error) {
      reportNonTrpcError(error, "saved_views");
      return false;
    }
  };

  const handleDeleteView = async (viewId: string) => {
    capture("saved_views:delete", {
      tableName,
      viewId,
    });

    try {
      await deleteMutation.mutateAsync({
        projectId,
        tableViewPresetsId: viewId,
      });
    } catch (error) {
      reportNonTrpcError(error, "saved_views");
      throw error;
    }
  };

  const copyPermalink = async (viewId: string, href: string) => {
    setDrawerError(null);
    try {
      await copyToClipboard(href);
      setCopiedViewId(viewId);
    } catch {
      setDrawerError(
        "Couldn't copy permalink to clipboard. Copy the page URL manually.",
      );
    }
  };

  const handleGeneratePermalink = async (viewId: string) => {
    setDrawerError(null);
    capture("saved_views:permalink_generate", {
      tableName,
      viewId,
    });

    // For the view that is currently active, the page URL already encodes the
    // applied filters, sort and search — the URL is the source of truth. Share
    // it verbatim so in-view edits travel with the link. A server-built
    // `?viewId=…` permalink points at the saved view's stored state and would
    // silently drop those edits, which is the recipient-gets-stale-filters bug
    // (LFE-10486). Non-active views still get a clean link to the saved view.
    if (
      viewId === selectedViewId &&
      typeof window !== "undefined" &&
      window.location?.href
    ) {
      await copyPermalink(viewId, window.location.href);
      return;
    }

    // Session detail (and any future resource-scoped table) cannot be
    // expressed as `/project/:id/<table>?viewId=…` — the session id lives
    // in the path. Build that on the client instead of hitting the server,
    // which would 400 (and previously 500'd as a generic Error).
    if (
      tableViewPresetPermalinkUsesCurrentPath(tableName) &&
      typeof window !== "undefined" &&
      window.location?.origin &&
      window.location?.pathname
    ) {
      await copyPermalink(
        viewId,
        buildCurrentPageSavedViewPermalink({
          origin: window.location.origin,
          pathname: window.location.pathname,
          viewId,
        }),
      );
      return;
    }

    if (typeof window !== "undefined" && window.location?.origin) {
      pendingPermalinkGenerationRef.current = drawerGenerationRef.current;
      try {
        const permalink = await generatePermalinkMutation.mutateAsync({
          viewId,
          projectId,
          tableName,
          baseUrl: window.location.origin,
        });
        await copyPermalink(viewId, permalink);
      } catch (error) {
        reportNonTrpcError(error, "saved_views");
      }
    } else {
      setDrawerError("Couldn't generate permalink. Try again.");
    }
  };

  const renderDrawer = ({
    openDialog: openRenameDialog,
  }: {
    openDialog: (viewId: string) => void;
  }) => (
    <>
      <DrawerContent overlayClassName="bg-primary/10">
        <div className="mx-auto w-full">
          <DrawerHeader className="bg-modal flex flex-row items-center justify-between rounded-sm px-3 py-1.5">
            <DrawerTitle className="flex flex-row items-center gap-1">
              Views{" "}
              <a
                href="https://github.com/orgs/langfuse/discussions/4657"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center"
                title="Saving table view presets is currently in beta. Click here to provide feedback!"
              ></a>
            </DrawerTitle>
            <DrawerClose asChild>
              <Button variant="outline" size="icon">
                <X size="base" color="default" />
              </Button>
            </DrawerClose>
          </DrawerHeader>
          <Separator />

          <div className={drawerError ? "px-3 pt-2" : undefined}>
            <FormError message={drawerError} announce />
          </div>

          <Command className="h-fit rounded-none border-none pb-1 shadow-none">
            <CommandInput
              placeholder="Search views..."
              value={searchQuery}
              onValueChange={setSearchQueryLocal}
              className="h-9 border-none focus:ring-0"
            />
            <CommandList className="max-h-[calc(100vh-150px)]">
              <CommandEmpty>No views found</CommandEmpty>
              <CommandGroup className="pb-0">
                {/* System Preset: Langfuse Default - hidden when page-specific presets exist */}
                {!systemFilterPresets?.length && (
                  <CommandItem
                    key={SYSTEM_PRESETS.DEFAULT.id}
                    onSelect={() => handleSetViewId(null)}
                    className={cn(
                      "hover:bg-muted/50 group mt-1 flex cursor-pointer items-center justify-between rounded-md p-2 transition-colors",
                      selectedViewId === null && "bg-muted",
                    )}
                    title="Reflects your current table settings without applying any saved custom table views"
                  >
                    <div className="flex flex-col">
                      <span className="text-muted-foreground text-sm">
                        {SYSTEM_PRESETS.DEFAULT.name}
                      </span>
                      <span className="text-muted-foreground w-fit pl-0 text-xs">
                        Your working view
                      </span>
                    </div>
                  </CommandItem>
                )}

                {/* Page-specific System Filter Presets */}
                {systemFilterPresets?.map((preset) => (
                  <CommandItem
                    key={preset.id}
                    onSelect={() => handleSelectSystemFilterPreset(preset)}
                    className={cn(
                      "hover:bg-muted/50 group mt-1 flex cursor-pointer items-center justify-between rounded-md p-2 transition-colors",
                      selectedViewId === preset.id && "bg-muted",
                    )}
                  >
                    <div className="flex flex-col">
                      <span className="flex items-center gap-1.5 text-sm">
                        <LangfuseIcon size={14} />
                        {preset.name}
                      </span>
                      {preset.description && (
                        <span className="text-muted-foreground w-fit pl-0 text-xs">
                          {preset.description}
                        </span>
                      )}
                    </div>
                  </CommandItem>
                ))}

                {/* Separator between system and user presets */}
                {systemFilterPresets?.length && drawerPresetList?.length ? (
                  <Separator className="my-2" />
                ) : null}

                {/* User Presets */}
                {drawerPresetList?.map((view) => {
                  const isUserDefault =
                    defaultAssignments?.userDefaultViewId === view.id;
                  const isProjectDefault =
                    defaultAssignments?.projectDefaultViewId === view.id;
                  const isSystemView = view.isSystem === true;
                  const isPermalinkCopied =
                    isPermalinkRecentlyCopied && copiedViewId === view.id;
                  const previewText = summarizeTableViewPreset(view);

                  return (
                    <CommandItem
                      key={view.id}
                      onSelect={() => handleSelectView(view)}
                      className={cn(
                        "hover:bg-muted/50 group mt-1 flex cursor-pointer items-center justify-between rounded-md p-2 transition-colors",
                        selectedViewId === view.id && "bg-muted",
                      )}
                    >
                      <div className="flex min-w-0 flex-1 flex-col">
                        <div className="flex items-center gap-2">
                          <span
                            className={cn(
                              "text-sm",
                              isSystemView
                                ? "flex items-center gap-1.5"
                                : "truncate",
                            )}
                            title={view.name}
                          >
                            {isSystemView && <LangfuseIcon size={14} />}
                            {view.name}
                          </span>
                          {isUserDefault && <Badge text="Your default" />}
                          {isProjectDefault && <Badge text="Project default" />}
                        </div>
                        {isSystemView ? (
                          view.description ? (
                            <span className="text-muted-foreground w-fit pl-0 text-xs">
                              {view.description}
                            </span>
                          ) : null
                        ) : previewText ? (
                          <span
                            className="text-muted-foreground truncate text-xs"
                            title={previewText}
                          >
                            {previewText}
                          </span>
                        ) : null}
                        {!isSystemView && view.id === updateViewId && (
                          <Button
                            variant="ghost"
                            size="xs"
                            className={cn(
                              "w-fit pl-0 text-xs",
                              hasWriteAccess
                                ? "text-primary-accent"
                                : "text-muted-foreground",
                            )}
                            onClick={(e) => {
                              e.stopPropagation();
                              handleUpdateViewConfig({
                                id: view.id,
                                name: view.name,
                              });
                            }}
                            disabled={!hasWriteAccess}
                          >
                            Update view with current filters
                          </Button>
                        )}
                      </div>
                      <div className="flex flex-row gap-1">
                        <Tooltip
                          label={
                            isPermalinkCopied ? "Copied" : "Copy permalink"
                          }
                        >
                          {({ getTriggerProps }) => (
                            <Button
                              {...getTriggerProps({
                                onClick: (e) => {
                                  e.stopPropagation();
                                  handleGeneratePermalink(view.id);
                                },
                                onKeyDown: (event) => {
                                  if (
                                    event.key === "Enter" ||
                                    event.key === " "
                                  ) {
                                    event.stopPropagation();
                                  }
                                },
                              })}
                              aria-label={
                                isPermalinkCopied
                                  ? "Permalink copied"
                                  : "Copy permalink"
                              }
                              variant="ghost"
                              size="icon"
                              className={cn(
                                "w-4 opacity-0 group-hover:opacity-100 focus-visible:opacity-100 peer-data-[state=open]:opacity-100",
                                isPermalinkCopied && "opacity-100",
                              )}
                            >
                              {isPermalinkCopied ? (
                                <Check size="base" color="default" />
                              ) : (
                                <Link size="base" color="default" />
                              )}
                            </Button>
                          )}
                        </Tooltip>
                        <ConfirmationDialogController
                          title="Delete view?"
                          text="This action cannot be undone. It removes all the data associated with this view. If this is the project default, it will be deleted for all users."
                          confirmLabel="Delete view"
                          variant="destructive"
                          disabled={!hasWriteAccess}
                          loading={deleteMutation.isPending}
                          error={
                            deleteMutation.error
                              ? formatActionError(
                                  deleteMutation.error,
                                  "Couldn't delete view. Try again.",
                                )
                              : undefined
                          }
                          onAfterDismiss={deleteMutation.reset}
                          onConfirm={() => handleDeleteView(view.id)}
                        >
                          {({ openDialog }) => {
                            const permissionDenied = hasWriteAccess
                              ? undefined
                              : {
                                  reason:
                                    "You don't have permission to manage this view.",
                                };
                            return (
                              <div onClick={(event) => event.stopPropagation()}>
                                <ControlledDropdownMenu
                                  ariaLabel="Saved view actions"
                                  activeItemId={
                                    activeDropdownItem?.viewId === view.id
                                      ? activeDropdownItem.itemId
                                      : null
                                  }
                                  onActiveItemChange={(itemId) =>
                                    setActiveDropdownItem((current) => {
                                      if (itemId) {
                                        return { viewId: view.id, itemId };
                                      }
                                      // Every view has its own menu; one that
                                      // reports "none" only clears its own.
                                      return current?.viewId === view.id
                                        ? null
                                        : current;
                                    })
                                  }
                                  open={dropdownId === view.id}
                                  onOpenChange={(open) => {
                                    if (open) {
                                      setDropdownId(view.id);
                                    } else {
                                      setDropdownId((current) =>
                                        current === view.id ? null : current,
                                      );
                                    }
                                  }}
                                  items={[
                                    ...(!isSystemView
                                      ? [
                                          {
                                            type: "item" as const,
                                            id: "rename",
                                            title: "Rename",
                                            icon: hasWriteAccess ? Pen : Lock,
                                            disabled: permissionDenied,
                                            onClick: () => {
                                              setRenameError(null);
                                              form.reset({ name: view.name });
                                              openRenameDialog(view.id);
                                              capture(
                                                "saved_views:update_form_open",
                                                { tableName, viewId: view.id },
                                              );
                                            },
                                          },
                                          {
                                            type: "separator" as const,
                                            id: "rename-separator",
                                          },
                                        ]
                                      : []),
                                    {
                                      type: "item",
                                      id: "user-default",
                                      title: isUserDefault
                                        ? "Remove as my default"
                                        : "Set as my default",
                                      disabled: isSettingDefault
                                        ? {
                                            reason:
                                              "A default is being updated.",
                                          }
                                        : undefined,
                                      onClick: () => {
                                        setDrawerError(null);
                                        pendingDefaultGenerationRef.current =
                                          drawerGenerationRef.current;
                                        if (isUserDefault) {
                                          clearViewDefault("user");
                                        } else {
                                          setViewAsDefault(view.id, "user");
                                        }
                                      },
                                    },
                                    {
                                      type: "item",
                                      id: "project-default",
                                      title: isProjectDefault
                                        ? "Remove as project default"
                                        : "Set as project default",
                                      icon: hasWriteAccess ? undefined : Lock,
                                      disabled:
                                        permissionDenied ??
                                        (isSettingDefault
                                          ? {
                                              reason:
                                                "A default is being updated.",
                                            }
                                          : undefined),
                                      onClick: () => {
                                        setDrawerError(null);
                                        pendingDefaultGenerationRef.current =
                                          drawerGenerationRef.current;
                                        if (isProjectDefault) {
                                          clearViewDefault("project");
                                        } else {
                                          setViewAsDefault(view.id, "project");
                                        }
                                      },
                                    },
                                    ...(!isSystemView
                                      ? [
                                          {
                                            type: "separator" as const,
                                            id: "delete-separator",
                                          },
                                          {
                                            type: "item" as const,
                                            id: "delete",
                                            title: "Delete",
                                            icon: hasWriteAccess
                                              ? TrashIcon
                                              : Lock,
                                            disabled: permissionDenied,
                                            onClick: () => {
                                              capture(
                                                "saved_views:delete_form_open",
                                                { tableName, viewId: view.id },
                                              );
                                              openDialog();
                                            },
                                          },
                                        ]
                                      : []),
                                  ]}
                                >
                                  {({ getTriggerProps }) => (
                                    <Button
                                      {...getTriggerProps({
                                        onKeyDown: (event) => {
                                          // Keep cmdk from applying the view when activating its actions button.
                                          if (
                                            event.key === "Enter" ||
                                            event.key === " "
                                          ) {
                                            event.stopPropagation();
                                          }
                                        },
                                      })}
                                      aria-label="Saved view actions"
                                      variant="ghost"
                                      size="icon"
                                      className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 aria-expanded:opacity-100"
                                    >
                                      <MoreVertical
                                        size="base"
                                        color="default"
                                      />
                                    </Button>
                                  )}
                                </ControlledDropdownMenu>
                              </div>
                            );
                          }}
                        </ConfirmationDialogController>
                        {!isSystemView && (
                          <div className="text-muted-foreground flex items-center text-xs">
                            <Avatar
                              size="sm"
                              src={view.createdByUser?.image ?? undefined}
                              displayName={
                                view.createdByUser?.name?.trim() ||
                                view.createdByUser?.email?.trim() ||
                                "User"
                              }
                              email={view.createdByUser?.email ?? undefined}
                            />
                          </div>
                        )}
                      </div>
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>

          <Separator />

          <div className="p-2">
            <DrawerClose asChild>
              <Button
                onClick={() => {
                  setCreateError(null);
                  form.reset({ name: "" });
                  isCreateDialogOpenRef.current = true;
                  setIsCreateDialogOpen(true);
                  capture("saved_views:create_form_open", { tableName });
                }}
                variant="ghost"
                className="w-full justify-start px-1"
              >
                <Plus size="base" color="default" __rawClassName="mr-2" />
                Create Custom View
              </Button>
            </DrawerClose>
          </div>
        </div>
      </DrawerContent>

      {/* Create View Dialog */}
      <Dialog
        open={isCreateDialogOpen}
        onOpenChange={(open) => {
          isCreateDialogOpenRef.current = open;
          setIsCreateDialogOpen(open);
          if (!open) {
            createDialogSessionRef.current += 1;
            setCreateError(null);
          }
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Save Current Table View</DialogTitle>
          </DialogHeader>
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(handleCreateView)}
              className="space-y-4"
            >
              <DialogBody>
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>View name</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />

                <div className="text-muted-foreground mt-4 text-sm">
                  <p>This will save the current:</p>
                  <ul className="mt-2 list-disc pl-5">
                    <li>
                      Column arrangement ({currentState.columnOrder.length}{" "}
                      columns)
                    </li>
                    <li>Filters ({currentState.filters.length} active)</li>
                    <li>
                      Sort order ({formatOrderBy(currentState.orderBy)}{" "}
                      criteria)
                    </li>
                    {currentState.searchQuery && <li>Search term</li>}
                  </ul>
                </div>

                <div className={createError ? "mt-3" : undefined}>
                  <FormError message={createError} announce />
                </div>
              </DialogBody>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    isCreateDialogOpenRef.current = false;
                    createDialogSessionRef.current += 1;
                    setCreateError(null);
                    setIsCreateDialogOpen(false);
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={
                    createMutation.isPending ||
                    !!form.formState.errors.name ||
                    !hasWriteAccess
                  }
                >
                  {!hasWriteAccess && (
                    <Lock size="base" __rawClassName="mr-2" />
                  )}
                  {createMutation.isPending ? "Saving..." : "Save View"}
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      </Dialog>
    </>
  );

  return (
    <DialogController<string>
      onDismiss={() => {
        isRenameDialogOpenRef.current = false;
        renameDialogSessionRef.current += 1;
        setRenameError(null);
      }}
      renderDialog={({ state: viewId, closeDialog }) => (
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Rename view</DialogTitle>
          </DialogHeader>
          <Form {...form}>
            <form
              onSubmit={form.handleSubmit(async ({ name }) => {
                const updated = await handleUpdateViewName({
                  id: viewId,
                  name,
                });
                if (updated) {
                  isRenameDialogOpenRef.current = false;
                  renameDialogSessionRef.current += 1;
                  closeDialog();
                }
              })}
            >
              <DialogBody>
                <FormField
                  control={form.control}
                  name="name"
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>View name</FormLabel>
                      <FormControl>
                        <Input {...field} />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <div className={renameError ? "mt-3" : undefined}>
                  <FormError message={renameError} announce />
                </div>
              </DialogBody>
              <DialogFooter>
                <Button
                  type="submit"
                  loading={updateNameMutation.isPending}
                  disabled={!hasWriteAccess || !!form.formState.errors.name}
                >
                  Save
                </Button>
              </DialogFooter>
            </form>
          </Form>
        </DialogContent>
      )}
    >
      {({ openDialog }) =>
        renderDrawer({
          openDialog: (viewId) => {
            isRenameDialogOpenRef.current = true;
            openDialog(viewId);
          },
        })
      }
    </DialogController>
  );
}
