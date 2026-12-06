// นโยบายสิทธิ์การอบรม: หลักสูตรครั้งที่ 1 และ 2 เป็นภาคบังคับ
// หลักสูตรครั้งที่ 3 (analysis) เป็นทางเลือกและไม่ใช้เป็นเงื่อนไขล็อกคำสั่ง
export const MANDATORY_TRAINING_COURSES = Object.freeze(["mandatory1", "mandatory2"]);
export const OPTIONAL_TRAINING_COURSES = Object.freeze(["analysis"]);

export function isMandatoryTrainingComplete(completedCourses = []) {
  const completed = new Set(Array.isArray(completedCourses) ? completedCourses : []);
  return MANDATORY_TRAINING_COURSES.every(course => completed.has(course));
}

export function nextMandatoryTrainingCourse(completedCourses = []) {
  const completed = new Set(Array.isArray(completedCourses) ? completedCourses : []);
  return MANDATORY_TRAINING_COURSES.find(course => !completed.has(course)) || null;
}

export function isOptionalTrainingCourse(courseType) {
  return OPTIONAL_TRAINING_COURSES.includes(String(courseType || "").toLowerCase());
}

export function requiresTraining(commandName, _userId, mandatoryPassed) {
  if (String(commandName || "").toLowerCase() === "learn") return false;
  return mandatoryPassed !== true;
}
