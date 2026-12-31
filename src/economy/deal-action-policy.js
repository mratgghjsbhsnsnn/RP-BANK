// นโยบายปุ่มดีลการค้าแบบ pure function แยกจาก Discord.js เพื่อทดสอบทุกบทบาทได้
export function dealActionSpecs(deal, viewerId) {
  if (!deal || viewerId == null) return [];
  const uid = String(viewerId);
  const buyer = String(deal.buyer_id || "");
  const seller = String(deal.seller_id || "");
  const isBuyer = uid === buyer;
  const isSeller = uid === seller;
  if (!isBuyer && !isSeller) return [];

  const status = String(deal.status || "");
  const actions = [];
  if (["proposed", "counter"].includes(status)) {
    // ผู้ขายตอบรับข้อเสนอของผู้ซื้อได้โดยตรง เฉพาะเมื่อผู้ซื้อยอมรับราคาปัจจุบันแล้ว
    if (isSeller && Number(deal.buyer_ok || 0) === 1 && Number(deal.seller_ok || 0) !== 1) {
      actions.push({ id: "ok", label: "ตกลงราคา (ผู้ขาย)", style: "success", emoji: "✅" });
    }
    const sellerHasDedicatedAccept = isSeller
      && Number(deal.buyer_ok || 0) === 1
      && Number(deal.seller_ok || 0) !== 1;
    if (!sellerHasDedicatedAccept) {
      const accepted = isBuyer ? Number(deal.buyer_ok || 0) === 1 : Number(deal.seller_ok || 0) === 1;
      actions.push({
        id: "by",
        label: accepted ? "ยอมรับข้อเสนอแล้ว" : "รับข้อเสนอปัจจุบัน",
        style: "secondary",
        emoji: "🤝",
        disabled: accepted,
      });
    }
    actions.push({ id: "cn", label: "ปฏิเสธ", style: "danger", emoji: "✖" });
    actions.push({ id: "cx", label: "ยกเลิกดีล", style: "secondary" });
    return actions;
  }

  if (status === "agreed") {
    const signed = isBuyer ? Number(deal.buyer_signed || 0) === 1 : Number(deal.seller_signed || 0) === 1;
    actions.push({
      id: "sg",
      label: signed ? "ลงนามแล้ว" : "เซ็นสัญญา",
      style: "primary",
      emoji: "✍️",
      disabled: signed,
    });
    actions.push({ id: "cx", label: "ยกเลิกดีล", style: "secondary" });
    return actions;
  }

  if (status === "signed" && isSeller) {
    actions.push({ id: "ex", label: "ผู้ขายส่งมอบ", style: "success", emoji: "📦" });
  }
  return actions;
}

export function counterAcceptance(deal, actorId) {
  const uid = String(actorId);
  return {
    buyerOk: String(deal.buyer_id) === uid ? 1 : 0,
    sellerOk: String(deal.seller_id) === uid ? 1 : 0,
  };
}

export function signatureStateAfter(deal, actorId) {
  const uid = String(actorId);
  const buyerSigned = Number(deal.buyer_signed || 0) || (String(deal.buyer_id) === uid ? 1 : 0);
  const sellerSigned = Number(deal.seller_signed || 0) || (String(deal.seller_id) === uid ? 1 : 0);
  return { buyerSigned, sellerSigned, complete: Boolean(buyerSigned && sellerSigned) };
}
