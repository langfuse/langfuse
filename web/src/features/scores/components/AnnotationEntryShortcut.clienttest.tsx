import { fireEvent, render, screen } from "@testing-library/react";
import { AnnotationEntryShortcut } from "./AnnotationEntryShortcut";

describe("AnnotationEntryShortcut", () => {
  it("opens annotation with a, unless typing, a form, or a dialog is in the way", () => {
    const page = vi.fn();
    const detail = vi.fn();
    const { rerender, unmount } = render(
      <div role="dialog">
        <AnnotationEntryShortcut enabled variant="page" onOpen={page} />
        <AnnotationEntryShortcut enabled variant="detail" onOpen={detail} />
        <input aria-label="Comment" />
      </div>,
    );

    fireEvent.keyDown(document.body, { key: "a" });
    expect(detail).toHaveBeenCalledOnce();
    expect(page).not.toHaveBeenCalled();

    detail.mockClear();
    fireEvent.keyDown(document.body, { key: "a", metaKey: true });
    fireEvent.keyDown(document.body, { key: "A", shiftKey: true });
    expect(detail).not.toHaveBeenCalled();
    fireEvent.keyDown(document.body, { key: "A" });
    expect(detail).toHaveBeenCalledOnce();
    detail.mockClear();
    const comment = screen.getByRole("textbox", { name: "Comment" });
    comment.focus();
    fireEvent.keyDown(comment, { key: "a" });
    expect(detail).not.toHaveBeenCalled();

    comment.blur();
    rerender(
      <>
        <AnnotationEntryShortcut enabled onOpen={detail} />
        <input
          role="combobox"
          aria-label="Filter traces"
          aria-expanded={false}
          aria-controls="filter-traces"
        />
        <div
          role="combobox"
          contentEditable
          aria-label="Search traces"
          aria-expanded={false}
          aria-controls="search-traces"
        />
      </>,
    );
    const filter = screen.getByRole("combobox", { name: "Filter traces" });
    filter.focus();
    fireEvent.keyDown(filter, { key: "a" });
    expect(detail).not.toHaveBeenCalled();

    const search = screen.getByRole("combobox", { name: "Search traces" });
    search.focus();
    fireEvent.keyDown(search, { key: "a" });
    expect(detail).not.toHaveBeenCalled();

    rerender(
      <>
        <AnnotationEntryShortcut enabled onOpen={detail} />
        <div data-annotation-form tabIndex={-1} />
        <div role="dialog" />
      </>,
    );
    fireEvent.keyDown(document.body, { key: "a" });
    expect(detail).not.toHaveBeenCalled();

    rerender(
      <>
        <div role="dialog" />
        <AnnotationEntryShortcut enabled onOpen={detail} />
      </>,
    );
    fireEvent.keyDown(document.body, { key: "a" });
    expect(detail).not.toHaveBeenCalled();

    unmount();
    fireEvent.keyDown(document.body, { key: "a" });
    expect(detail).not.toHaveBeenCalled();
  });
});
