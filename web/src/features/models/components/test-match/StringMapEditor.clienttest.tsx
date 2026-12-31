import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

import { StringMapEditor } from "./StringMapEditor";

function TestEditor({
  initialEntries = {},
}: {
  initialEntries?: Record<string, string>;
}) {
  const [entries, setEntries] = useState<Array<[string, string]>>(() =>
    Object.entries(initialEntries),
  );

  return (
    <StringMapEditor
      title="Model Parameters"
      description="Pricing attributes"
      entries={entries}
      onChange={setEntries}
    />
  );
}

describe("StringMapEditor", () => {
  it("edits exact string keys and values", () => {
    render(<TestEditor />);

    fireEvent.click(screen.getByRole("button", { name: "Add Attribute" }));

    fireEvent.change(screen.getByPlaceholderText("e.g. service_tier"), {
      target: { value: "service_tier" },
    });
    fireEvent.change(screen.getByPlaceholderText("e.g. priority"), {
      target: { value: "priority" },
    });

    expect(screen.getByDisplayValue("service_tier")).toBeInTheDocument();
    expect(screen.getByDisplayValue("priority")).toBeInTheDocument();
  });

  it("adds an unnamed attribute without shadowing an existing key", () => {
    render(<TestEditor initialEntries={{ new_key: "priority" }} />);

    fireEvent.click(screen.getByRole("button", { name: "Add Attribute" }));

    const keys = screen.getAllByPlaceholderText("e.g. service_tier");
    expect(keys[0]).toHaveValue("new_key");
    expect(keys[1]).toHaveValue("");
    fireEvent.change(keys[1], { target: { value: "region" } });
    expect(screen.getByDisplayValue("priority")).toBeInTheDocument();
    expect(screen.getByDisplayValue("region")).toBeInTheDocument();
  });

  it("preserves the row while replacing its key", () => {
    render(<TestEditor initialEntries={{ service_tier: "priority" }} />);

    const keyInput = screen.getByDisplayValue("service_tier");
    fireEvent.change(keyInput, { target: { value: "" } });

    expect(screen.getByDisplayValue("priority")).toBeInTheDocument();

    fireEvent.change(keyInput, { target: { value: "service_class" } });

    expect(screen.getByDisplayValue("service_class")).toBeInTheDocument();
    expect(screen.getByDisplayValue("priority")).toBeInTheDocument();
  });
});
