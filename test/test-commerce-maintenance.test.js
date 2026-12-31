import test from "node:test";
import assert from "node:assert/strict";
import {
  queueAndExpireCommerceRecords,
  deliverCommerceExpiryNotices,
  settleTradeStockOnce,
  retryDelayMinutes,
} from "../src/economy/commerce-maintenance.js";

test("expiry transition and outbox creation are batched atomically", async () => {
  let batch = null;
  const logs = [];
  const result = await queueAndExpireCommerceRecords({
    qBatch: async statements => {
      batch = statements;
      return [[], [{ id: 12, title: "Nickel", seller_id: "seller-1", seller_code: "SP" }], [], [{ id: 77 }]];
    },
    logTrade: async (kind, detail, meta) => logs.push({ kind, detail, meta }),
  });
  assert.equal(batch.length, 5);
  assert.match(batch[0].sql, /insert or ignore into commerce_expiry_notices/);
  assert.match(batch[1].sql, /returning id,title,seller_id,seller_code/i);
  assert.match(batch[2].sql, /union all/i);
  assert.match(batch[3].sql, /status='expired'/);
  assert.deepEqual(result, { expiredListings: 1, expiredDeals: 1 });
  assert.equal(logs.length, 2);
});

test("a sent expiry notice is not claimed or delivered again", async () => {
  let claims = 0;
  let deliveryCount = 0;
  const updates = [];
  const q = async (sql, params) => {
    if (/update commerce_expiry_notices[\s\S]*returning \*/i.test(sql)) {
      claims++;
      if (claims === 1) return [{
        id: 5, entity_type: "listing", entity_id: 12, recipient_id: "seller-1",
        expiry_key: "2026-12-20 10:00:00", content: "expired notice", attempts: 1,
      }];
      return [];
    }
    if (/select status,expires_at from trade_listings/i.test(sql)) return [{ status: "expired", expires_at: "2026-12-20 10:00:00" }];
    if (/update commerce_expiry_notices/i.test(sql)) { updates.push({ sql, params }); return []; }
    throw new Error("Unexpected query: " + sql);
  };
  const dm = async () => { deliveryCount++; return true; };
  const first = await deliverCommerceExpiryNotices({ q, dm });
  const second = await deliverCommerceExpiryNotices({ q, dm });
  assert.deepEqual(first, { claimed: 1, sent: 1, skipped: 0, failed: 0 });
  assert.deepEqual(second, { claimed: 0, sent: 0, skipped: 0, failed: 0 });
  assert.equal(deliveryCount, 1);
  assert.equal(updates.length, 1);
  assert.match(updates[0].sql, /status='sent'/);
});

test("failed delivery is deferred with bounded retry and not spammed each tick", async () => {
  let update = null;
  const q = async sql => {
    if (/update commerce_expiry_notices[\s\S]*returning \*/i.test(sql)) return [{
      id: 8, entity_type: "deal", entity_id: 4, recipient_id: "buyer-1",
      expiry_key: "2026-12-20 10:00:00", content: "expired deal", attempts: 2,
    }];
    if (/select status,expires_at from trade_deals/i.test(sql)) return [{ status: "expired", expires_at: "2026-12-20 10:00:00" }];
    if (/update commerce_expiry_notices/i.test(sql)) { update = sql; return []; }
    throw new Error("Unexpected query: " + sql);
  };
  const result = await deliverCommerceExpiryNotices({ q, dm: async () => false });
  assert.deepEqual(result, { claimed: 1, sent: 0, skipped: 0, failed: 1 });
  assert.match(update, /status=\?/);
  assert.equal(retryDelayMinutes(2), 2);
  assert.equal(retryDelayMinutes(99), 60);
});

test("stock settlement uses a unique deal key and checks the stored settlement", async () => {
  const batches = [];
  const qBatch = async statements => { batches.push(statements); return []; };
  const q = async (sql, params) => {
    assert.match(sql, /trade_stock_settlements/);
    assert.deepEqual(params, [44]);
    return [{ listing_id: 12, quantity: 3 }];
  };
  const ok = await settleTradeStockOnce({ q, qBatch, deal: { id: 44, listing_id: 12, qty: 3 } });
  assert.equal(ok, true);
  assert.equal(batches.length, 1);
  assert.match(batches[0][0].sql, /insert or ignore/i);
  assert.match(batches[0][1].sql, /changes\(\)=1/);
  assert.match(batches[0][2].sql, /status='sold'/);
});

test("a listing renewed before delivery cancels its stale expiry notice", async () => {
  let statusUpdate = null;
  let deliveryCount = 0;
  const q = async sql => {
    if (/update commerce_expiry_notices[\s\S]*returning \*/i.test(sql)) return [{
      id: 9, entity_type: "listing", entity_id: 12, recipient_id: "seller-1",
      expiry_key: "2026-12-20 10:00:00", content: "old expiry notice", attempts: 1,
    }];
    if (/select status,expires_at from trade_listings/i.test(sql)) return [{ status: "active", expires_at: "2026-12-23 10:00:00" }];
    if (/update commerce_expiry_notices/i.test(sql)) { statusUpdate = sql; return []; }
    throw new Error("Unexpected query: " + sql);
  };
  const result = await deliverCommerceExpiryNotices({ q, dm: async () => { deliveryCount++; return true; } });
  assert.deepEqual(result, { claimed: 1, sent: 0, skipped: 1, failed: 0 });
  assert.equal(deliveryCount, 0);
  assert.match(statusUpdate, /status='cancelled'/);
});

test("stock settlement refuses to report success without a durable settlement row", async () => {
  const qBatch = async () => [];
  const q = async () => [];
  const ok = await settleTradeStockOnce({ q, qBatch, deal: { id: 45, listing_id: 12, qty: 999 } });
  assert.equal(ok, false);
});
