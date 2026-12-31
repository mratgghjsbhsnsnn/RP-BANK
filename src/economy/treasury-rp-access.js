// สิทธิ์ตัดสินรายการใช้เงินจากโรล: เฉพาะผู้เขียนข้อความต้นทางเท่านั้น
export function mayDecideRpSpend(row, userId) {
  if (row?.user_id == null || userId == null) return false;
  return String(row.user_id) === String(userId);
}
