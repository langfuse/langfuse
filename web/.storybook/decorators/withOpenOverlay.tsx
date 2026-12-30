/* oxlint-disable @repo/component-file-structure -- Storybook decorator names stay camelCase. */
"use client";

import type { Decorator } from "@storybook/nextjs-vite";
import { DialogController } from "@/src/components/design-system/DialogController/DialogController";

type OpenOverlayContext = {
  args: { isOverriding?: boolean };
};

type OpenOverlayParameter = {
  /**
   * Return false to keep the overlay open. Called with the story context so
   * the veto can follow the current args.
   */
  onBeforeClose?: (context: OpenOverlayContext) => boolean;
};

/**
 * Storybook-only. Mounts the dialog open through DialogController's
 * initialState and still renders a trigger. Application code should not
 * import this module.
 */
export const withOpenOverlay: Decorator = (Story, context) => {
  const parameter = context.parameters.openOverlay as
    | OpenOverlayParameter
    | undefined;

  return (
    <DialogController<true>
      initialState={() => true}
      onBeforeClose={
        parameter?.onBeforeClose
          ? () => parameter.onBeforeClose!(context) !== false
          : undefined
      }
      renderDialog={() => <Story />}
    >
      {({ openDialog }) => (
        <button
          type="button"
          tabIndex={-1}
          aria-hidden="true"
          className="sr-only"
          onClick={() => openDialog(true)}
        >
          Open
        </button>
      )}
    </DialogController>
  );
};
