import { useState } from "react";
import { StateEffect } from "@codemirror/state";
import { EditorView } from "@uiw/react-codemirror";
import { expect, fn, userEvent, waitFor } from "storybook/test";

import preview from "../../../.storybook/preview";
import { CodeMirrorEditor } from "./CodeMirrorEditor";

const meta = preview.meta({
  component: CodeMirrorEditor,
});

export const EmptyPrompt = meta.story({
  args: {
    value: "",
    mode: "prompt",
    onChange: fn(),
    minHeight: 120,
    lineNumbers: false,
    placeholder: "Enter user here.",
  },
});

export const Json = meta.story({
  args: {
    value: "",
    mode: "json",
    onChange: fn(),
    minHeight: 120,
    placeholder: "Enter JSON",
  },
});

function isReconfigureSpec(value: unknown): boolean {
  if (!value || typeof value !== "object" || !("effects" in value)) {
    return false;
  }

  const effects = Array.isArray(value.effects)
    ? value.effects
    : [value.effects];
  return effects.some(
    (effect) =>
      effect != null &&
      typeof effect === "object" &&
      "is" in effect &&
      typeof effect.is === "function" &&
      effect.is(StateEffect.reconfigure),
  );
}

export const BlocksSessionRecording = meta.story({
  name: "(Test) Blocks Session Recording",
  args: {
    value: "customer payload",
    mode: "text",
    onChange: fn(),
  },
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      expect(canvasElement.querySelector(".cm-editor")).toBeTruthy();
    });
    expect(canvasElement.querySelector(".ph-no-capture")).toBeInTheDocument();
  },
});

export const TypesFirstCharacter = meta.story({
  name: "(Test) Types First Character",
  render: function TypesFirstCharacterStory() {
    const [value, setValue] = useState("");
    return (
      <CodeMirrorEditor
        mode="prompt"
        value={value}
        lineNumbers={false}
        placeholder="Enter user here."
        onChange={(next) => setValue(next)}
      />
    );
  },
  play: async ({ canvasElement }) => {
    const editor = await waitFor(() => {
      const content = canvasElement.querySelector<HTMLElement>(".cm-content");
      if (!content) {
        throw new Error("Prompt editor not found");
      }
      return content;
    });

    const view = EditorView.findFromDOM(editor);
    if (!view) {
      throw new Error("Prompt editor view not found");
    }

    let reconfiguredAfterMount = false;
    const dispatch = view.dispatch.bind(view);
    const wrappedDispatch: EditorView["dispatch"] = ((...input: unknown[]) => {
      if (input.some(isReconfigureSpec)) {
        reconfiguredAfterMount = true;
      }
      (dispatch as (...args: unknown[]) => void)(...input);
    }) as EditorView["dispatch"];
    view.dispatch = wrappedDispatch;

    await userEvent.click(editor);
    await userEvent.keyboard("hello");

    await waitFor(() => {
      expect(editor).toHaveTextContent("hello");
    });

    const deadline = Date.now() + 200;
    while (!reconfiguredAfterMount && Date.now() < deadline) {
      await new Promise((resolve) => {
        setTimeout(resolve, 20);
      });
    }

    expect(reconfiguredAfterMount).toBe(false);
  },
});

export const IgnoresEchoedDocumentText = meta.story({
  name: "(Test) Ignores Echoed Document Text",
  args: {
    value: "hello",
    mode: "prompt",
    onChange: fn(),
    lineNumbers: false,
  },
  play: async ({ canvasElement, args }) => {
    const editor = await waitFor(() => {
      const content = canvasElement.querySelector<HTMLElement>(".cm-content");
      if (!content) {
        throw new Error("Prompt editor not found");
      }
      return content;
    });

    const view = EditorView.findFromDOM(editor);
    if (!view) {
      throw new Error("Prompt editor view not found");
    }

    const onChange = args.onChange as ReturnType<typeof fn>;
    onChange.mockClear();

    view.dispatch({
      changes: {
        from: 0,
        to: view.state.doc.length,
        insert: "hello",
      },
    });

    expect(onChange).not.toHaveBeenCalled();

    view.dispatch({
      changes: {
        from: view.state.doc.length,
        insert: "!",
      },
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith("hello!");
  },
});

const VALID_PLACEHOLDER_JSON = `{"a":1}`;

export const RestoresRejectedJson = meta.story({
  name: "(Test) Restores Rejected JSON",
  render: function RestoresRejectedJsonStory() {
    const [value, setValue] = useState(VALID_PLACEHOLDER_JSON);
    const [error, setError] = useState<string | null>(null);
    return (
      <>
        <CodeMirrorEditor
          mode="json"
          value={value}
          lineNumbers={false}
          onChange={(next) => {
            try {
              JSON.parse(next);
              setError(null);
              setValue(next);
            } catch {
              setError("Invalid JSON format");
            }
          }}
        />
        {error ? <p>{error}</p> : null}
      </>
    );
  },
  play: async ({ canvasElement }) => {
    const editor = await waitFor(() => {
      const content = canvasElement.querySelector<HTMLElement>(".cm-content");
      if (!content) {
        throw new Error("JSON editor not found");
      }
      return content;
    });

    const view = EditorView.findFromDOM(editor);
    if (!view) {
      throw new Error("JSON editor view not found");
    }

    view.dispatch({
      changes: {
        from: view.state.doc.length - 1,
        to: view.state.doc.length,
      },
    });

    await waitFor(() => {
      expect(canvasElement).toHaveTextContent("Invalid JSON format");
    });

    view.dispatch({
      changes: {
        from: 0,
        to: view.state.doc.length,
        insert: VALID_PLACEHOLDER_JSON,
      },
    });

    await waitFor(() => {
      expect(canvasElement).not.toHaveTextContent("Invalid JSON format");
    });
  },
});
