import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ChevronLeft, X } from "@langfuse/icons";
import { useRef, useState, type ReactNode, type ComponentProps } from "react";
import { IconButton } from "@/src/components/design-system/IconButton/IconButton";
import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { PopoverLayerProvider } from "@/src/context/LayerContext/PopoverLayerProvider";
import { cn } from "@/src/utils/tailwind";
import motionStyles from "@/src/components/design-system/Dialog/Dialog.module.css";
import { InlineNameField } from "./InlineNameField";

/** The chart editor has an editable heading and owns its save/cancel footer. */
export function ChartEditorDialog({
  title,
  name,
  onNameChange,
  description,
  onDescriptionChange,
  nameField,
  back,
  isSaving,
  children,
}: {
  title: string;
  name: string;
  onNameChange: (name: string) => void;
  description: string;
  onDescriptionChange?: (description: string) => void;
  nameField?: Pick<
    ComponentProps<typeof InlineNameField>,
    "label" | "placeholder" | "maxLength"
  >;
  back?: { label: string; onClick: () => void };
  isSaving: boolean;
  children: ReactNode;
}) {
  const container = useLayerContainer("modal");
  const [popoverContainer, setPopoverContainer] =
    useState<HTMLDivElement | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  return (
    <DialogPrimitive.Portal container={container}>
      <DialogPrimitive.Overlay
        className={cn(
          motionStyles.overlay,
          "fixed inset-0 bg-black/25 dark:bg-black/45",
        )}
        onClick={(event) => event.stopPropagation()}
      />
      <DialogPrimitive.Content
        aria-describedby={undefined}
        className={cn(
          motionStyles.content,
          "ph-no-capture fixed top-0 left-0 flex h-dvh w-full flex-col bg-modal shadow-lg [--surface-context:hsl(var(--modal))] sm:top-1/2 sm:left-1/2 sm:h-[80vh] sm:max-h-232 sm:max-w-[80vw] sm:-translate-x-1/2 sm:-translate-y-1/2 sm:rounded-lg",
        )}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          headingRef.current?.focus();
        }}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ")
            event.stopPropagation();
        }}
        onEscapeKeyDown={(event) => {
          if (isSaving) event.preventDefault();
        }}
        onPointerDownOutside={(event) => event.preventDefault()}
        onInteractOutside={(event) => event.preventDefault()}
      >
        <div className="isolate flex min-h-0 flex-1 flex-col overflow-hidden">
          <header className="flex shrink-0 items-center gap-3 p-4">
            {back ? (
              <IconButton
                icon={ChevronLeft}
                label={back.label}
                onClick={back.onClick}
                size="md"
              />
            ) : null}
            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
              <DialogPrimitive.Title
                ref={headingRef}
                tabIndex={-1}
                aria-label={title}
                className="min-w-0 outline-none"
              >
                <InlineNameField
                  size="lg"
                  label={nameField?.label ?? "Widget name"}
                  placeholder={
                    nameField?.placeholder ?? "Widget name (optional)"
                  }
                  maxLength={nameField?.maxLength ?? 200}
                  value={name}
                  onChange={onNameChange}
                />
              </DialogPrimitive.Title>
              {onDescriptionChange ? (
                <InlineNameField
                  secondary
                  label="Widget description"
                  placeholder="Description (optional)"
                  maxLength={10000}
                  value={description}
                  onChange={onDescriptionChange}
                />
              ) : (
                <p
                  className="text-muted-foreground truncate text-sm"
                  title={description}
                >
                  {description}
                </p>
              )}
            </div>
            {!isSaving && (
              <DialogPrimitive.Close asChild>
                <IconButton icon={X} label="Close" size="md" tabIndex={-1} />
              </DialogPrimitive.Close>
            )}
          </header>
          <PopoverLayerProvider container={popoverContainer}>
            {children}
          </PopoverLayerProvider>
        </div>
        <div
          className="isolate"
          data-layer="popover"
          ref={setPopoverContainer}
        />
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}
