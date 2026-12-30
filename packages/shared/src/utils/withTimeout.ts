/**
 * Races `promise` against a timeout of `timeoutMs` milliseconds.
 * Clears the timer on settlement and prevents unhandled rejections if
 * `promise` rejects after the timeout has already fired.
 */
export function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  onTimeout:
    | string
    | (() => Error) = `Operation timed out after ${timeoutMs}ms`,
): Promise<T> {
  promise.catch(() => {});
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        typeof onTimeout === "function" ? onTimeout() : new Error(onTimeout),
      );
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}
