import { fireEvent, render, screen } from "@testing-library/react";

import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { ModelNameInput } from "./ModelNameInput";

describe("ModelNameInput", () => {
  it("keeps Enter, Home and End as text-field keys while no suggestion list is open", () => {
    render(
      <LayerProvider>
        <ModelNameInput
          value="my-model"
          onChange={vi.fn()}
          onBlur={vi.fn()}
          onFocus={vi.fn()}
          name="customModels.0.value"
          placeholder="Custom model name 1"
          suggestions={[]}
        />
      </LayerProvider>,
    );
    const input = screen.getByPlaceholderText("Custom model name 1");
    input.focus();

    // `fireEvent` returns false when a handler prevented the default action.
    expect(fireEvent.keyDown(input, { key: "Enter" })).toBe(true);
    expect(fireEvent.keyDown(input, { key: "Home" })).toBe(true);
    expect(fireEvent.keyDown(input, { key: "End" })).toBe(true);
  });
});
