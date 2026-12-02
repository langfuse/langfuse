import { markdownEditorValues } from "./markdownEditorValues";

it("preserves a saved title as literal Markdown text when edited and reopened", () => {
  const initial = {
    title: "Quality\n*checks* [docs](https://example.com) <img> &amp; #",
    content: "Keep the **existing** content.\n\n## Details",
  };
  const edited = markdownEditorValues(initial);
  expect(edited).toEqual({
    title: "",
    content:
      "## Quality \\*checks\\* \\[docs\\]\\(https://example\\.com\\) \\<img\\> \\&amp; \\#\n\n" +
      initial.content,
  });
  expect(markdownEditorValues(edited)).toEqual(edited);
  expect(initial.title).not.toBe("");
});
