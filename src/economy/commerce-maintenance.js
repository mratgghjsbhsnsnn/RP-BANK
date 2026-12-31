// Durable commerce expiry notices and trade settlement recovery.
// Inject dependencies so this module can be tested without Discord or D1.

const safe = value => String(value ?? "").slice(0, 1800);

export async function queueAndExpireCommerceRecords({ qBatch, logTrade = async () => {} } = {}) {
  if (typeof qBatch !== "function") throw new TypeError("qBatch is required");

  const results = await qBatch([
    {
      sql: `insert or ignore into commerce_expiry_notices
        (entity_type,entity_id,recipient_id,expiry_key,content,status,next_attempt_at)
        select 'listing',id,seller_id,expires_at,
          'รายการสินค้า #' || id || ' (' || title || ') หมดอายุประกาศแล้ว · ใช้ /commerce open id:' || id || ' เพื่อต่ออายุใหม่',
          'pending',datetime('now')
        from trade_listings
        where status='active' and expires_at is not null and expires_at < datetime('now')
          and seller_id is not null and seller_id<>''`,
    },
    {
      sql: `update trade_listings set status='expired',updated_at=datetime('now')
        where status='active' and expires_at is not null and expires_at < datetime('now')
        returning id,title,seller_id,seller_code`,
    },
    {
      sql: `insert or ignore into commerce_expiry_notices
        (entity_type,entity_id,recipient_id,expiry_key,content,status,next_attempt_at)
        select 'deal',id,buyer_id,expires_at,
          'ดีล #' || id || ' หมดอายุโดยไม่ถึงขั้นเซ็นสัญญา จึงไม่มีผลทางการเงิน',
          'pending',datetime('now')
        from trade_deals
        where status in ('proposed','counter','agreed') and expires_at is not null
          and expires_at < datetime('now') and buyer_id is not null and buyer_id<>''
        union all
        select 'deal',id,seller_id,expires_at,
          'ดีล #' || id || ' หมดอายุโดยไม่ถึงขั้นเซ็นสัญญา จึงไม่มีผลทางการเงิน',
          'pending',datetime('now')
        from trade_deals
        where status in ('proposed','counter','agreed') and expires_at is not null
          and expires_at < datetime('now') and seller_id is not null and seller_id<>''`,
    },
    {
      sql: `update trade_deals set status='expired',updated_at=datetime('now')
        where status in ('proposed','counter','agreed') and expires_at is not null
          and expires_at < datetime('now')
        returning id`,
    },
    // ถ้าฐานข้อมูลปฏิเสธการเปลี่ยนสถานะแบบเงียบ (เช่น ประเทศถูกแช่แข็ง) ให้ลบแจ้งเตือนที่ยังไม่จริงออก
    // เพื่อให้แจ้งได้หนึ่งครั้งเมื่อหมดอายุจริงภายหลัง
    {
      sql: `delete from commerce_expiry_notices where status='pending' and (
        (entity_type='listing' and exists (select 1 from trade_listings l where l.id=entity_id and l.status='active'))
        or (entity_type='deal' and exists (select 1 from trade_deals d where d.id=entity_id and d.status in ('proposed','counter','agreed'))))`,
    },
  ]);

  const expiredListings = results?.[1] || [];
  const expiredDeals = results?.[3] || [];
  for (const row of expiredListings) {
    await logTrade("listing_expired", `ประกาศสินค้า #${row.id} หมดอายุ`, {
      listingId: Number(row.id), actorCode: row.seller_code || null,
    }).catch(() => {});
  }
  for (const row of expiredDeals) {
    await logTrade("deal_expired", `ดีล #${row.id} หมดอายุ`, { dealId: Number(row.id) }).catch(() => {});
  }
  return { expiredListings: expiredListings.length, expiredDeals: expiredDeals.length };
}

export async function deliverCommerceExpiryNotices({ q, dm, limit = 20, maxAttempts = 8 } = {}) {
  if (typeof q !== "function" || typeof dm !== "function") throw new TypeError("q and dm are required");
  const rows = await q(`update commerce_expiry_notices
    set status='sending',attempts=attempts+1,locked_at=datetime('now'),updated_at=datetime('now')
    where id in (
      select id from commerce_expiry_notices
      where (status='pending' and next_attempt_at<=datetime('now'))
         or (status='sending' and locked_at<=datetime('now','-5 minutes'))
      order by next_attempt_at,id limit ?
    ) returning *`, [Math.max(1, Math.min(100, Number(limit) || 20))]);

  let sent = 0, skipped = 0, failed = 0;
  for (const notice of rows) {
    let current = null;
    if (notice.entity_type === "listing") {
      [current] = await q("select status,expires_at from trade_listings where id=?", [notice.entity_id]);
    } else if (notice.entity_type === "deal") {
      [current] = await q("select status,expires_at from trade_deals where id=?", [notice.entity_id]);
    }
    if (!current || current.status !== "expired" || String(current.expires_at || "") !== String(notice.expiry_key || "")) {
      await q("update commerce_expiry_notices set status='cancelled',locked_at=null,updated_at=datetime('now') where id=? and status='sending'", [notice.id]);
      skipped++;
      continue;
    }

    let delivered = false;
    try {
      delivered = Boolean(await dm(notice.recipient_id, {
        content: safe(notice.content), allowedMentions: { parse: [] },
      }, true));
    } catch { delivered = false; }

    if (delivered) {
      await q(`update commerce_expiry_notices
        set status='sent',sent_at=datetime('now'),locked_at=null,last_error=null,updated_at=datetime('now')
        where id=? and status='sending'`, [notice.id]);
      sent++;
    } else {
      const attempts = Number(notice.attempts || 1);
      const delayMinutes = Math.min(60, 2 ** Math.max(0, attempts - 1));
      const status = attempts >= maxAttempts ? "failed" : "pending";
      await q(`update commerce_expiry_notices
        set status=?,next_attempt_at=datetime('now',?),locked_at=null,last_error='DELIVERY_FAILED',updated_at=datetime('now')
        where id=? and status='sending'`, [status, `+${delayMinutes} minutes`, notice.id]);
      failed++;
    }
  }
  return { claimed: rows.length, sent, skipped, failed };
}

export async function settleTradeStockOnce({ q, qBatch, deal } = {}) {
  if (typeof q !== "function" || typeof qBatch !== "function" || !deal) throw new TypeError("q, qBatch and deal are required");
  const id = Number(deal.id), listingId = Number(deal.listing_id), quantity = Number(deal.qty);
  if (!Number.isSafeInteger(id) || id <= 0 || !Number.isSafeInteger(listingId) || listingId <= 0 || !Number.isFinite(quantity) || quantity <= 0) return false;

  await qBatch([
    {
      sql: `insert or ignore into trade_stock_settlements (deal_id,listing_id,quantity)
        select ?,?,? where exists (
          select 1 from trade_deals where id=? and status='executing'
        ) and exists (
          select 1 from trade_listings where id=? and coalesce(qty_sold,0)+?<=qty
        )`,
      params: [id, listingId, quantity, id, listingId, quantity],
    },
    {
      sql: `update trade_listings
        set qty_sold=coalesce(qty_sold,0)+?,updated_at=datetime('now')
        where id=? and changes()=1`,
      params: [quantity, listingId],
    },
    {
      sql: `update trade_listings set status='sold',updated_at=datetime('now')
        where id=? and status='active' and coalesce(qty_sold,0)>=qty`,
      params: [listingId],
    },
  ]);

  const [row] = await q("select listing_id,quantity from trade_stock_settlements where deal_id=?", [id]);
  return Boolean(row && Number(row.listing_id) === listingId && Math.abs(Number(row.quantity) - quantity) < 1e-9);
}

export async function recoverExecutingDeals({ q, qBatch, dm, logTrade = async () => {}, limit = 10 } = {}) {
  if (typeof q !== "function" || typeof qBatch !== "function") throw new TypeError("q and qBatch are required");
  const stale = await q(`select * from trade_deals where status='executing'
    and updated_at<=datetime('now','-5 minutes') order by id limit ?`, [Math.max(1, Math.min(50, Number(limit) || 10))]);
  let recovered = 0, reverted = 0, waiting = 0;
  for (const deal of stale) {
    const reference = `trade:deal:${deal.id}`;
    const [ledger] = await q("select id from treasury_ledger where ref=? limit 1", [reference]);
    if (!ledger) {
      const restored = await q("update trade_deals set status='signed',updated_at=datetime('now') where id=? and status='executing' returning id", [deal.id]);
      if (restored.length) reverted++;
      continue;
    }

    const stockReady = await settleTradeStockOnce({ q, qBatch, deal });
    if (!stockReady) { waiting++; continue; }
    const completed = await q(`update trade_deals set status='executed',exec_at=coalesce(exec_at,datetime('now')),
      updated_at=datetime('now') where id=? and status='executing' returning id`, [deal.id]);
    if (!completed.length) continue;
    recovered++;
    await logTrade("deal_executed", `กู้คืนสถานะส่งมอบดีล #${deal.id} หลังระบบสะดุด`, {
      dealId: Number(deal.id), listingId: Number(deal.listing_id), actorCode: deal.seller_code || null,
      actorId: deal.seller_id || null, amount: Number(deal.total_usd || 0),
    }).catch(() => {});
    if (typeof dm === "function") {
      const content = `ระบบกู้คืนการส่งมอบดีล #${deal.id} แล้ว · ธุรกรรมการเงินถูกบันทึกแล้วและปรับสต็อกเรียบร้อย`;
      for (const uid of [deal.buyer_id, deal.seller_id].filter(Boolean)) {
        await dm(uid, { content, allowedMentions: { parse: [] } }, true).catch(() => {});
      }
    }
  }
  return { recovered, reverted, waiting };
}

export function retryDelayMinutes(attempt) {
  return Math.min(60, 2 ** Math.max(0, Number(attempt || 1) - 1));
}
