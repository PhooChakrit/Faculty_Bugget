/**
 * ภาควิชาในคณะวิทยาศาสตร์ — ชื่อตรงกับ AFF_name ในฐานข้อมูลบุคลากรของคณะ
 * value คือค่าที่เก็บใน Project.department และ DepartmentHeadAssignment.department
 * ห้ามเปลี่ยน value ของรายการที่ใช้ไปแล้ว (แก้ label ได้)
 */
export const departmentOptions = [
  { value: "math", label: "ภาควิชาคณิตศาสตร์และวิทยาการคอมพิวเตอร์" },
  { value: "chem", label: "ภาควิชาเคมี" },
  { value: "chemtech", label: "ภาควิชาเคมีเทคนิค" },
  { value: "microbio", label: "ภาควิชาจุลชีววิทยา" },
  { value: "bio", label: "ภาควิชาชีววิทยา" },
  { value: "biochem", label: "ภาควิชาชีวเคมี" },
  { value: "imaging", label: "ภาควิชาเทคโนโลยีทางภาพและการพิมพ์" },
  { value: "foodtech", label: "ภาควิชาเทคโนโลยีทางอาหาร" },
  { value: "geo", label: "ภาควิชาธรณีวิทยา" },
  { value: "botany", label: "ภาควิชาพฤกษศาสตร์" },
  { value: "phy", label: "ภาควิชาฟิสิกส์" },
  { value: "matsci", label: "ภาควิชาวัสดุศาสตร์" },
  { value: "marine", label: "ภาควิชาวิทยาศาสตร์ทางทะเล" },
  { value: "envsci", label: "ภาควิชาวิทยาศาสตร์สิ่งแวดล้อม" },
];

// ค่าจากช่วงทดสอบ — ไม่มีภาควิชานี้จริง เลือกใหม่ไม่ได้ แต่ยังแสดงชื่อในโครงการเก่า
const retiredDepartments = [
  { value: "sci", label: "ภาควิชาวิทยาศาสตร์ (เดิม)" },
];

export function isDepartment(value: string): boolean {
  return departmentOptions.some((d) => d.value === value);
}

/** ชื่อภาควิชาสำหรับแสดงผล — ค่าที่ไม่รู้จักคืนค่าเดิม */
export function departmentLabel(value: string | null | undefined): string {
  if (!value) return "";
  return (
    [...departmentOptions, ...retiredDepartments].find((d) => d.value === value)
      ?.label ?? value
  );
}
