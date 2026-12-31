// นโยบายสิทธิ์การอบรม: ทุกหลักสูตรเป็นทางเลือก ไม่มีหลักสูตรใดใช้ล็อกคำสั่งหรือการเล่น
export const MANDATORY_TRAINING_COURSES = Object.freeze([]);
export const OPTIONAL_TRAINING_COURSES = Object.freeze(["mandatory1", "mandatory2", "analysis"]);

export function isMandatoryTrainingComplete(_completedCourses = []) {
  // คงชื่อฟังก์ชันเดิมไว้เพื่อให้ส่วนอื่นเรียกได้ แต่ไม่มีเงื่อนไขภาคบังคับอีกต่อไป
  return true;
}

export function nextMandatoryTrainingCourse(completedCourses = []) {
  const completed = new Set(Array.isArray(completedCourses) ? completedCourses : []);
  return ["mandatory1", "mandatory2"].find(course => !completed.has(course)) || null;
}

export function isOptionalTrainingCourse(courseType) {
  return OPTIONAL_TRAINING_COURSES.includes(String(courseType || "").toLowerCase());
}

export function requiresTraining(_commandName, _userId, _mandatoryPassed) {
  // การอบรมเป็นกิจกรรมสมัครใจเท่านั้น ไม่บล็อกคำสั่ง ปุ่ม เมนู หรือแบบฟอร์มใด ๆ
  return false;
}
