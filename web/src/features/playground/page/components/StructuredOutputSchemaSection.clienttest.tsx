import { createContext, useContext, useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { LayerProvider } from "@/src/context/LayerContext/LayerContext";
import { type PlaygroundSchema } from "../types";
import { ConfigurationDropdowns } from "./ConfigurationDropdowns";

const Playground = createContext<{
  structuredOutputSchema: PlaygroundSchema | null;
  setStructuredOutputSchema: (schema: PlaygroundSchema | null) => void;
} | null>(null);

vi.mock("../context/PlaygroundProvider", () => ({
  usePlaygroundContext: () => ({
    ...useContext(Playground),
    tools: [],
    promptVariables: [],
    messagePlaceholders: [],
  }),
}));

vi.mock("../hooks/usePlaygroundWindowSize", () => ({
  usePlaygroundWindowSize: () => ({ width: 600 }),
}));
vi.mock("@/src/hooks/useProjectIdFromURL", () => ({
  default: () => "project-1",
}));
vi.mock("@/src/features/rbac/utils/checkProjectAccess", () => ({
  useHasProjectAccess: () => true,
}));
vi.mock("@/src/components/editor/CodeMirrorEditor", () => ({
  CodeMirrorEditor: () => null,
}));

vi.mock("@/src/utils/api", () => {
  let schemas = ["Address", "Invoice"].map((name) => ({
    id: name.toLowerCase(),
    name,
    description: "",
    schema: { type: "object" },
  }));
  const unused = { useMutation: () => ({}) };
  return {
    api: {
      useUtils: () => ({ llmSchemas: { getAll: { invalidate: vi.fn() } } }),
      llmSchemas: {
        getAll: { useQuery: () => ({ data: schemas }) },
        create: unused,
        update: unused,
        delete: {
          useMutation: () => ({
            mutateAsync: async ({ id }: { id: string }) => {
              schemas = schemas.filter((schema) => schema.id !== id);
            },
          }),
        },
      },
    },
  };
});

function PlaygroundControls() {
  const [structuredOutputSchema, setStructuredOutputSchema] =
    useState<PlaygroundSchema | null>(null);
  return (
    <LayerProvider>
      <Playground.Provider
        value={{ structuredOutputSchema, setStructuredOutputSchema }}
      >
        <ConfigurationDropdowns />
      </Playground.Provider>
    </LayerProvider>
  );
}

it("marks only the attached schema active when managing saved schemas", async () => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  const original = Element.prototype.scrollIntoView;
  Element.prototype.scrollIntoView = vi.fn();
  try {
    render(<PlaygroundControls />);
    fireEvent.click(screen.getByRole("button", { name: "Schema" }));
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
    fireEvent.click(await screen.findByText("Invoice"));
    expect(screen.getByText("Active")).toBeInTheDocument();
    expect(screen.getByText("Saved schemas")).toBeInTheDocument();
    const attached = { name: "Remove schema Invoice" };
    expect(screen.getByRole("button", attached)).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit schema Address" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    await screen.findByPlaceholderText("Search schemas...");
    expect(screen.queryByText("Address")).not.toBeInTheDocument();
    expect(screen.getByText("Active")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", attached));
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("option", { name: /Invoice/ }));
    expect(screen.getByText("Active")).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: "Edit schema Invoice" }),
    );
    fireEvent.click(await screen.findByRole("button", { name: "Delete" }));
    expect(await screen.findByText("No schema provided.")).toBeInTheDocument();
    expect(screen.queryByText("Active")).not.toBeInTheDocument();
  } finally {
    Element.prototype.scrollIntoView = original;
    vi.unstubAllGlobals();
  }
});
