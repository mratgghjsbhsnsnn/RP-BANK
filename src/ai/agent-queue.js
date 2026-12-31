// Shared bounded FIFO for every Personal Agent model call (chat, API test, and routines).
// A single bot instance never opens an unbounded burst of provider requests.
const MAX_ACTIVE = Math.max(1, Math.min(4, Number(process.env.AGENT_WORKER_CONCURRENCY) || 2));
const MAX_WAITING = Math.max(5, Math.min(40, Number(process.env.AGENT_MAX_QUEUED) || 16));
const DEFAULT_MAX_WAIT_MS = Math.max(60_000, Math.min(12 * 60_000, Number(process.env.AGENT_QUEUE_WAIT_MS) || 8 * 60_000));
let active = 0;
const waiting = [];

function drain() {
  while (active < MAX_ACTIVE && waiting.length) {
    const item = waiting.shift();
    if (item.timer) clearTimeout(item.timer);
    active++;
    Promise.resolve().then(item.task).then(item.resolve, item.reject).finally(() => {
      active = Math.max(0, active - 1);
      drain();
    });
  }
}

export function enqueueAgentTask(task, { onQueued = null, maxWaitMs = DEFAULT_MAX_WAIT_MS } = {}) {
  if (typeof task !== "function") return Promise.reject(new TypeError("Agent task must be a function"));
  if (active >= MAX_ACTIVE && waiting.length >= MAX_WAITING) {
    const error = new Error("AGENT_QUEUE_FULL");
    error.status = 429;
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    const item = { task, resolve, reject, timer: null };
    const position = active < MAX_ACTIVE && waiting.length === 0 ? 0 : waiting.length + 1;
    waiting.push(item);
    if (position > 0) {
      try { onQueued?.(position, agentQueueStats()); } catch { /* UI updates must not break queueing */ }
      const timeout = Math.max(0, Number(maxWaitMs) || 0);
      if (timeout) item.timer = setTimeout(() => {
        const index = waiting.indexOf(item);
        if (index < 0) return;
        waiting.splice(index, 1);
        const error = new Error("AGENT_QUEUE_WAIT_TIMEOUT");
        error.status = 408;
        reject(error);
        drain();
      }, timeout);
    }
    drain();
  });
}

export function agentQueueStats() {
  return { active, waiting: waiting.length, maxActive: MAX_ACTIVE, maxWaiting: MAX_WAITING };
}

// Let the D1 routine scheduler claim only work that can start immediately.
// Interactive requests already waiting in FIFO always keep their place.
export function availableAgentSlots() {
  return waiting.length ? 0 : Math.max(0, MAX_ACTIVE - active);
}
