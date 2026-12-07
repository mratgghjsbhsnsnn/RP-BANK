// FIFO queue for Ani replies. One worker per channel keeps response order stable.
export function createAniMessageQueue({ maxPending = 12, onIdle = null } = {}) {
  const limit = Math.max(1, Math.min(100, Math.floor(Number(maxPending) || 12)));
  const pending = [];
  let running = false;

  async function drain() {
    if (running) return;
    running = true;
    try {
      while (pending.length) {
        const item = pending.shift();
        try {
          const value = await item.task();
          item.resolve({ ok: true, value });
        } catch (error) {
          item.resolve({ ok: false, error });
        }
      }
    } finally {
      running = false;
      try { onIdle?.(); } catch { /* cleanup must not break queue processing */ }
      // A task may be enqueued during an idle callback in an embedding runtime.
      if (pending.length) void drain();
    }
  }

  return {
    get pendingCount() { return pending.length; },
    get isRunning() { return running; },
    enqueue(task) {
      if (typeof task !== "function") throw new TypeError("Ani queue task must be a function");
      if (pending.length >= limit) {
        return { accepted: false, position: null, promise: Promise.resolve({ ok: false, reason: "queue_full" }) };
      }
      const position = pending.length + (running ? 1 : 0) + 1;
      let resolve;
      const promise = new Promise(done => { resolve = done; });
      pending.push({ task, resolve });
      void drain();
      return { accepted: true, position, promise };
    },
  };
}
