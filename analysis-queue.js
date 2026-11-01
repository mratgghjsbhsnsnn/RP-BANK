/**
 * FIFO serialization for analysis jobs inside one bot process.
 * Duplicate keys share the same in-flight promise, and a failed job never
 * poisons the tail of the queue. Queue metadata is exposed for live status.
 */
export function createSerialQueue({ onError } = {}) {
  let tail = Promise.resolve();
  let pending = 0;
  let active = 0;
  let activeKey = null;
  const pendingKeys = [];
  const inFlight = new Map();

  function enqueue(key, task) {
    if (typeof task !== "function") throw new TypeError("analysis queue task must be a function");
    const id = String(key ?? "");
    const existing = inFlight.get(id);
    if (existing) return existing;

    pending++;
    pendingKeys.push(id);
    const job = tail.then(async () => {
      const index = pendingKeys.indexOf(id);
      if (index >= 0) pendingKeys.splice(index, 1);
      pending = Math.max(0, pending - 1);
      active++;
      activeKey = id;
      try {
        return await task();
      } finally {
        active = Math.max(0, active - 1);
        if (activeKey === id) activeKey = null;
      }
    });
    const result = job.finally(() => {
      if (inFlight.get(id) === result) inFlight.delete(id);
    });
    inFlight.set(id, result);

    tail = result.catch(error => {
      try { onError?.(error, id); }
      catch (hookError) { console.error("analysis queue error hook:", hookError?.message || hookError); }
    });
    return result;
  }

  function positionOf(key) {
    const id = String(key ?? "");
    if (activeKey === id) return 1;
    const index = pendingKeys.indexOf(id);
    return index < 0 ? 0 : index + (activeKey ? 2 : 1);
  }

  function status() {
    return { pending, active, size: inFlight.size, activeKey, pendingKeys: [...pendingKeys] };
  }

  return { enqueue, status, positionOf };
}
