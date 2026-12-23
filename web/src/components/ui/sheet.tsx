/* eslint-disable @repo/no-style-props, @repo/component-file-structure */
"use client";

import * as React from "react";
import * as SheetPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { X } from "@langfuse/icons";

import { cn } from "@/src/utils/tailwind";
import { usePageArea } from "@/src/context/PageAreaContext/PageAreaContext";
import { LayerContainerProvider } from "@/src/context/LayerContext/LayerContext";
import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { PopoverLayerProvider } from "@/src/context/LayerContext/PopoverLayerProvider.pure";

const Sheet = SheetPrimitive.Root;

const SheetTrigger = SheetPrimitive.Trigger;

const SheetClose = SheetPrimitive.Close;

// Route the portal into the `panel` overlay layer. Layer order, not
// z-index, stacks it.
// The non-modal table peek (modal={false}) portals here too; the `agent`,
// `modal`, and `toast` layers are ordered after `panel`, so they paint above
// panel surfaces by DOM order.
const SheetPortal = ({
  ...props
}: React.ComponentPropsWithoutRef<typeof SheetPrimitive.Portal>) => {
  const container = useLayerContainer("panel");
  return <SheetPrimitive.Portal container={container} {...props} />;
};
SheetPortal.displayName = "SheetPortal";

const SheetOverlay = React.forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Overlay
    className={cn(
      "data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 fixed inset-0 bg-black/80",
      className,
    )}
    {...props}
    ref={ref}
  />
));
SheetOverlay.displayName = SheetPrimitive.Overlay.displayName;

const sheetVariants = cva(
  "fixed gap-4 bg-modal p-6 shadow-lg transition ease-in-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:duration-100 data-[state=open]:duration-100",
  {
    variants: {
      side: {
        top: "inset-x-0 top-banner-offset border-b data-[state=closed]:slide-out-to-top data-[state=open]:slide-in-from-top",
        bottom:
          "inset-x-0 bottom-0 border-t data-[state=closed]:slide-out-to-bottom data-[state=open]:slide-in-from-bottom",
        left: "top-banner-offset bottom-0 left-0 h-screen-with-banner w-3/4 border-r data-[state=closed]:slide-out-to-left data-[state=open]:slide-in-from-left sm:max-w-sm",
        // Stays inside the page area: `--sheet-right-inset` is its right edge.
        right:
          "top-banner-offset bottom-0 right-[var(--sheet-right-inset,0px)] h-screen-with-banner w-[min(75%,calc(100%-var(--sheet-right-inset,0px)))] border-l data-[state=closed]:slide-out-to-right data-[state=open]:slide-in-from-right sm:max-w-sm",
      },
    },
    defaultVariants: {
      side: "right",
    },
  },
);

interface SheetContentProps
  extends
    React.ComponentPropsWithoutRef<typeof SheetPrimitive.Content>,
    VariantProps<typeof sheetVariants> {
  /** Whether a right-side sheet stays inside the page area (`page`) or anchors to the viewport edge over docked sidebars (`viewport`). */
  anchor?: "page" | "viewport";
}

const SheetContent = React.forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Content>,
  SheetContentProps
>(
  (
    {
      side = "right",
      anchor = "page",
      className,
      style,
      children,
      onEscapeKeyDown,
      ...props
    },
    ref,
  ) => {
    const [modalContainer, setModalContainer] =
      React.useState<HTMLDivElement | null>(null);
    const [popoverContainer, setPopoverContainer] =
      React.useState<HTMLDivElement | null>(null);
    const { rightInsetPx } = usePageArea();
    const effectiveRightInsetPx = anchor === "viewport" ? 0 : rightInsetPx;
    const insetStyle: React.CSSProperties & { "--sheet-right-inset": string } =
      {
        "--sheet-right-inset": `${effectiveRightInsetPx}px`,
        ...style,
      };
    return (
      <SheetPortal>
        <SheetOverlay />
        <SheetPrimitive.Content
          ref={ref}
          className={cn(sheetVariants({ side }), className)}
          style={insetStyle}
          {...props}
          onEscapeKeyDown={(event) => {
            onEscapeKeyDown?.(event);
            // Nested menus handle Escape after the Sheet's capture listener.
            // Non-search menus can keep focus on their trigger inside the Sheet.
            // Let them dismiss without closing the surrounding editing surface.
            if (
              popoverContainer?.contains(
                popoverContainer.ownerDocument.activeElement,
              ) ||
              popoverContainer?.querySelector('[role="menu"]')
            ) {
              event.preventDefault();
            }
          }}
        >
          <LayerContainerProvider name="modal" container={modalContainer}>
            <PopoverLayerProvider container={popoverContainer}>
              {children}
            </PopoverLayerProvider>
          </LayerContainerProvider>
          <SheetPrimitive.Close className="ring-offset-background focus:ring-ring data-[state=open]:bg-secondary absolute top-2 right-2 inline-flex size-8 items-center justify-center rounded-sm opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none">
            <X size="base" />
            <span className="sr-only">Close</span>
          </SheetPrimitive.Close>
          <div
            className="absolute isolate"
            data-layer="modal"
            ref={setModalContainer}
          />
          <div
            className="absolute isolate"
            data-layer="popover"
            ref={setPopoverContainer}
          />
        </SheetPrimitive.Content>
      </SheetPortal>
    );
  },
);
SheetContent.displayName = SheetPrimitive.Content.displayName;

const SheetHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn("flex flex-col gap-2 text-center sm:text-left", className)}
    {...props}
  />
);
SheetHeader.displayName = "SheetHeader";

const SheetFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => (
  <div
    className={cn(
      "flex flex-col-reverse sm:flex-row sm:justify-end sm:space-x-2",
      className,
    )}
    {...props}
  />
);
SheetFooter.displayName = "SheetFooter";

const SheetTitle = React.forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Title>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Title
    ref={ref}
    className={cn("text-foreground text-lg font-bold", className)}
    {...props}
  />
));
SheetTitle.displayName = SheetPrimitive.Title.displayName;

const SheetDescription = React.forwardRef<
  React.ComponentRef<typeof SheetPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof SheetPrimitive.Description>
>(({ className, ...props }, ref) => (
  <SheetPrimitive.Description
    ref={ref}
    className={cn("text-muted-foreground text-sm", className)}
    {...props}
  />
));
SheetDescription.displayName = SheetPrimitive.Description.displayName;

export {
  Sheet,
  SheetPortal,
  SheetTrigger,
  SheetClose,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
};
