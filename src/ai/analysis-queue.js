/**
 * Serialization for analysis jobs inside one bot process (v3.0: priority lane).
 * - FIFO inside each lane; a priority job (urgent /analyze) runs before every queued
 *   normal job but never interrupts the job that is already running.
 * - Duplicate keys share the same in-flight promise; a duplicate priority request
 *   promotes a still-waiting job to the priority lane.
 * - A failed job never poisons the queue. Queue metadata is exposed for live status.
 */
export function createSerialQueue({ onError } = {}) {
  const waiting = [];              // { id, task, priority, resolve, reject }
  const inFlight = new Map();      // id -> promise shared by duplicate callers
  let active = 0;
  let activeKey = null;
  let draining = false;

  function insert(entry) {
    if (entry.priority) {
      let at = 0;
      while (at < waiting.length && waiting[at].priority) at++;
      waiting.splice(at, 0, entry);
    } else waiting.push(entry);
  }

  async function drain() {
    if (draining) return;
    draining = true;
    try {
      while (waiting.length) {
        const entry = waiting.shift();
        active++;
        activeKey = entry.id;
        try { entry.resolve(await entry.task()); }
        catch (error) {
          entry.reject(error);
          try { onError?.(error, entry.id); }
          catch (hookError) { console.error("analysis queue error hook:", hookError?.message || hookError); }
        } finally {
          active = Math.max(0, active - 1);
          if (activeKey === entry.id) activeKey = null;
        }
      }
    } finally { draining = false; }
  }

  function enqueue(key, task, { priority = false } = {}) {
    if (typeof task !== "function") throw new TypeError("analysis queue task must be a function");
    const id = String(key ?? "");
    const existing = inFlight.get(id);
    if (existing) {
      if (priority) {
        const at = waiting.findIndex(item => item.id === id);
        if (at > 0 || (at === 0 && !waiting[0].priority)) {
          const [entry] = waiting.splice(at, 1);
          entry.priority = true;
          insert(entry);
        }
      }
      return existing;
    }
    let entry;
    const job = new Promise((resolve, reject) => { entry = { id, task, priority: !!priority, resolve, reject }; });
    const result = job.finally(() => { if (inFlight.get(id) === result) inFlight.delete(id); });
    result.catch(() => {});        // rejection is delivered to the caller; keep the tracking chain quiet
    inFlight.set(id, result);
    insert(entry);
    Promise.resolve().then(drain);
    return result;
  }

  function positionOf(key) {
    const id = String(key ?? "");
    if (activeKey === id) return 1;
    const index = waiting.findIndex(item => item.id === id);
    return index < 0 ? 0 : index + (activeKey ? 2 : 1);
  }

  function status() {
    return { pending: waiting.length, active, size: inFlight.size, activeKey, pendingKeys: waiting.map(item => item.id) };
  }

  return { enqueue, status, positionOf };
}
