/* eslint-disable @repo/no-length-as-boolean */
"use client";

import { clsx } from "clsx";
import {
  autoUpdate,
  flip,
  FloatingFocusManager,
  FloatingNode,
  FloatingPortal,
  FloatingTree,
  offset,
  safePolygon,
  shift,
  size,
  useClick,
  useDismiss,
  useFloating,
  useFloatingNodeId,
  useFloatingParentNodeId,
  useFloatingTree,
  useHover,
  useInteractions,
  useListNavigation,
  useRole,
  useTypeahead,
  type Placement,
} from "@floating-ui/react";
import { cva } from "class-variance-authority";
import { Check, Search, X, type IconComponent } from "@langfuse/icons";
import { DropdownIndicator } from "@/src/components/design-system/DropdownIndicator/DropdownIndicator.pure";
import Link from "next/link";
import * as React from "react";

import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { useScrollGradients } from "@/src/hooks/useScrollGradients.pure";
import { Badge } from "@/src/components/design-system/Badge/Badge.pure";
import { FeatureReleaseStatus } from "@/src/components/design-system/FeatureReleaseStatus/FeatureReleaseStatus.pure";
import { Checkbox } from "@/src/components/design-system/Checkbox/Checkbox.pure";
import { Tooltip } from "@/src/components/design-system/Tooltip/Tooltip.pure";

const menuVariants = cva(
  "bg-popover text-popover-foreground animate-in fade-in-0 zoom-in-95 min-w-32 max-w-[calc(100vw-1rem)] overflow-y-auto rounded-md border shadow-md outline-hidden",
  {
    variants: {
      width: {
        auto: "",
        wide: "w-72",
      },
    },
    defaultVariants: { width: "auto" },
  },
);

const menuBodyVariants = cva(
  "before:from-popover after:from-popover p-1 before:pointer-events-none before:sticky before:z-2 before:-mx-1 before:-mb-6 before:block before:h-6 before:bg-linear-to-b before:to-transparent before:content-[''] after:pointer-events-none after:sticky after:bottom-0 after:z-2 after:-mx-1 after:-mt-6 after:block after:h-6 after:bg-linear-to-t after:to-transparent after:content-['']",
  {
    variants: {
      showTopGradient: {
        true: "before:opacity-100",
        false: "before:opacity-0",
      },
      showBottomGradient: {
        true: "after:opacity-100",
        false: "after:opacity-0",
      },
      hasTitle: {
        true: "before:top-7.5",
        false: "before:top-0",
      },
      hasTitleLine: {
        true: "before:top-10.25",
        false: "",
      },
    },
  },
);

// Bottom scroll gradient lives on the footer; the body's would sit behind it.
const menuFooterVariants = cva(
  "bg-popover before:from-popover sticky bottom-0 z-2 border-t p-1 before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:mb-px before:h-6 before:bg-linear-to-t before:to-transparent before:content-['']",
  {
    variants: {
      showGradient: {
        true: "before:opacity-100",
        false: "before:opacity-0",
      },
    },
  },
);

const menuItemVariants = cva(
  "group/item focus:bg-accent data-[active]:bg-accent data-[disabled]:cursor-not-allowed data-[disabled]:opacity-50 relative flex w-full min-w-0 cursor-pointer items-center text-sm outline-hidden",
  {
    variants: {
      noCapture: { true: "ph-no-capture" },
      selected: { true: "bg-accent/50" },
      height: { default: "h-8", auto: "h-auto" },
      radius: { default: "rounded-sm", tile: "rounded-md" },
      variant: {
        default: "",
        destructive:
          "text-destructive focus:bg-destructive/10 data-[active]:bg-destructive/10",
      },
    },
    defaultVariants: {
      variant: "default",
      height: "default",
      radius: "default",
    },
  },
);

const itemIconTileVariants = cva(
  "bg-muted group-focus/item:bg-border group-data-[active]/item:bg-border mr-3 flex size-9 shrink-0 items-center justify-center rounded-md",
);

const primaryActionVariants = cva(
  "flex min-w-0 flex-1 cursor-pointer items-center pr-2",
  {
    variants: {
      inset: {
        default: "py-1.5 pl-2",
        described: "pt-1.5 pb-2 pl-2",
        tile: "py-2 pl-2",
      },
    },
    defaultVariants: { inset: "default" },
  },
);

const secondaryActionVariants = cva(
  "hover:bg-border dark:hover:bg-white/10 mr-1 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded",
);

// The negative vertical margin keeps the header at the height the sticky
// scroll gradient below it is offset by.
const headerActionVariants = cva(
  "text-foreground hover:bg-accent hover:text-accent-foreground data-[active]:bg-accent focus-visible:ring-ring -my-0.5 -mr-1.5 flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-sm px-1.5 text-sm font-normal outline-hidden focus-visible:ring-1",
);

/** Keeps a separator only between visible rows, never at an edge or doubled. */
function withoutStraySeparators<T extends { type: string }>(items: T[]): T[] {
  return items.filter((item, index) => {
    if (item.type !== "separator") return true;
    const previous = items[index - 1];
    const next = items[index + 1];
    return (
      previous !== undefined &&
      previous.type !== "separator" &&
      next !== undefined &&
      next.type !== "separator"
    );
  });
}

function useStableTriggerRef(
  setReference: ReturnType<typeof useFloating>["refs"]["setReference"],
) {
  return React.useMemo(() => {
    // Stable composed refs avoid detaching the trigger on every prop-getter call.
    const mergedRefs = new WeakMap<
      NonNullable<React.Ref<HTMLElement>>,
      React.RefCallback<HTMLElement>
    >();

    return (callerRef: React.Ref<HTMLElement> | undefined) => {
      if (!callerRef) return setReference;
      const cachedRef = mergedRefs.get(callerRef);
      if (cachedRef) return cachedRef;

      const mergedRef: React.RefCallback<HTMLElement> = (node) => {
        setReference(node);
        if (typeof callerRef === "function") {
          const cleanup = callerRef(node);
          return () => {
            setReference(null);
            if (cleanup) {
              cleanup();
            } else {
              callerRef(null);
            }
          };
        }

        callerRef.current = node;
        return () => {
          setReference(null);
          callerRef.current = null;
        };
      };
      mergedRefs.set(callerRef, mergedRef);
      return mergedRef;
    };
  }, [setReference]);
}

type MenuAction =
  | { href: string; onClick?: never }
  | { href?: never; onClick: () => void };

type DropdownMenuItemAction =
  | {
      href: string;
      linkTarget?: "_blank";
      onClick?: never;
      onAfterNavigate?: () => void;
    }
  | {
      href?: never;
      linkTarget?: never;
      /** Return `false` to keep the menu open after activation. */
      onClick: () => unknown;
      onAfterNavigate?: never;
    };

type SearchBehavior =
  | "default"
  | "hide"
  | "always-show"
  | "show-when-no-results";

type DropdownMenuItem = {
  noCapture?: boolean;
  disabled?: { reason: string };
  id: string;
  title: string;
} & DropdownMenuItemAction &
  (
    | {
        type: "item";
        /** Highlights the row without adding a selection indicator. */
        selected?: boolean;
        variant?: "default" | "destructive";
        tooltip?: string;
        // TODO: typed API
        // eslint-disable-next-line @repo/no-node-slot-props -- menu badges are still caller-rendered, including info-icon tooltips
        badge?: React.ReactNode;
        icon?: IconComponent;
        description?: string;
        searchBehavior?: SearchBehavior;
        secondaryAction?: MenuAction & {
          ariaLabel: string;
          disabled?: { reason: string };
          icon: IconComponent;
        };
      }
    | {
        type: "entity";
        icon: IconComponent;
        description?: string;
        selected?: boolean;
      }
  );

type DropdownMenuCheckboxItem = {
  checked: boolean;
  closeOnCheckedChange?: boolean;
  disabled?: { reason: string };
  id: string;
  title: string;
  icon?: IconComponent;
  searchBehavior?: SearchBehavior;
  onCheckedChange: (checked: boolean) => void;
  type: "checkbox";
};

/** One choice of several; the menu stays open after a selection. */
type DropdownMenuRadioItem = {
  checked: boolean;
  disabled?: { reason: string };
  id: string;
  title: string;
  icon?: IconComponent;
  searchBehavior?: SearchBehavior;
  onSelect: () => void;
  type: "radio";
};

type DropdownMenuSubmenu = {
  count?: number;
  disabled?: { reason: string };
  id: string;
  title: string;
  internal?: boolean;
  icon?: IconComponent;
  items: DropdownMenuItemDefinition[];
  searchBehavior?: SearchBehavior;
  search?: { placeholder: string };
  type: "submenu";
};

export type DropdownMenuItemDefinition =
  | DropdownMenuItem
  | DropdownMenuCheckboxItem
  | DropdownMenuRadioItem
  | DropdownMenuSubmenu
  | { id: string; type: "loading" }
  | { id: string; type: "separator" };

type DropdownMenuProps = {
  ariaLabel?: string;
  /** Blocks the portaled menu's text and attributes from session replay. */
  noCapture?: boolean;
  children: (controls: {
    getTriggerProps: (
      props?: React.HTMLProps<HTMLElement>,
    ) => ReturnType<ReturnType<typeof useInteractions>["getReferenceProps"]>;
  }) => React.ReactNode;
  items: DropdownMenuItemDefinition[];
  disabled?: boolean;
  /** Shown when no results remain, excluding always-visible actions. */
  emptyText?: string;
  /** Pinned below the scrolling items and never filtered by search, e.g. settings and create actions. */
  footerItems?: DropdownMenuItemDefinition[];
  maxHeight?: React.CSSProperties["maxHeight"];
  /** Sizes the menu to the trigger's width, e.g. for a full-width button. */
  matchTriggerWidth?: boolean;
  /** `wide` fixes the menu at 18rem; `auto` sizes it to its content. */
  width?: "auto" | "wide";
  placement?: Placement;
  search?: { placeholder: string };
  title?: string;
  /** Path of a small square image shown before the title; the title then gets a line under it. */
  titleImageSrc?: string;
  /** Compact link at the right of the header; `tooltip` is also its accessible name. */
  headerAction?: {
    text: string;
    tooltip: string;
    href: string;
    icon?: IconComponent;
  };
  /** Marks an internal-only menu with the Internal badge in the header. */
  internal?: boolean;
  description?: string;
};

// The header action has no id, so it is reported under this one.
const HEADER_ACTION_ITEM_ID = "dropdown-menu-header-action";

/**
 * Prefer the uncontrolled `DropdownMenu`. Use this component only when the
 * caller needs to own the menu's state: whether it is open and which item is
 * highlighted.
 */
function ControlledDropdownMenu(
  props: DropdownMenuProps & {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /**
     * The highlighted item: the one under the pointer or keyboard focus, null
     * for none. The header action is `dropdown-menu-header-action`. A submenu
     * keeps its own.
     */
    activeItemId: string | null;
    /**
     * Called when the user moves the highlight to another item, and with null
     * when the menu closes.
     */
    onActiveItemChange: (itemId: string | null) => void;
  },
) {
  const parentId = useFloatingParentNodeId();
  const stateKey = props.disabled ? "disabled" : "enabled";

  if (parentId === null) {
    return (
      <FloatingTree>
        <DropdownMenuNode
          key={stateKey}
          {...props}
          open={props.open && !props.disabled}
        />
      </FloatingTree>
    );
  }

  return (
    <DropdownMenuNode
      key={stateKey}
      {...props}
      open={props.open && !props.disabled}
    />
  );
}

function findActiveIndex(
  itemId: string | null,
  visibleItems: DropdownMenuItemDefinition[],
  hasHeaderAction: boolean,
) {
  if (itemId === null) return null;
  if (itemId === HEADER_ACTION_ITEM_ID) {
    return hasHeaderAction ? visibleItems.length : null;
  }
  const index = visibleItems.findIndex((item) => item.id === itemId);
  return index === -1 ? null : index;
}

function DropdownMenuNode({
  ariaLabel,
  noCapture,
  children,
  description,
  disabled = false,
  emptyText,
  footerItems,
  headerAction,
  internal = false,
  items,
  maxHeight = "15rem",
  matchTriggerWidth = false,
  width = "auto",
  placement = "bottom-start",
  search,
  title,
  titleImageSrc,
  activeItemId,
  onActiveItemChange,
  onOpenChange,
  open: isOpen,
}: React.ComponentProps<typeof ControlledDropdownMenu>) {
  const hasHeader = Boolean(title) || internal || Boolean(headerAction);
  // The search row already draws the line under the header.
  const hasTitleLine = Boolean(titleImageSrc) && !search;
  // A menu whose rows all carry a description reads as a list of things: bold titles, roomier rows.
  const isDescribedList =
    items.length > 0 &&
    items.every((item) => item.type === "item" && Boolean(item.description));
  const HeaderActionIcon = headerAction?.icon;
  const [searchQuery, setSearchQuery] = React.useState("");
  const bodyItems = React.useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLocaleLowerCase();
    if (!search || !normalizedQuery) return withoutStraySeparators(items);
    const hasDefaultMatch = items.some((item) => {
      if (item.type === "separator" || item.type === "loading") return false;
      if (
        item.type !== "entity" &&
        item.searchBehavior &&
        item.searchBehavior !== "default"
      )
        return false;
      return item.title.toLocaleLowerCase().includes(normalizedQuery);
    });

    const filtered = items.filter((item) => {
      if (item.type === "separator") return true;
      if (item.type === "loading") return true;
      if (item.type === "entity")
        return item.title.toLocaleLowerCase().includes(normalizedQuery);
      if (item.searchBehavior === "hide") return false;
      if (item.searchBehavior === "always-show") return true;
      if (item.searchBehavior === "show-when-no-results") {
        return !hasDefaultMatch;
      }
      return item.title.toLocaleLowerCase().includes(normalizedQuery);
    });
    return withoutStraySeparators(filtered);
  }, [items, search, searchQuery]);
  const footerStart = bodyItems.length;
  const visibleItems = React.useMemo(
    () => [...bodyItems, ...(footerItems ?? [])],
    [bodyItems, footerItems],
  );
  // Registered after the items so ArrowUp from the first item wraps to the
  // header action, which sits above them.
  const headerActionIndex = visibleItems.length;
  const itemIdAt = (index: number | null) => {
    if (index === null) return null;
    if (headerAction && index === headerActionIndex) {
      return HEADER_ACTION_ITEM_ID;
    }
    return visibleItems[index]?.id ?? null;
  };
  const activeIndex = findActiveIndex(
    activeItemId,
    visibleItems,
    Boolean(headerAction),
  );
  const setActiveIndex = (index: number | null) => {
    const itemId = itemIdAt(index);
    if (itemId !== activeItemId) {
      onActiveItemChange(itemId);
    }
  };
  const parentId = useFloatingParentNodeId();
  const nodeId = useFloatingNodeId();
  const tree = useFloatingTree();
  const isNested = parentId !== null;
  const layerContainer = useLayerContainer("popover");
  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const listRef = React.useRef<Array<HTMLElement | null>>([]);
  const labelsRef = React.useRef<Array<string | null>>([]);
  const closeMenu = React.useCallback(() => {
    onOpenChange(false);
    setSearchQuery("");
  }, [onOpenChange]);
  const { register, recompute, top, bottom } =
    useScrollGradients<HTMLDivElement>(true);
  // Keyboard navigation scrolls focused rows clear of the pinned footer.
  const footerRef = React.useCallback((footer: HTMLDivElement | null) => {
    const container = footer?.parentElement;
    if (!footer || !container) return;
    const sync = () => {
      container.style.scrollPaddingBottom = `${footer.offsetHeight}px`;
    };
    sync();
    const observer = new ResizeObserver(sync);
    observer.observe(footer);
    return () => {
      observer.disconnect();
      container.style.scrollPaddingBottom = "";
    };
  }, []);
  const { context, floatingStyles, refs } = useFloating({
    nodeId,
    open: isOpen,
    onOpenChange: (open) => {
      if (disabled) return;
      if (!open) {
        closeMenu();
        return;
      }

      setSearchQuery("");
      onOpenChange(true);
      if (open) tree?.events.emit("menuopen", { nodeId, parentId });
    },
    placement,
    middleware: [
      offset(4),
      flip(),
      shift({ padding: 8, crossAxis: true }),
      ...(matchTriggerWidth
        ? [
            size({
              apply({ rects, elements }) {
                elements.floating.style.width = `${rects.reference.width}px`;
              },
            }),
          ]
        : []),
    ],
    transform: false,
    whileElementsMounted: autoUpdate,
  });
  const click = useClick(context, { enabled: !disabled });
  const hover = useHover(context, {
    enabled: isNested && !disabled,
    delay: { open: 75, close: 100 },
    handleClose: safePolygon({ blockPointerEvents: true }),
  });
  const dismiss = useDismiss(context);
  const role = useRole(context, { role: "menu" });
  const listNavigation = useListNavigation(context, {
    activeIndex,
    listRef,
    loop: true,
    nested: isNested,
    onNavigate: setActiveIndex,
  });
  const typeahead = useTypeahead(context, {
    activeIndex,
    listRef: labelsRef,
    onMatch: setActiveIndex,
  });
  const { getFloatingProps, getItemProps, getReferenceProps } = useInteractions(
    [click, hover, dismiss, role, listNavigation, typeahead],
  );
  const getTriggerRef = useStableTriggerRef(refs.setReference);
  const setHeaderActionRef = React.useCallback(
    (element: HTMLElement | null) => {
      listRef.current[headerActionIndex] = element;
      labelsRef.current[headerActionIndex] = element
        ? (headerAction?.tooltip ?? null)
        : null;
    },
    [headerAction?.tooltip, headerActionIndex],
  );
  const hasVisibleResults = bodyItems.some(
    (item) =>
      item.type !== "separator" &&
      (item.type === "loading" ||
        item.type === "entity" ||
        item.searchBehavior !== "always-show"),
  );

  React.useEffect(() => {
    const handleTreeClick = closeMenu;
    const handleMenuOpen = (event: {
      nodeId: string | number;
      parentId: string | number | null;
    }) => {
      if (event.nodeId !== nodeId && event.parentId === parentId) {
        closeMenu();
      }
    };

    tree?.events.on("click", handleTreeClick);
    tree?.events.on("menuopen", handleMenuOpen);
    return () => {
      tree?.events.off("click", handleTreeClick);
      tree?.events.off("menuopen", handleMenuOpen);
    };
  }, [closeMenu, nodeId, parentId, tree]);

  const renderItem = (item: DropdownMenuItemDefinition, index: number) => {
    if (item.type === "separator") {
      labelsRef.current[index] = null;
      listRef.current[index] = null;
      return (
        <div
          key={item.id}
          role="separator"
          className="bg-border -mx-1 my-1 h-px"
        />
      );
    }

    if (item.type === "loading") {
      labelsRef.current[index] = null;
      listRef.current[index] = null;
      return (
        <div
          key={item.id}
          role="menuitem"
          aria-label="Loading"
          aria-disabled="true"
          className="flex h-8 items-center px-2 py-1.5"
        >
          <div className="bg-muted-foreground/20 h-4 w-24 animate-pulse rounded-md" />
        </div>
      );
    }

    if (item.type === "submenu") {
      const ItemIcon = item.icon;
      labelsRef.current[index] = item.title;

      return (
        <DropdownSubmenu
          key={item.id}
          items={item.items}
          disabled={Boolean(item.disabled)}
          maxHeight={maxHeight}
          placement="right-start"
          ariaLabel={item.title}
          search={item.search}
        >
          {({ getTriggerProps }) => (
            <button
              type="button"
              role="menuitem"
              disabled={Boolean(item.disabled)}
              aria-disabled={item.disabled ? "true" : undefined}
              title={item.disabled?.reason}
              tabIndex={activeIndex === index ? 0 : -1}
              data-active={activeIndex === index ? "" : undefined}
              data-disabled={item.disabled ? "" : undefined}
              className={menuItemVariants()}
              {...getItemProps(
                getTriggerProps({
                  ref: (element) => {
                    listRef.current[index] = element;
                  },
                }),
              )}
            >
              <span className={primaryActionVariants()}>
                {ItemIcon ? (
                  <ItemIcon
                    color="default"
                    __rawClassName="mr-2"
                    aria-hidden="true"
                  />
                ) : null}
                <span className="min-w-0 flex-1 overflow-hidden text-left text-ellipsis whitespace-nowrap">
                  {item.title}
                </span>
                {item.internal ? (
                  <FeatureReleaseStatus status="internal" />
                ) : null}
                {item.count ? (
                  <span className="ml-2 flex shrink-0 items-center">
                    <Badge text={String(item.count)} />
                  </span>
                ) : null}
                <span className="ml-2 flex">
                  <DropdownIndicator direction="right" />
                </span>
              </span>
            </button>
          )}
        </DropdownSubmenu>
      );
    }

    if (item.type === "checkbox" || item.type === "radio") {
      const ItemIcon = item.icon;
      labelsRef.current[index] = item.title;
      const toggle = () => {
        if (item.disabled) return;
        if (item.type === "radio") {
          if (!item.checked) item.onSelect();
          return;
        }
        if (item.closeOnCheckedChange) {
          tree?.events.emit("click");
        }
        item.onCheckedChange(!item.checked);
      };

      return (
        <div
          key={item.id}
          role={item.type === "radio" ? "menuitemradio" : "menuitemcheckbox"}
          aria-checked={item.checked}
          aria-disabled={item.disabled ? "true" : undefined}
          title={item.disabled?.reason}
          tabIndex={activeIndex === index ? 0 : -1}
          ref={(element) => {
            listRef.current[index] = element;
          }}
          data-active={activeIndex === index ? "" : undefined}
          data-disabled={item.disabled ? "" : undefined}
          className={menuItemVariants()}
          {...getItemProps({
            onClick: toggle,
            onKeyDown: (event) => {
              if (event.key !== "Enter" && event.key !== " ") return;
              // The item consumes the key, disabled or not, so it never reaches the menu's host.
              event.preventDefault();
              event.stopPropagation();
              toggle();
            },
          })}
        >
          <span className={primaryActionVariants()}>
            {ItemIcon ? (
              <ItemIcon
                color="default"
                __rawClassName="mr-2"
                aria-hidden="true"
              />
            ) : null}
            <span className="min-w-0 flex-1 overflow-hidden text-left text-ellipsis whitespace-nowrap">
              {item.title}
            </span>
            <span className="ml-2 flex shrink-0 items-center">
              {item.type === "radio" && item.checked ? (
                <Check color="default" aria-hidden="true" />
              ) : null}
              {item.type === "checkbox" ? (
                <Checkbox
                  aria-hidden="true"
                  checked={item.checked}
                  disabled={Boolean(item.disabled)}
                  size="sm"
                  tabIndex={-1}
                  onClick={(event) => event.stopPropagation()}
                  onCheckedChange={toggle}
                />
              ) : null}
            </span>
          </span>
        </div>
      );
    }

    const ItemIcon = item.icon;
    const variant = item.type === "item" ? item.variant : undefined;
    const isDescribedRow =
      isDescribedList && item.type === "item" && Boolean(item.description);
    let primaryActionInset: "default" | "described" | "tile" = "default";
    if (item.type === "entity") primaryActionInset = "tile";
    else if (isDescribedRow) primaryActionInset = "described";
    labelsRef.current[index] = item.title;
    const itemIconNode = ItemIcon ? (
      <ItemIcon
        color={variant === "destructive" ? "inherit" : "default"}
        size={item.type === "entity" ? "base" : undefined}
        __rawClassName={item.type === "entity" ? undefined : "mr-2"}
        aria-hidden="true"
      />
    ) : null;
    const itemContent = (
      <>
        {item.type === "entity" ? (
          <span className={itemIconTileVariants()}>{itemIconNode}</span>
        ) : (
          itemIconNode
        )}
        <span className="flex min-w-0 flex-1 flex-col text-left">
          <span
            className={clsx(
              "overflow-hidden text-ellipsis whitespace-nowrap",
              (item.type === "entity" || isDescribedRow) && "font-bold",
            )}
            title={item.disabled?.reason ?? item.title}
          >
            {item.title}
          </span>
          {item.description ? (
            <span className="text-muted-foreground overflow-hidden text-xs leading-4 text-ellipsis whitespace-nowrap">
              {item.description}
            </span>
          ) : null}
        </span>
        {item.type === "item" && item.badge ? (
          <span className="ml-2 shrink-0">{item.badge}</span>
        ) : null}
        {item.type === "entity" && item.selected ? (
          <Check
            color="default"
            aria-label="Selected"
            __rawClassName="ml-2 shrink-0"
          />
        ) : null}
      </>
    );
    let renderedSecondaryAction: React.ReactNode = null;

    if (item.type === "item" && item.secondaryAction) {
      const secondaryAction = item.secondaryAction;
      const SecondaryIcon = secondaryAction.icon;
      const disabledReason =
        item.disabled?.reason ?? secondaryAction.disabled?.reason;
      const secondaryDisabled = Boolean(
        item.disabled || secondaryAction.disabled,
      );
      const interactionProps = {
        title: disabledReason,
        className: clsx(
          secondaryActionVariants(),
          secondaryDisabled && "cursor-not-allowed opacity-50",
        ),
        onMouseEnter: () => {
          if (!item.disabled) setActiveIndex(index);
        },
        onMouseLeave: () => setActiveIndex(null),
      };

      if (secondaryAction.href) {
        renderedSecondaryAction = (
          <Link
            data-secondary-action=""
            href={secondaryAction.href}
            aria-label={secondaryAction.ariaLabel}
            aria-disabled={secondaryDisabled || undefined}
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              if (secondaryDisabled) {
                event.preventDefault();
                return;
              }
              tree?.events.emit("click");
            }}
            {...interactionProps}
          >
            <SecondaryIcon
              size="sm"
              color={variant === "destructive" ? "inherit" : "default"}
              aria-hidden="true"
            />
          </Link>
        );
      } else {
        renderedSecondaryAction = (
          <button
            type="button"
            disabled={secondaryDisabled}
            data-secondary-action=""
            aria-label={secondaryAction.ariaLabel}
            tabIndex={-1}
            onClick={(event) => {
              event.stopPropagation();
              tree?.events.emit("click");
              secondaryAction.onClick?.();
            }}
            {...interactionProps}
          >
            <SecondaryIcon
              size="sm"
              color={variant === "destructive" ? "inherit" : "default"}
              aria-hidden="true"
            />
          </button>
        );
      }
    }

    return (
      <div
        key={item.id}
        role="menuitem"
        tabIndex={activeIndex === index ? 0 : -1}
        aria-disabled={item.disabled ? "true" : undefined}
        title={
          item.disabled?.reason ??
          (item.type === "item" ? item.tooltip : undefined)
        }
        ref={(element) => {
          listRef.current[index] = element;
        }}
        data-active={activeIndex === index ? "" : undefined}
        data-disabled={item.disabled ? "" : undefined}
        className={menuItemVariants({
          variant,
          noCapture: item.noCapture,
          selected: item.type === "item" && item.selected,
          height:
            item.type === "entity" || item.description ? "auto" : "default",
          radius: item.type === "entity" ? "tile" : "default",
        })}
        {...getItemProps({
          onClick: (event) => {
            if (item.disabled) return;
            if (event.target !== event.currentTarget) return;
            event.preventDefault();
            event.currentTarget
              .querySelector<HTMLElement>("[data-primary-action]")
              ?.click();
          },
          onKeyDown: (event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key !== "Enter" && event.key !== " ") return;
            // The item consumes the key, disabled or not, so it never reaches the menu's host.
            event.preventDefault();
            event.stopPropagation();
            if (item.disabled) return;
            event.currentTarget
              .querySelector<HTMLElement>("[data-primary-action]")
              ?.click();
          },
        })}
      >
        {item.href ? (
          <Link
            data-primary-action=""
            href={item.href}
            target={item.linkTarget}
            rel={item.linkTarget === "_blank" ? "noopener" : undefined}
            aria-disabled={item.disabled ? "true" : undefined}
            tabIndex={item.disabled ? -1 : undefined}
            className={primaryActionVariants({
              inset: primaryActionInset,
            })}
            onClick={(event) => {
              if (item.disabled) {
                event.preventDefault();
                return;
              }
              tree?.events.emit("click");
              item.onAfterNavigate?.();
            }}
            onAuxClick={(event) => {
              if (event.button === 1) item.onAfterNavigate?.();
            }}
          >
            {itemContent}
          </Link>
        ) : (
          <button
            type="button"
            disabled={Boolean(item.disabled)}
            data-primary-action=""
            className={primaryActionVariants({
              inset: primaryActionInset,
            })}
            onClick={() => {
              if (item.onClick?.() !== false) {
                tree?.events.emit("click");
              }
            }}
          >
            {itemContent}
          </button>
        )}
        {renderedSecondaryAction}
      </div>
    );
  };

  return (
    <FloatingNode id={nodeId}>
      {children({
        getTriggerProps: (props = {}) => {
          const { ref, ...triggerProps } = props;
          return getReferenceProps({
            ...triggerProps,
            "aria-expanded": isOpen,
            ref: getTriggerRef(ref),
          });
        },
      })}
      {isOpen ? (
        <FloatingPortal root={layerContainer}>
          <FloatingFocusManager
            context={context}
            modal={false}
            // Searchable menus focus the field so typing filters at once;
            // others keep focus on the trigger and arrow keys move into the list.
            initialFocus={search ? searchInputRef : -1}
          >
            <div
              ref={(element) => {
                refs.setFloating(element);
                register(element);
              }}
              className={menuVariants({
                width,
                className: clsx(
                  description && "w-80",
                  noCapture && "ph-no-capture",
                ),
              })}
              style={{ ...floatingStyles, maxHeight }}
              {...getFloatingProps({ onScroll: recompute })}
              {...(ariaLabel || title
                ? {
                    "aria-label": ariaLabel ?? title,
                    "aria-labelledby": undefined,
                  }
                : {})}
            >
              {hasHeader ? (
                <div
                  className={clsx(
                    "bg-popover text-muted-foreground sticky top-0 z-1 px-3 pt-2.5 text-xs font-bold",
                    search && "pb-1",
                    hasTitleLine && "border-b pb-2.5",
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {titleImageSrc ? (
                        <img
                          src={titleImageSrc}
                          alt=""
                          className="size-5 shrink-0"
                        />
                      ) : null}
                      {title}
                      {internal ? (
                        <FeatureReleaseStatus status="internal" />
                      ) : null}
                    </div>
                    {headerAction ? (
                      <Tooltip
                        label={headerAction.tooltip}
                        placement="top"
                        hoverableContent={false}
                      >
                        {({ getTriggerProps }) => (
                          <Link
                            {...getTriggerProps(
                              getItemProps({
                                ref: setHeaderActionRef,
                                onClick: () => tree?.events.emit("click"),
                                onKeyDown: (event) => {
                                  if (event.key !== " ") return;
                                  event.preventDefault();
                                  event.currentTarget.click();
                                },
                              }),
                            )}
                            role="menuitem"
                            tabIndex={
                              activeIndex === headerActionIndex ? 0 : -1
                            }
                            data-active={
                              activeIndex === headerActionIndex ? "" : undefined
                            }
                            href={headerAction.href}
                            aria-label={headerAction.tooltip}
                            className={headerActionVariants()}
                          >
                            {HeaderActionIcon ? (
                              <HeaderActionIcon
                                size="base"
                                color="inherit"
                                aria-hidden
                              />
                            ) : null}
                            {headerAction.text}
                          </Link>
                        )}
                      </Tooltip>
                    ) : null}
                  </div>
                  {description && (
                    <p className="text-muted-foreground mt-1 text-xs font-normal">
                      {description}
                    </p>
                  )}
                </div>
              ) : null}
              {search ? (
                <div
                  className={clsx(
                    "border-border bg-popover sticky top-0 z-1 flex h-9 items-stretch border-b",
                    hasHeader && "border-t",
                  )}
                >
                  <span className="flex aspect-square shrink-0 items-center justify-center">
                    <Search size="base" color="muted" aria-hidden />
                  </span>
                  <input
                    ref={searchInputRef}
                    type="search"
                    data-1p-ignore
                    value={searchQuery}
                    placeholder={search.placeholder}
                    aria-label={search.placeholder}
                    className="placeholder:text-muted-foreground min-w-0 flex-1 appearance-none border-0 bg-transparent py-1 pr-2 pl-0 font-mono text-xs shadow-none outline-hidden focus:border-0 focus:shadow-none focus:ring-0 focus:ring-offset-0 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                    onChange={(event) => {
                      setSearchQuery(event.currentTarget.value);
                      setActiveIndex(null);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        closeMenu();
                        event.preventDefault();
                      } else if (event.key === "ArrowDown") {
                        const firstIndex = listRef.current
                          .slice(0, visibleItems.length)
                          .findIndex((element) => element !== null);
                        setActiveIndex(firstIndex === -1 ? null : firstIndex);
                        listRef.current[firstIndex]?.focus();
                        event.preventDefault();
                      } else if (event.key === "ArrowUp") {
                        const lastIndex = listRef.current
                          .slice(0, visibleItems.length)
                          .findLastIndex((element) => element !== null);
                        setActiveIndex(lastIndex === -1 ? null : lastIndex);
                        listRef.current[lastIndex]?.focus();
                        event.preventDefault();
                      }

                      event.stopPropagation();
                    }}
                  />
                  {searchQuery !== "" && (
                    <button
                      type="button"
                      aria-label="Clear search"
                      tabIndex={-1}
                      className="text-foreground-tertiary hover:bg-accent hover:text-accent-foreground flex aspect-square shrink-0 items-center justify-center"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => {
                        setSearchQuery("");
                        setActiveIndex(null);
                        searchInputRef.current?.focus();
                      }}
                    >
                      <X size="base" aria-hidden />
                    </button>
                  )}
                </div>
              ) : null}
              <div
                className={menuBodyVariants({
                  hasTitle: hasHeader || Boolean(search),
                  hasTitleLine,
                  showBottomGradient: bottom && !footerItems?.length,
                  showTopGradient: top,
                })}
              >
                {emptyText && !hasVisibleResults ? (
                  <div
                    role="status"
                    className="text-muted-foreground px-2 py-4 text-center text-sm"
                  >
                    {emptyText}
                  </div>
                ) : null}
                {visibleItems.slice(0, footerStart).map(renderItem)}
              </div>
              {footerStart < visibleItems.length ? (
                <div
                  ref={footerRef}
                  className={menuFooterVariants({ showGradient: bottom })}
                >
                  {visibleItems
                    .slice(footerStart)
                    .map((item, offset) =>
                      renderItem(item, footerStart + offset),
                    )}
                </div>
              ) : null}
            </div>
          </FloatingFocusManager>
        </FloatingPortal>
      ) : null}
    </FloatingNode>
  );
}

function DropdownSubmenu(
  props: Pick<
    React.ComponentProps<typeof ControlledDropdownMenu>,
    | "items"
    | "disabled"
    | "maxHeight"
    | "placement"
    | "ariaLabel"
    | "search"
    | "children"
  >,
) {
  const [open, onOpenChange] = React.useState(false);
  const [activeItemId, onActiveItemChange] = React.useState<string | null>(
    null,
  );
  return (
    <ControlledDropdownMenu
      {...props}
      open={open}
      onOpenChange={onOpenChange}
      activeItemId={activeItemId}
      onActiveItemChange={onActiveItemChange}
    />
  );
}

export { ControlledDropdownMenu };
