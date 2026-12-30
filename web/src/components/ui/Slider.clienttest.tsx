import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { Slider } from "@/src/components/ui/Slider";

function SamplingSlider() {
  const [value, setValue] = useState([0.25]);
  return (
    <Slider
      value={value}
      onValueChange={setValue}
      showInput
      displayAsPercentage
      max={1}
      step={0.0001}
    />
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

it("keeps the selected percentage when the input is not a decimal number", () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );

  render(<SamplingSlider />);
  const input = screen.getByRole("textbox", { name: "Slider value" });
  for (const value of ["12.5.6", "0x64", "0b101", "0o10", "Infinity", " "]) {
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
    expect(input).toHaveValue("25.00");
    expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "0.25");
  }

  fireEvent.change(input, { target: { value: "12.5" } });
  fireEvent.keyDown(input, { key: "Enter" });
  expect(screen.getByRole("slider")).toHaveAttribute("aria-valuenow", "0.125");
});
