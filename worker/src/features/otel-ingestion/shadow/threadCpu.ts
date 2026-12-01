export type ShadowDecodeCpu = { parseMs?: number; assembleMs?: number };

/** Count only CPU on the thread doing the synchronous work for this sample. */
export function measureShadowCpu<T>(
  sample: ShadowDecodeCpu | undefined,
  field: keyof ShadowDecodeCpu,
  work: () => T,
): T {
  if (!sample) return work();
  const start = process.threadCpuUsage();
  const result = work();
  const { user, system } = process.threadCpuUsage(start);
  sample[field] = (user + system) / 1000;
  return result;
}
