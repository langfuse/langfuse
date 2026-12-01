/** CPU milliseconds consumed on this thread since the start of a synchronous shadow stage. */
export function threadCpuMsSince(start: NodeJS.CpuUsage): number {
  const { user, system } = process.threadCpuUsage(start);
  return (user + system) / 1000;
}
