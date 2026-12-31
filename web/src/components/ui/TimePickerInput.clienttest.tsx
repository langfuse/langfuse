import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it, vi } from "vitest";

import { TimePickerInput } from "./TimePickerInput";

it("starts a new minute after leaving and returning between digits", () => {
  const onRightFocus = vi.fn();
  const onBlur = vi.fn();

  function Minutes() {
    const [date, setDate] = useState<Date | undefined>(new Date(2026, 0, 1));
    return (
      <TimePickerInput
        picker="minutes"
        date={date}
        setDate={setDate}
        onRightFocus={onRightFocus}
        onBlur={onBlur}
      />
    );
  }

  render(<Minutes />);
  const minutes = screen.getByRole("textbox");
  fireEvent.focus(minutes);
  fireEvent.keyDown(minutes, { key: "1" });
  expect(minutes).toHaveValue("01");
  fireEvent.blur(minutes);
  expect(onBlur).toHaveBeenCalledOnce();

  fireEvent.focus(minutes);
  fireEvent.keyDown(minutes, { key: "5" });
  expect(minutes).toHaveValue("05");
  expect(onRightFocus).not.toHaveBeenCalled();

  fireEvent.keyDown(minutes, { key: "6" });
  expect(minutes).toHaveValue("56");
  expect(onRightFocus).toHaveBeenCalledOnce();
});
