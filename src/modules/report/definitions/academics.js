import { z } from "zod";
import mongoose from "mongoose";
import Student from "../../student/student.model.js";
import StudentEnrollment from "../../student-enrollment/studentEnrollment.model.js";
import StudentAttendance from "../../student-attendance/studentAttendance.model.js";
import ExamResult from "../../exam-result/examResult.model.js";
import Exam from "../../exam/exam.model.js";
import ClassModel from "../../class/class.model.js";
import Section from "../../section/section.model.js";
import ApiError from "../../../shared/ApiError.js";
import { getActiveAcademicYear } from "../../academic-year/academicYear.service.js";
import { dateRangeFields, withDateOrder, dayBounds, objectId, DATE_FILTERS, titleCase } from "./helpers.js";

const STUDENT_STATUSES = Student.schema.path("status").enumValues;

const nameMap = async (Model, ids) => {
  const docs = await Model.find({ _id: { $in: ids } }).select("name").lean();
  return new Map(docs.map((d) => [String(d._id), d.name]));
};

const round1 = (n) => Math.round(n * 10) / 10;

export const academicReports = [
  {
    key: "STUDENT_LIST",
    title: "Student List",
    description: "Students with their class, section, roll number and contact phone.",
    module: "Students",
    permission: "student:list",
    filters: [
      { key: "status", label: "Status", kind: "select", options: STUDENT_STATUSES.map((v) => ({ value: v, label: titleCase(v) })) },
      { key: "classId", label: "Class", kind: "class" },
      { key: "sectionId", label: "Section", kind: "section" },
    ],
    schema: z.object({ status: z.enum(STUDENT_STATUSES).optional(), classId: objectId.optional(), sectionId: objectId.optional() }),
    async run(f, { limit }) {
      const year = await getActiveAcademicYear();
      const enrollmentFilter = { status: "ACTIVE", isDeleted: false };
      if (year) enrollmentFilter.academicYearId = year._id;

      const studentFilter = { isDeleted: false };
      if (f.status) studentFilter.status = f.status;

      // Narrowing by class/section means "currently enrolled there this academic year".
      if (f.classId || f.sectionId) {
        if (f.classId) enrollmentFilter.classId = f.classId;
        if (f.sectionId) enrollmentFilter.sectionId = f.sectionId;
        const narrowed = await StudentEnrollment.find(enrollmentFilter).select("studentId").lean();
        studentFilter._id = { $in: narrowed.map((e) => e.studentId) };
      }

      const [students, total] = await Promise.all([
        Student.find(studentFilter).sort("studentId").limit(limit).lean(),
        Student.countDocuments(studentFilter),
      ]);

      // Display lookup: each listed student's current enrollment. Built separately from the
      // narrowing filter above — never spread `undefined` into a Mongo query (it serialises to null).
      const displayFilter = { status: "ACTIVE", isDeleted: false, studentId: { $in: students.map((s) => s._id) } };
      if (year) displayFilter.academicYearId = year._id;
      const enrollments = await StudentEnrollment.find(displayFilter).select("studentId classId sectionId rollNumber").lean();
      const enrollmentByStudent = new Map(enrollments.map((e) => [String(e.studentId), e]));
      const [classNames, sectionNames] = await Promise.all([
        nameMap(ClassModel, [...new Set(enrollments.map((e) => String(e.classId)))]),
        nameMap(Section, [...new Set(enrollments.map((e) => String(e.sectionId)))]),
      ]);

      const rows = students.map((s) => {
        const e = enrollmentByStudent.get(String(s._id));
        return [
          s.studentId,
          s.personalInfo.fullName,
          titleCase(s.personalInfo.gender),
          e ? (classNames.get(String(e.classId)) ?? "") : "",
          e ? (sectionNames.get(String(e.sectionId)) ?? "") : "",
          e?.rollNumber ?? "",
          s.contactInfo?.phone ?? "",
          titleCase(s.status),
        ];
      });

      const [filterClass, filterSection] = await Promise.all([
        f.classId ? ClassModel.findById(f.classId).select("name").lean() : null,
        f.sectionId ? Section.findById(f.sectionId).select("name").lean() : null,
      ]);
      const filterSummary = [f.status ? `Status: ${titleCase(f.status)}` : "All statuses"];
      if (filterClass) filterSummary.push(`Class: ${filterClass.name}`);
      if (filterSection) filterSummary.push(`Section: ${filterSection.name}`);

      return {
        columns: [
          { key: "studentId", label: "Student ID", type: "string" },
          { key: "name", label: "Name", type: "string" },
          { key: "gender", label: "Gender", type: "string" },
          { key: "class", label: "Class", type: "string" },
          { key: "section", label: "Section", type: "string" },
          { key: "roll", label: "Roll", type: "string" },
          { key: "phone", label: "Phone", type: "string" },
          { key: "status", label: "Status", type: "string" },
        ],
        rows,
        summary: [{ label: "Students", value: total, type: "number" }],
        filterSummary,
      };
    },
  },

  {
    key: "STUDENT_ATTENDANCE",
    title: "Student Attendance",
    description: "Per-student attendance counts and percentage over a period. Draft registers are excluded.",
    module: "Attendance",
    permission: "attendance:list",
    filters: [...DATE_FILTERS, { key: "classId", label: "Class", kind: "class" }, { key: "sectionId", label: "Section", kind: "section" }],
    schema: withDateOrder(z.object({ ...dateRangeFields, classId: objectId.optional(), sectionId: objectId.optional() })),
    async run(f, { limit }) {
      const { start, end } = dayBounds(f);
      const match = { date: { $gte: start, $lte: end }, status: { $ne: "DRAFT" } };
      // Unlike find(), an aggregate $match does NOT cast strings to ObjectId — it must be done by hand.
      if (f.classId) match.classId = new mongoose.Types.ObjectId(f.classId);
      if (f.sectionId) match.sectionId = new mongoose.Types.ObjectId(f.sectionId);

      const count = (status) => ({ $sum: { $cond: [{ $eq: ["$attendanceStatus", status] }, 1, 0] } });
      const grouped = await StudentAttendance.aggregate([
        { $match: match },
        { $group: { _id: "$studentId", total: { $sum: 1 }, present: count("PRESENT"), absent: count("ABSENT"), late: count("LATE"), leave: count("LEAVE"), half: count("HALF_DAY"), holiday: count("HOLIDAY") } },
        { $sort: { _id: 1 } },
        { $limit: limit },
      ]);

      const students = await Student.find({ _id: { $in: grouped.map((g) => g._id) } }).select("studentId personalInfo.fullName").lean();
      const studentById = new Map(students.map((s) => [String(s._id), s]));

      let pctSum = 0;
      let pctCount = 0;
      const rows = grouped
        .map((g) => {
          const s = studentById.get(String(g._id));
          const workingDays = g.total - g.holiday; // holidays aren't school days
          // Present and late count fully, a half-day counts half; leave and absent count as not attended.
          const pct = workingDays > 0 ? round1(((g.present + g.late + g.half * 0.5) / workingDays) * 100) : 0;
          if (workingDays > 0) {
            pctSum += pct;
            pctCount += 1;
          }
          return [s?.studentId ?? "", s?.personalInfo.fullName ?? "", workingDays, g.present, g.absent, g.late, g.leave, g.half, pct];
        })
        .sort((a, b) => String(a[1]).localeCompare(String(b[1])));

      return {
        columns: [
          { key: "studentId", label: "Student ID", type: "string" },
          { key: "name", label: "Name", type: "string" },
          { key: "days", label: "Working days", type: "number" },
          { key: "present", label: "Present", type: "number" },
          { key: "absent", label: "Absent", type: "number" },
          { key: "late", label: "Late", type: "number" },
          { key: "leave", label: "Leave", type: "number" },
          { key: "half", label: "Half-day", type: "number" },
          { key: "pct", label: "Attendance", type: "percent" },
        ],
        rows,
        summary: [
          { label: "Students", value: rows.length, type: "number" },
          { label: "Average attendance", value: pctCount ? round1(pctSum / pctCount) : 0, type: "percent" },
          { label: "How it's calculated", value: "Attendance % = (Present + Late + ½ × Half-day) ÷ working days. Working days = all marked days except Holiday.", type: "string" },
        ],
        filterSummary: [`From ${f.from}`, `To ${f.to}`],
      };
    },
  },

  {
    key: "EXAM_RESULTS",
    title: "Exam Results",
    description: "Published results for one exam, ranked by percentage.",
    module: "Examination",
    permission: "result:read",
    filters: [{ key: "examId", label: "Exam", kind: "exam", required: true }],
    schema: z.object({ examId: objectId }),
    async run(f, { limit }) {
      const exam = await Exam.findById(f.examId).select("examName").lean();
      if (!exam) throw ApiError.notFound("Exam not found.");

      // Only PUBLISHED results: a draft result isn't final and must not leak through a report.
      const results = await ExamResult.find({ examId: f.examId, status: "PUBLISHED" }).sort({ percentage: -1 }).limit(limit).lean();
      const students = await Student.find({ _id: { $in: results.map((r) => r.studentId) } }).select("studentId personalInfo.fullName").lean();
      const studentById = new Map(students.map((s) => [String(s._id), s]));

      const rows = results.map((r, i) => {
        const s = studentById.get(String(r.studentId));
        return [r.position ?? i + 1, s?.studentId ?? "", s?.personalInfo.fullName ?? "", r.totalMarks, r.obtainedMarks, round1(r.percentage), r.grade, r.gpa];
      });

      const passed = results.filter((r) => r.grade !== "F").length;
      return {
        columns: [
          { key: "position", label: "Position", type: "number" },
          { key: "studentId", label: "Student ID", type: "string" },
          { key: "name", label: "Name", type: "string" },
          { key: "total", label: "Total marks", type: "number" },
          { key: "obtained", label: "Obtained", type: "number" },
          { key: "pct", label: "Percentage", type: "percent" },
          { key: "grade", label: "Grade", type: "string" },
          { key: "gpa", label: "GPA", type: "number" },
        ],
        rows,
        summary: [
          { label: "Students", value: results.length, type: "number" },
          { label: "Pass rate", value: results.length ? round1((passed / results.length) * 100) : 0, type: "percent" },
          { label: "Average", value: results.length ? round1(results.reduce((s, r) => s + r.percentage, 0) / results.length) : 0, type: "percent" },
        ],
        filterSummary: [`Exam: ${exam.examName}`],
      };
    },
  },
];
