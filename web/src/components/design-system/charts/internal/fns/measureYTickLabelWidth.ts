let measureContext: CanvasRenderingContext2D | null | undefined;

/** The drawn width of a y-axis label; an estimate where text cannot be measured. */
export function measureYTickLabelWidth(label: string) {
  if (measureContext === undefined) {
    measureContext =
      typeof document !== "undefined" && "CanvasRenderingContext2D" in window
        ? document.createElement("canvas").getContext("2d")
        : null;
    if (measureContext)
      measureContext.font = `12px ${getComputedStyle(document.body).fontFamily}`;
  }
  return measureContext
    ? measureContext.measureText(label).width
    : label.length * 7;
}
