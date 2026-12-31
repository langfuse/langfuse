import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Command, CommandInput } from "@/src/components/ui/command";
import { NewPromptVersionLink } from "./NewPromptVersionLink";

describe("NewPromptVersionLink", () => {
  it("lets Enter follow the link while keeping search shortcuts in cmdk", () => {
    const href = "/project/p/prompts/new?promptId=version%207";
    render(
      <Command>
        <CommandInput placeholder="Search" />
        <NewPromptVersionLink href={href} mobile={false} onOpen={vi.fn()} />
      </Command>,
    );

    const link = screen.getByRole("link", { name: "New version" });
    expect(link).toHaveAttribute("href", href);
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    // fireEvent returns false if a handler cancels the native action.
    expect(fireEvent.keyDown(link, { key: "Enter" })).toBe(true);
    expect(
      fireEvent.keyDown(screen.getByRole("combobox"), { key: "Enter" }),
    ).toBe(false);
  });
});
