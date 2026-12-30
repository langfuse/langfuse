// CodeMirror measures the selection after rendering. jsdom has no range layout.
export function mockRangeClientRects() {
  if ("getClientRects" in Range.prototype) return;
  Object.defineProperty(Range.prototype, "getClientRects", {
    configurable: true,
    value: () => document.body.getClientRects(),
  });
  return () => {
    Reflect.deleteProperty(Range.prototype, "getClientRects");
  };
}
