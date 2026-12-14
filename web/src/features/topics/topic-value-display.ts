/** Share of all traces in the window, so groups sum their topics and views agree. */
export function shareLabel(count: number, total: number) {
  if (total <= 0 || count <= 0) return "0%";
  const percent = (count / total) * 100;
  if (percent < 0.1) return "<0.1%";
  // One decimal below 10%, so small topics still differ: 0.4%, 2.5%, 12%.
  return percent < 10
    ? `${Number(percent.toFixed(1))}%`
    : `${Math.round(percent)}%`;
}

/** Sizes read as a share of all traces, with the trace count as their secondary line. */
export function topicValue(count: number, total: number) {
  return {
    primary: shareLabel(count, total),
    secondary: `${count.toLocaleString()} traces`,
  };
}
