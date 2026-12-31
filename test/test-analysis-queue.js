import assert from "node:assert/strict";
import { createSerialQueue } from "../src/ai/analysis-queue.js";

const errors = [];
const queue = createSerialQueue({ onError: (error, key) => errors.push(`${key}:${error.message}`) });
const order = [];
let releaseFirst;
const firstGate = new Promise(resolve => { releaseFirst = resolve; });

const first = queue.enqueue("first", async () => {
  order.push("first:start");
  await firstGate;
  order.push("first:end");
  return 1;
});
const duplicate = queue.enqueue("first", async () => {
  order.push("duplicate:unexpected");
  return 99;
});
const second = queue.enqueue("second", async () => {
  order.push("second:start");
  order.push("second:end");
  return 2;
});

assert.equal(first, duplicate, "same in-flight key must share one promise");
assert.deepEqual(queue.status(), { pending: 2, active: 0, size: 2, activeKey: null, pendingKeys: ["first", "second"] });
assert.equal(queue.positionOf("first"), 1);
assert.equal(queue.positionOf("second"), 2);
await Promise.resolve();
assert.deepEqual(order, ["first:start"], "second task must wait for the first task");
releaseFirst();
assert.deepEqual(await Promise.all([first, duplicate, second]), [1, 1, 2]);
assert.deepEqual(order, ["first:start", "first:end", "second:start", "second:end"]);
assert.deepEqual(queue.status(), { pending: 0, active: 0, size: 0, activeKey: null, pendingKeys: [] });

await assert.rejects(queue.enqueue("fails", async () => { throw new Error("expected failure"); }), /expected failure/);
assert.equal(await queue.enqueue("after-failure", async () => "ok"), "ok", "queue must continue after a failed job");
assert.deepEqual(errors, ["fails:expected failure"]);
assert.equal(await queue.enqueue("first", async () => 3), 3, "completed keys may be enqueued again");

console.log("PASS FIFO order, duplicate coalescing, failure recovery, and queue cleanup");
