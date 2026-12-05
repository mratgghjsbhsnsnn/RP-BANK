// ทุกบัญชีต้องผ่านหลักสูตรฉบับปัจจุบันก่อนใช้คำสั่งอื่น
export function requiresTraining(commandName, _userId, passed) {
  if (String(commandName || "").toLowerCase() === "learn") return false;
  return passed !== true;
}
