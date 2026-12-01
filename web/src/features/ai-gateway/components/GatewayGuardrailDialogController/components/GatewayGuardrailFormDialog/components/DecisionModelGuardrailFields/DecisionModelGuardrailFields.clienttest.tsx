// @vitest-environment jsdom

import { fireEvent, render, screen } from "@testing-library/react";
import { useForm } from "react-hook-form";
import { LayerContainerProvider } from "@/src/context/LayerContext/LayerContext";
import { DecisionModelGuardrailFields } from "@/src/features/ai-gateway/components/GatewayGuardrailDialogController/components/GatewayGuardrailFormDialog/components/DecisionModelGuardrailFields/DecisionModelGuardrailFields";

describe("DecisionModelGuardrailFields", () => {
  beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn();
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  it("blocks connection and model options from session replay in their portals", () => {
    render(
      <LayerContainerProvider name="popover" container={document.body}>
        <DecisionModelFieldsHarness />
      </LayerContainerProvider>,
    );

    fireEvent.click(screen.getByRole("combobox", { name: "Decision model" }));
    expect(
      screen.getByText("private-discovered-model").closest(".ph-no-capture"),
    ).not.toBeNull();
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });

    fireEvent.click(screen.getByRole("combobox", { name: "Connection" }));
    expect(
      screen
        .getByRole("option", { name: /private-connection-name/ })
        .closest(".ph-no-capture"),
    ).not.toBeNull();
  });
});

function DecisionModelFieldsHarness() {
  // A saved model that is not discovered renders both the model picker and
  // the connection picker.
  const form = useForm({
    defaultValues: {
      externalConfig: {
        connectionId: "private-connection-id",
        model: "private-custom-model",
        questions: [],
      },
    },
  });
  return (
    <DecisionModelGuardrailFields
      control={form.control}
      action="BLOCK"
      isEditMode={false}
      connections={[
        {
          id: "private-connection-id",
          name: "private-connection-name",
          provider: "OPENAI",
          allowedModels: null,
          models: ["private-discovered-model"],
        },
      ]}
      isLoadingConnections={false}
      onModelSelect={vi.fn()}
    />
  );
}
