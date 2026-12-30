import { ProjectNotificationEventTypeSchema } from "@langfuse/shared";
import { fireEvent, render, screen } from "@testing-library/react";

import {
  NOTIFIED_EVENTS,
  ProjectNotificationChannels,
} from "@/src/features/notifications/components/ProjectNotificationChannels";

const setEventEnabled = vi.fn();

vi.mock(
  "@/src/features/notifications/hooks/useProjectNotificationChannels",
  () => ({
    useProjectNotificationChannels: () => ({
      mode: "list",
      channels: [{ id: "channel", action: { type: "PAGERDUTY" } }],
      isEventEnabled: () => false,
      actions: { setEventEnabled },
    }),
  }),
);

it("lets users toggle the evaluator alert by its event name", () => {
  render(<ProjectNotificationChannels projectId="project" />);

  const toggle = screen.getByRole("switch", {
    name: "Evaluator deactivated",
    checked: false,
  });
  expect(toggle).toBeEnabled();
  fireEvent.click(toggle);

  expect(setEventEnabled).toHaveBeenCalledExactlyOnceWith(
    "evaluator-blocked",
    true,
  );
});

describe("NOTIFIED_EVENTS", () => {
  it("has exactly one entry per ProjectNotificationEventTypeSchema member", () => {
    expect(NOTIFIED_EVENTS.map((event) => event.value).sort()).toEqual(
      [...ProjectNotificationEventTypeSchema.options].sort(),
    );
  });

  it("gives every entry a non-empty title and description", () => {
    for (const event of NOTIFIED_EVENTS) {
      expect(event.title).not.toBe("");
      expect(event.description).not.toBe("");
    }
  });
});
