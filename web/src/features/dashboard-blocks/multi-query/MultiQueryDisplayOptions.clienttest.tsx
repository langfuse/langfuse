import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { expect, it } from "vitest";
import { type MultiQueryTab } from "@langfuse/shared/dashboards";
import { MultiQueryDisplayOptions } from "./MultiQueryDisplayOptions";
import { createMultiQueryTab } from "./multiQueryModel";

it("keeps the last valid histogram bin count while editing", () => {
  function Editor() {
    const [tab, setTab] = useState<MultiQueryTab>({
      ...createMultiQueryTab(),
      display: { chartType: "HISTOGRAM", bins: 12 },
    });
    return (
      <MultiQueryDisplayOptions tab={tab} onChange={setTab} track={() => {}} />
    );
  }

  render(<Editor />);
  const input = screen.getByRole("spinbutton", { name: "Histogram bins" });
  fireEvent.change(input, { target: { value: "" } });
  expect(input).toHaveValue(null);
  fireEvent.change(input, { target: { value: "24" } });
  for (const value of ["", "0", "2.5", "101"]) {
    fireEvent.change(input, { target: { value } });
    fireEvent.blur(input);
    expect(input).toHaveValue(24);
  }
});
