import { markdownEditorValues, prefixLines } from "./markdownEditorValues";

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

it("prefixes only the selected line when the selection ends on its line break", () => {
  const value = "first\nsecond\nthird";
  expect(prefixLines(value, 0, "first\n".length, () => "- ").value).toBe(
    "- first\nsecond\nthird",
  );
});

it("adds a bullet to an empty first line and keeps the caret after it", () => {
  expect(prefixLines("\nsecond", 0, 0, () => "- ")).toEqual({
    value: "- \nsecond",
    from: 2,
    to: 2,
  });
});
