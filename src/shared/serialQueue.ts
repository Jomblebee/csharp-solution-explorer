// Runs async tasks one after another. Used for builds: two `dotnet build` processes that share a
// referenced project write the same files under its obj/ and bin/ and fail with "used by another
// process" (CS2012, MSB3883, MSB4018), which is exactly what a Test Explorer "Run All" over several
// test projects, or F5 during a test run, used to start.

export interface SerialQueue {
  /** Runs `task` once every task queued before it has settled; resolves or rejects with its result. */
  run<T>(task: () => Promise<T>): Promise<T>;
  /** True while a task runs or waits, so a caller can say it is waiting rather than show nothing. */
  readonly busy: boolean;
}

export function createSerialQueue(): SerialQueue {
  let tail: Promise<unknown> = Promise.resolve();
  let pending = 0;
  return {
    run<T>(task: () => Promise<T>): Promise<T> {
      pending++;
      // A failed task must not stop the ones behind it, so the chain continues either way.
      const result = tail.then(task, task);
      tail = result.then(
        () => undefined,
        () => undefined,
      );
      void tail.then(() => {
        pending--;
      });
      return result;
    },
    get busy(): boolean {
      return pending > 0;
    },
  };
}
