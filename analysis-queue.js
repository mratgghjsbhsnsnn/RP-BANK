/**
 * FIFO serialization for analysis jobs inside one bot process.
 * Duplicate keys share the same in-flight promise, and a failed job never
 * poisons the tail of the queue.
 */
export function createSerialQueue({ onError } = {}) {
  let tail = Promise.resolve();
  let pending = 0;
  let active = 0;
  const inFlight = new Map();

  function enqueue(key, task) {
    if (typeof task !== "function") throw new TypeError("analysis queue task must be a function");
    const id = String(key ?? "");
    const existing = inFlight.get(id);
    if (existing) return existing;

    pending++;
    const job = tail.then(async () => {
      pending = Math.max(0, pending - 1);
      active++;
      try {
        return await task();
      } finally {
        active = Math.max(0, active - 1);
      }
    });
    const result = job.finally(() => {
      if (inFlight.get(id) === result) inFlight.delete(id);
    });
    inFlight.set(id, result);

    // Keep the chain alive after a failed task while preserving the rejection
    // for the caller that owns this specific job.
    tail = result.catch(error => {
      try { onError?.(error, id); }
      catch (hookError) { console.error("analysis queue error hook:", hookError?.message || hookError); }
    });
    return result;
  }

  function status() {
    return { pending, active, size: inFlight.size };
  }

  return { enqueue, status };
}
