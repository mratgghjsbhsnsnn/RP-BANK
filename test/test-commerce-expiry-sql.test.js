// ทดสอบกับ SQLite จริง: แจ้งหมดอายุครั้งเดียว แม้ฐานข้อมูลจะเพิกเฉยการเปลี่ยนสถานะ
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { queueAndExpireCommerceRecords, deliverCommerceExpiryNotices } from "../src/economy/commerce-maintenance.js";

test("listing expiry notifies exactly once, including after a blocked update", async () => {
  const db = new DatabaseSync(":memory:");
  const schema = readFileSync(new URL("../src/core/schema.js", import.meta.url), "utf8");
  for (const t of ["trade_listings", "trade_deals", "commerce_expiry_notices"]) {
    db.exec(schema.match(new RegExp("create table if not exists " + t + " \\([\\s\\S]*?\\n\\s*\\);"))[0]);
  }
  db.exec("insert into trade_listings (id,seller_code,seller_id,title,price,qty,expires_at) values (12,'SP','u1','Nickel',1,1,datetime('now','-1 day'))");
  db.exec("create trigger block before update on trade_listings begin select raise(ignore); end");
  const q = async (sql, params = []) => db.prepare(sql).all(...params);
  const qBatch = async list => list.map(x => db.prepare(x.sql).all(...(x.params || [])));
  let sent = 0;
  const tick = async () => {
    await queueAndExpireCommerceRecords({ qBatch });
    await deliverCommerceExpiryNotices({ q, dm: async () => ++sent });
  };
  await tick(); await tick();
  assert.equal(sent, 0);
  db.exec("drop trigger block");
  await tick(); await tick(); await tick();
  assert.equal(sent, 1);
});
