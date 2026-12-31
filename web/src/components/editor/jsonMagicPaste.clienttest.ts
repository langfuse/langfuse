import { fireEvent, within } from "@testing-library/react";
import { EditorView } from "@uiw/react-codemirror";
import { expect, it } from "vitest";

import { createJsonMagicPasteExtension } from "./jsonMagicPaste";

it("keeps typing after the restored text when Paste raw receives CRLF", () => {
  const view = new EditorView({
    parent: document.body,
    doc: '"end"',
    selection: { anchor: 1 },
    extensions: [createJsonMagicPasteExtension()],
  });

  try {
    fireEvent.paste(view.contentDOM, {
      clipboardData: { files: [], items: [], getData: () => "A\r\nB" },
    });
    within(view.dom)
      .getByRole("button", { name: /Paste raw/ })
      .click();

    view.dispatch(view.state.replaceSelection("!"));
    expect(view.state.doc.toString()).toBe('"A\nB!end"');
  } finally {
    view.destroy();
  }
});
