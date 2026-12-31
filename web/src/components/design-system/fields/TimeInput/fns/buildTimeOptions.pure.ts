export function buildTimeOptions(stepMinutes: 15 | 30 | 60): readonly string[] {
  const options: string[] = [];
  for (let total = 0; total < 24 * 60; total += stepMinutes) {
    const hours = Math.floor(total / 60);
    const minutes = total % 60;
    options.push(
      `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`,
    );
  }
  return options;
}
