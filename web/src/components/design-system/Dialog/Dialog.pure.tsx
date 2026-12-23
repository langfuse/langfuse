/* eslint-disable @repo/no-length-as-boolean */
"use client";

import { clsx } from "clsx";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { cva, type VariantProps } from "class-variance-authority";
import { ChevronLeft, X, type IconComponent } from "@langfuse/icons";
import * as React from "react";
import {
  DialogExitContext,
  useDialogExit,
} from "@/src/context/DialogExitContext/DialogExitContext.pure";

import { Button } from "@/src/components/design-system/Button/Button.pure";
import { DisabledActionTooltip } from "@/src/components/design-system/DisabledActionTooltip/DisabledActionTooltip.pure";
import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { PopoverLayerProvider } from "@/src/context/LayerContext/PopoverLayerProvider.pure";

import motionStyles from "./Dialog.module.css";

// `--surface-context` names the surface the dialog paints, so `bg-surface` children (sticky table header, pagination bar, chart loading overlay) match it instead of the page background.
const dialogContentVariants = cva(
  "fixed top-0 left-0 flex h-dvh w-full flex-col bg-modal shadow-lg [--surface-context:hsl(var(--modal))] sm:top-[50%] sm:left-[50%] sm:max-h-[85vh] sm:translate-x-[-50%] sm:translate-y-[-50%] sm:rounded-lg",
  {
    variants: {
      size: {
        sm: "sm:h-auto sm:max-w-md",
        default: "sm:h-auto sm:max-w-lg",
        md: "sm:h-auto sm:max-w-2xl",
        lg: "sm:h-auto sm:max-w-4xl",
        xl: "sm:h-auto sm:max-w-6xl",
        xxl: "sm:h-[90vh] sm:max-w-[95vw]",
      },
    },
    defaultVariants: {
      size: "default",
    },
  },
);

type DialogAction = {
  disabled?: boolean;
  /** Shown on hover while the action is disabled. */
  disabledReason?: string;
  form?: string;
  icon?: IconComponent;
  /** Keeps the button, and focus on it, when its label changes while open. */
  id?: string;
  label: string;
  loading?: boolean;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  type?: "button" | "submit";
  variant?: "default" | "destructive" | "secondary";
};

type DialogProps = {
  /** Focus this element on open when it is available. */
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  /** Blocks the portaled dialog's text and attributes from session replay. */
  noCapture?: boolean;
  /** Defaults to "Cancel". Without `actions`, the close button is the only, primary button. */
  closeLabel?: string;
  /** Hide the footer close button when every footer button is a workflow action. */
  hideCloseButton?: boolean;
  closeOnInteractionOutside?: boolean;
  /** Only the footer close button closes the dialog: Escape and the header close button are disabled. */
  requireExplicitClose?: boolean;
  /** Disable when a child interaction handles activation keys on the document. */
  stopPropagationOnEnterSpace?: boolean;
  size?: VariantProps<typeof dialogContentVariants>["size"];
  /** Renders a leading back button next to the title for multi-step dialogs. */
  back?: {
    onClick: () => void;
    /** Accessible label for the back button. Defaults to "Back". */
    label?: string;
  };
  title: string;
  /** Shown in a tile before the title, to name what the dialog is about. */
  icon?: IconComponent;
  /** One muted line under the title, e.g. who or what the dialog acts on. */
  description?: string;
  /** A muted note at the start of the footer, beside the buttons. */
  footerHint?: string;
} & (
  | { children?: React.ReactNode; text?: never }
  | { children?: never; text: string }
) & {
    /** Decision footer: the close button is added before these actions. */
    actions?: ReadonlyArray<DialogAction>;
  };

function DialogRoot({
  actions,
  initialFocusRef,
  noCapture,
  children,
  closeLabel,
  hideCloseButton = false,
  closeOnInteractionOutside = false,
  requireExplicitClose = false,
  stopPropagationOnEnterSpace = true,
  size,
  text,
  back,
  title,
  icon: Icon,
  description,
  footerHint,
}: DialogProps) {
  const container = useLayerContainer("modal");
  const [popoverContainer, setPopoverContainer] =
    React.useState<HTMLDivElement | null>(null);
  const closeButtonRef = React.useRef<HTMLButtonElement | null>(null);
  // Radix auto-focuses only on open; a dialog that swaps to a close-only
  // footer while open (e.g. after a submit) would otherwise drop focus to the
  // document body.
  const attachCloseOnlyButton = React.useCallback(
    (button: HTMLButtonElement | null) => {
      closeButtonRef.current = button;
      button?.focus();
    },
    [],
  );
  const hasActions = Boolean(actions?.length);
  const isCloseOnly =
    !hideCloseButton && !hasActions && closeLabel !== undefined;
  const actionButtonRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  // Radix runs close autofocus after the content unmounts, so this also signals that exit is complete.
  const { contentRef, handleCloseAutoFocus } = useDialogExit();

  return (
    <DialogPrimitive.Portal container={container}>
      <DialogPrimitive.Overlay
        className={clsx(
          motionStyles.overlay,
          "fixed inset-0 bg-black/25 dark:bg-black/45",
        )}
        onClick={(event) => event.stopPropagation()}
      />
      <DialogPrimitive.Content
        ref={contentRef}
        onCloseAutoFocus={handleCloseAutoFocus}
        // Without a description, Radix would warn about the missing one.
        {...(description === undefined && { "aria-describedby": undefined })}
        className={clsx(
          motionStyles.content,
          dialogContentVariants({ size }),
          noCapture && "ph-no-capture",
        )}
        onOpenAutoFocus={(event) => {
          const initialFocus = initialFocusRef?.current;
          if (
            initialFocus &&
            event.target instanceof HTMLElement &&
            event.target.contains(initialFocus)
          ) {
            initialFocus.focus();
            if (initialFocus.ownerDocument.activeElement === initialFocus) {
              event.preventDefault();
              return;
            }
          }

          // Radix otherwise focuses Cancel because it is the first tabbable.
          // Prefer the rightmost safe action, falling back to Cancel rather
          // than immediately triggering a destructive action.
          if (isCloseOnly) {
            event.preventDefault();
            closeButtonRef.current?.focus();
            return;
          }

          if (text === undefined) return;

          let safeActionButton: HTMLButtonElement | null = null;
          for (let index = (actions?.length ?? 0) - 1; index >= 0; index--) {
            const action = actions?.[index];
            const button = actionButtonRefs.current[index];
            if (
              action?.variant !== "destructive" &&
              button &&
              !button.disabled
            ) {
              safeActionButton = button;
              break;
            }
          }

          event.preventDefault();
          if (safeActionButton) {
            safeActionButton.focus();
            return;
          }

          closeButtonRef.current?.focus();
        }}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (
            stopPropagationOnEnterSpace &&
            (event.key === "Enter" || event.key === " ")
          ) {
            event.stopPropagation();
          }
        }}
        onEscapeKeyDown={(event) => {
          if (requireExplicitClose) event.preventDefault();
        }}
        onPointerDownOutside={(event) => {
          if (!closeOnInteractionOutside || requireExplicitClose)
            event.preventDefault();
        }}
        onInteractOutside={(event) => {
          if (!closeOnInteractionOutside || requireExplicitClose)
            event.preventDefault();
        }}
      >
        <DialogExitContext.Provider value={null}>
          <div className="isolate flex min-h-0 flex-1 flex-col overflow-hidden">
            <header className="bg-modal flex shrink-0 items-center gap-3 rounded-t-lg p-4">
              {Icon && (
                <span
                  className="bg-muted flex size-9 shrink-0 items-center justify-center rounded-md"
                  aria-hidden="true"
                >
                  <Icon size="base" color="muted" aria-hidden="true" />
                </span>
              )}
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <div className="flex w-full items-center justify-between gap-4 text-left">
                  <div className="flex min-w-0 flex-1 items-center gap-1.5">
                    {back ? (
                      <button
                        type="button"
                        aria-label={back.label ?? "Back"}
                        onClick={back.onClick}
                        className="text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-ring -ml-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-sm transition-colors focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:outline-hidden"
                      >
                        <ChevronLeft size="base" aria-hidden />
                      </button>
                    ) : null}
                    <DialogPrimitive.Title className="min-w-0 flex-1 text-xl leading-none font-bold tracking-tight">
                      {title}
                    </DialogPrimitive.Title>
                  </div>
                  {requireExplicitClose ? null : (
                    <DialogPrimitive.Close
                      className="ring-offset-background focus:ring-ring data-[state=open]:bg-accent data-[state=open]:text-muted-foreground hover:bg-accent z-20 -mt-1.5 -mr-1.5 inline-flex size-7 shrink-0 items-center justify-center rounded-sm opacity-70 transition-opacity hover:opacity-100 focus:ring-2 focus:ring-offset-2 focus:outline-hidden disabled:pointer-events-none"
                      tabIndex={-1}
                    >
                      <X size="base" />
                      <span className="sr-only">Close</span>
                    </DialogPrimitive.Close>
                  )}
                </div>
                {description !== undefined && (
                  <DialogPrimitive.Description
                    className="text-muted-foreground truncate text-sm"
                    title={description}
                  >
                    {description}
                  </DialogPrimitive.Description>
                )}
              </div>
            </header>
            <PopoverLayerProvider container={popoverContainer}>
              {text !== undefined ? <DialogBody>{text}</DialogBody> : children}
            </PopoverLayerProvider>
            {hasActions || isCloseOnly ? (
              <DialogFooter hint={footerHint}>
                {hideCloseButton ? null : (
                  <DialogPrimitive.Close asChild>
                    {isCloseOnly ? (
                      <Button
                        ref={attachCloseOnlyButton}
                        variant="primary"
                        text={closeLabel}
                      />
                    ) : (
                      <Button
                        ref={closeButtonRef}
                        variant="secondary"
                        text={closeLabel ?? "Cancel"}
                        disabled={actions?.some((action) => action.loading)}
                      />
                    )}
                  </DialogPrimitive.Close>
                )}
                {actions?.map(
                  (
                    {
                      icon: Icon,
                      id,
                      label,
                      variant,
                      disabledReason,
                      ...buttonProps
                    },
                    index,
                  ) => {
                    const button = (
                      <Button
                        key={id ?? label}
                        icon={Icon}
                        ref={(element) => {
                          actionButtonRefs.current[index] = element;
                        }}
                        text={label}
                        {...buttonProps}
                        shouldFill={Boolean(
                          buttonProps.disabled && disabledReason,
                        )}
                        variant={
                          variant === undefined || variant === "default"
                            ? "primary"
                            : variant
                        }
                      />
                    );
                    if (!buttonProps.disabled || !disabledReason) return button;
                    return (
                      <DisabledActionTooltip
                        key={id ?? label}
                        label={disabledReason}
                        shouldFill
                      >
                        {button}
                      </DisabledActionTooltip>
                    );
                  },
                )}
              </DialogFooter>
            ) : null}
          </div>
          <div
            className="isolate"
            data-layer="popover"
            ref={setPopoverContainer}
          />
        </DialogExitContext.Provider>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

function DialogBody({
  children,
  separators = "none",
}: {
  children: React.ReactNode;
  /** Borders between the scrolling body and the header ("top"), or the header and footer ("both"). */
  separators?: "none" | "top" | "both";
}) {
  return (
    <div
      className={clsx(
        "flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4 text-sm leading-relaxed",
        separators === "top" && "border-t",
        separators === "both" && "border-y",
      )}
    >
      {children}
    </div>
  );
}

function DialogFooter({
  children,
  hint,
}: {
  children: React.ReactNode;
  hint?: string;
}) {
  return (
    <div className="bg-modal flex shrink-0 flex-col-reverse rounded-b-lg p-4 sm:flex-row sm:items-center sm:justify-end sm:space-x-2 [&>button]:w-full sm:[&>button]:w-auto">
      {hint !== undefined && (
        <p className="text-muted-foreground order-last mt-3 min-w-0 text-xs sm:order-none sm:mt-0 sm:mr-auto">
          {hint}
        </p>
      )}
      {children}
    </div>
  );
}

const Dialog = Object.assign(DialogRoot, {
  Body: DialogBody,
});

export { Dialog };
