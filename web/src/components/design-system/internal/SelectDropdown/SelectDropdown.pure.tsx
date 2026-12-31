"use client";

import * as React from "react";
import * as SelectPrimitive from "@radix-ui/react-select";
import { ChevronDown, ChevronUp, type IconComponent } from "@langfuse/icons";
import { useLayerContainer } from "@/src/context/LayerContext/useLayerContainer.pure";
import { CustomTooltip } from "@/src/components/design-system/CustomTooltip/CustomTooltip.pure";
import { InputDropdown } from "../InputDropdown/InputDropdown.pure";
import { type Badge } from "../../Badge/Badge";

type SelectOption<V> = {
  type?: "option";
  value: V;
  label: string;
  secondaryLabel?: string;
  count?: number;
  icon?: IconComponent;
  explanation?: {
    title: string;
    description?: string;
    badges?: { label: string; value: string }[];
  };
  badges?: Array<
    Pick<React.ComponentProps<typeof Badge>, "text" | "title" | "color">
  >;
} & (
  | { disabled?: false; disabledReason?: never }
  | { disabled: true; disabledReason: string }
);

type SelectNode<V> =
  | SelectOption<V>
  | {
      type: "group";
      id: string;
      label: string;
      options: SelectOption<V>[];
    };

function isSelectGroup<V>(
  node: SelectNode<V>,
): node is Extract<SelectNode<V>, { type: "group" }> {
  return node.type === "group";
}

type TriggerControls = {
  getTriggerProps: (
    props?: React.ComponentPropsWithoutRef<"button">,
  ) => React.ComponentPropsWithRef<"button">;
};

// Radix injects its trigger handlers and measurement ref through asChild.
// Forward them to the registered button even when the caller wraps it in styling.
const RegisteredTrigger = React.forwardRef<
  HTMLButtonElement,
  Omit<React.ComponentPropsWithoutRef<"button">, "children"> & {
    children: (controls: TriggerControls) => React.ReactNode;
  }
>(({ children, ...triggerProps }, ref) =>
  children({
    getTriggerProps: (props = {}) => ({
      ...triggerProps,
      ...props,
      ref,
      onClick: (event) => {
        props.onClick?.(event);
        if (!event.defaultPrevented) triggerProps.onClick?.(event);
      },
      onPointerDown: (event) => {
        props.onPointerDown?.(event);
        if (!event.defaultPrevented) triggerProps.onPointerDown?.(event);
      },
      onKeyDown: (event) => {
        props.onKeyDown?.(event);
        if (!event.defaultPrevented) triggerProps.onKeyDown?.(event);
      },
    }),
  }),
);
RegisteredTrigger.displayName = "RegisteredTrigger";

export function SelectDropdown<V extends string>({
  value,
  options,
  onValueChange,
  emptyMessage = "No options available.",
  noCapture,
  customOption,
  dropdownWidth = "trigger",
  openState,
  children,
  ref,
  ...triggerProps
}: {
  value: V;
  options: readonly SelectNode<V>[];
  onValueChange: (value: V) => void;
  emptyMessage?: string;
  /** Keeps the portaled option list out of session replay. */
  noCapture?: boolean;
  /** A single option after the regular ones, set apart by a separator and without a heading, e.g. "Custom". */
  customOption?: SelectOption<V>;
  /** `medium` keeps room for secondary labels under a narrow trigger. */
  dropdownWidth?: "trigger" | "medium" | "wide";
  openState: { open: boolean; onOpenChange: (open: boolean) => void };
  children: (
    controls: TriggerControls & { selectedLabel: string | undefined },
  ) => React.ReactNode;
  ref?: React.Ref<HTMLButtonElement>;
} & Pick<
  React.ComponentPropsWithoutRef<typeof SelectPrimitive.Trigger>,
  | "id"
  | "aria-describedby"
  | "aria-invalid"
  | "aria-label"
  | "disabled"
  | "onBlur"
>) {
  const container = useLayerContainer("popover");
  const selectedOption = [
    ...options.flatMap((node) => (isSelectGroup(node) ? node.options : [node])),
    ...(customOption ? [customOption] : []),
  ].find((option) => option.value === value);
  const hasOptions = options.some((node) =>
    isSelectGroup(node) ? node.options.length > 0 : true,
  );
  const renderNode = (
    node: SelectNode<V>,
    hasPreviousGroup: boolean,
  ): React.ReactElement => {
    if (isSelectGroup(node)) {
      return (
        <React.Fragment key={node.id}>
          {hasPreviousGroup && (
            <SelectPrimitive.Separator className="bg-border my-2 h-px" />
          )}
          <SelectPrimitive.Group>
            <SelectPrimitive.Label className="text-muted-foreground px-1 py-1.5 text-xs font-bold">
              {node.label}
            </SelectPrimitive.Label>
            {node.options.map((option) => renderNode(option, false))}
          </SelectPrimitive.Group>
        </React.Fragment>
      );
    }

    const item = (
      <InputDropdown.Option highlight="focus">
        <SelectPrimitive.Item value={node.value} disabled={node.disabled}>
          <InputDropdown.SingleSelectOptionContent
            checked={value === node.value}
            label={
              <SelectPrimitive.ItemText>
                <span className="flex min-w-0 items-center gap-2">
                  {node.icon && <node.icon size="base" />}
                  <span
                    className="truncate"
                    title={node.disabled ? node.disabledReason : node.label}
                  >
                    {node.label}
                  </span>
                </span>
              </SelectPrimitive.ItemText>
            }
            title={node.disabled ? node.disabledReason : node.label}
            secondaryLabel={node.secondaryLabel}
            badges={node.badges}
            count={node.count}
          />
        </SelectPrimitive.Item>
      </InputDropdown.Option>
    );

    return (
      <React.Fragment key={node.value}>
        {hasPreviousGroup && <div aria-hidden="true" className="h-4" />}
        {node.explanation ? (
          <CustomTooltip
            delay={0}
            placement="right-start"
            content={
              <div>
                <div className="mb-1 text-sm font-bold">
                  {node.explanation.title}
                </div>
                {node.explanation.badges !== undefined &&
                  node.explanation.badges.length > 0 && (
                    <div className="mb-2 flex flex-wrap gap-2 text-xs">
                      {node.explanation.badges.map((badge) => (
                        <span
                          key={badge.label}
                          className="bg-muted text-muted-foreground rounded px-1.5 py-0.5"
                        >
                          {badge.label}: {badge.value}
                        </span>
                      ))}
                    </div>
                  )}
                {node.explanation.description && (
                  <p className="text-xs leading-snug">
                    {node.explanation.description}
                  </p>
                )}
              </div>
            }
          >
            {({ getTriggerProps }) =>
              React.cloneElement(item, getTriggerProps())
            }
          </CustomTooltip>
        ) : (
          item
        )}
      </React.Fragment>
    );
  };

  return (
    <SelectPrimitive.Root
      value={value}
      onValueChange={onValueChange}
      open={openState.open}
      onOpenChange={openState.onOpenChange}
    >
      <SelectPrimitive.Trigger
        asChild
        ref={ref}
        title={selectedOption?.label}
        {...triggerProps}
      >
        <RegisteredTrigger>
          {(controls) =>
            children({ ...controls, selectedLabel: selectedOption?.label })
          }
        </RegisteredTrigger>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal container={container}>
        <InputDropdown.Content width={`select-${dropdownWidth}`}>
          <SelectPrimitive.Content
            position="popper"
            sideOffset={4}
            className={noCapture ? "ph-no-capture" : undefined}
          >
            <SelectPrimitive.ScrollUpButton
              aria-label="Scroll up"
              className="animate-in fade-in-0 fill-mode-both absolute inset-x-0 top-0 z-3 flex h-6 cursor-pointer items-center justify-center duration-300 [animation-delay:.5s]"
            >
              <ChevronUp size="base" />
            </SelectPrimitive.ScrollUpButton>
            <InputDropdown.List>
              <SelectPrimitive.Viewport>
                {!hasOptions ? (
                  <div className="text-muted-foreground py-6 text-center text-sm">
                    {emptyMessage}
                  </div>
                ) : (
                  options.map((node, index) =>
                    renderNode(
                      node,
                      index > 0 && isSelectGroup(options[index - 1]),
                    ),
                  )
                )}
                {customOption ? (
                  <>
                    <SelectPrimitive.Separator className="bg-border my-2 h-px" />
                    {renderNode(customOption, false)}
                  </>
                ) : null}
              </SelectPrimitive.Viewport>
            </InputDropdown.List>
            <SelectPrimitive.ScrollDownButton
              aria-label="Scroll down"
              className="animate-in fade-in-0 fill-mode-both absolute inset-x-0 bottom-0 z-3 flex h-6 cursor-pointer items-center justify-center duration-300 [animation-delay:.5s]"
            >
              <ChevronDown size="base" />
            </SelectPrimitive.ScrollDownButton>
          </SelectPrimitive.Content>
        </InputDropdown.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
