// ส่ง Embed ยืนยันในห้อง/เธรดเดียวกับข้อความโรล ไม่ใช้ DM
export async function sendRpSpendPrompt(message, payload) {
  try {
    const reply = await message.reply(payload);
    if (reply) return reply;
  } catch { /* ลองส่งเป็นข้อความใหม่ในห้องเดิม */ }
  try {
    return await message.channel.send(payload);
  } catch {
    return null;
  }
}
