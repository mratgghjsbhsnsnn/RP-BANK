import assert from "node:assert/strict";
import { enqueueAgentTask, agentQueueStats } from "../src/ai/agent-queue.js";

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
let active = 0, peak = 0;
const tasks = Array.from({ length: 8 }, (_, i) => enqueueAgentTask(async () => {
  active++; peak = Math.max(peak, active);
  await wait(8);
  active--;
  return i;
}));
const values = await Promise.all(tasks);
assert.deepEqual(values, [0, 1, 2, 3, 4, 5, 6, 7]);
assert.ok(peak <= agentQueueStats().maxActive);
assert.equal(agentQueueStats().active, 0);
assert.equal(agentQueueStats().waiting, 0);
{
  const releases = [];
  const blockers = Array.from({ length: agentQueueStats().maxActive }, () => enqueueAgentTask(() => new Promise(resolve => releases.push(resolve))));
  await wait(0);
  const waiting = enqueueAgentTask(() => "should-not-run", { maxWaitMs: 15 });
  await assert.rejects(waiting, /AGENT_QUEUE_WAIT_TIMEOUT/);
  for (const release of releases) release("released");
  await Promise.all(blockers);
  assert.equal(agentQueueStats().waiting, 0);
}
console.log("PASS agent queue: FIFO completion, bounded concurrency, queue timeout and drained queue");
