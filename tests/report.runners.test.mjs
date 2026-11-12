import assert from "node:assert/strict";
import { test } from "node:test";
import mongoose from "mongoose";
import { findTemplate, REPORT_TEMPLATES } from "../src/modules/report/definitions/index.js";
import Transaction from "../src/modules/transaction/transaction.model.js";
import Payment from "../src/modules/payment/payment.model.js";
import StudentFee from "../src/modules/student-fee/studentFee.model.js";
import Expense from "../src/modules/expense/expense.model.js";
import Student from "../src/modules/student/student.model.js";
import StudentEnrollment from "../src/modules/student-enrollment/studentEnrollment.model.js";
import StudentAttendance from "../src/modules/student-attendance/studentAttendance.model.js";
import ExamResult from "../src/modules/exam-result/examResult.model.js";
import Exam from "../src/modules/exam/exam.model.js";
import ClassModel from "../src/modules/class/class.model.js";
import Section from "../src/modules/section/section.model.js";
import AcademicYear from "../src/modules/academic-year/academicYear.model.js";
import BookIssue from "../src/modules/book-issue/bookIssue.model.js";
import LibrarySetting from "../src/modules/library-setting/librarySetting.model.js";
import TransportAssignment from "../src/modules/transport-assignment/transportAssignment.model.js";
import TransportRoute from "../src/modules/transport-route/transportRoute.model.js";
import HostelAllocation from "../src/modules/hostel-allocation/hostelAllocation.model.js";
import Hostel from "../src/modules/hostel/hostel.model.js";

/* A fake query: every builder method returns itself, awaiting it yields `data`. */
const chain = (data) => {
  const c = { sort: () => c, limit: () => c, lean: () => c, select: () => c, populate: () => c, then: (res, rej) => Promise.resolve(data).then(res, rej) };
  return c;
};
const calls = {};
const stub = (Model, method, data, tag) => {
  const key = tag ?? `${Model.modelName}.${method}`;
  calls[key] = []; // re-stubbing starts a fresh recording, so one test can't see another test's queries
  Model[method] = (...args) => {
    calls[key].push(args);
    return chain(typeof data === "function" ? data(...args) : data);
  };
};

const oid = () => new mongoose.Types.ObjectId();
const S1 = { _id: oid(), studentId: "STU-1", personalInfo: { fullName: "Rina Akter", gender: "FEMALE" }, contactInfo: { phone: "0171" }, status: "ACTIVE" };
const S2 = { _id: oid(), studentId: "STU-2", personalInfo: { fullName: "Karim Mia", gender: "MALE" }, contactInfo: { phone: "0172" }, status: "ACTIVE" };
const ctx = { limit: 5001 };

/** Every runner must return rows whose width matches its columns — or every export is corrupt. */
const assertShape = (result) => {
  assert.ok(result.columns.length > 0);
  for (const row of result.rows) assert.equal(row.length, result.columns.length, `row width ${row.length} != ${result.columns.length} columns`);
  assert.ok(Array.isArray(result.summary));
  assert.ok(Array.isArray(result.filterSummary));
  for (const c of result.columns) assert.ok(["string", "number", "money", "percent", "date"].includes(c.type));
};

test("FINANCIAL_SUMMARY: only COMPLETED transactions; income/expense/net computed correctly", async () => {
  stub(Transaction, "aggregate", [
    { _id: { type: "INCOME", source: "STUDENT_FEE_PAYMENT" }, count: 3, total: 4500 },
    { _id: { type: "INCOME", source: "LIBRARY_FINE" }, count: 1, total: 50 },
    { _id: { type: "EXPENSE", source: "SALARY_PAYMENT" }, count: 2, total: 3000 },
  ]);
  const r = await findTemplate("FINANCIAL_SUMMARY").run({ from: "2026-01-01", to: "2026-01-31" }, ctx);
  assertShape(r);
  assert.equal(calls["Transaction.aggregate"][0][0][0].$match.status, "COMPLETED", "reversed entries must be excluded");
  const get = (label) => r.summary.find((s) => s.label === label).value;
  assert.equal(get("Total income"), 4550);
  assert.equal(get("Total expenses"), 3000);
  assert.equal(get("Net"), 1550);
  assert.equal(r.rows[0][0], "Student fees");
});

test("FEE_COLLECTION: joins payment→fee→student, excludes REVERSED, total comes from the aggregate", async () => {
  const fee = { _id: oid(), studentId: S1._id };
  const pay = { studentFeeId: fee._id, paymentDate: new Date("2026-01-05"), paymentMethod: "CASH", transactionId: "T1", amount: 1500 };
  stub(Payment, "find", [pay]);
  stub(Payment, "aggregate", [{ _id: null, total: 99999, count: 77 }]); // deliberately != the 1 row, to prove the total isn't summed from rows
  stub(StudentFee, "find", [fee]);
  stub(Student, "find", [S1]);
  const r = await findTemplate("FEE_COLLECTION").run({ from: "2026-01-01", to: "2026-01-31", paymentMethod: "CASH" }, ctx);
  assertShape(r);
  assert.equal(calls["Payment.find"][0][0].status, "COMPLETED");
  assert.equal(calls["Payment.find"][0][0].paymentMethod, "CASH");
  assert.deepEqual(r.rows[0], ["2026-01-05", "STU-1", "Rina Akter", "Cash", "T1", 1500]);
  assert.equal(r.summary.find((s) => s.label === "Total collected").value, 99999);
});

test("OUTSTANDING_FEES: only unpaid statuses with something due; default covers all three", async () => {
  const x = { studentId: S2._id, amount: 3000, discount: 100, fine: 0, paidAmount: 1000, dueAmount: 1900, status: "PARTIAL" };
  stub(StudentFee, "find", [x]);
  stub(StudentFee, "aggregate", [{ _id: null, due: 1900, count: 1 }]);
  stub(Student, "find", [S2]);
  const r = await findTemplate("OUTSTANDING_FEES").run({}, ctx);
  assertShape(r);
  const q = calls["StudentFee.find"][0][0];
  assert.deepEqual(q.status, { $in: ["PENDING", "PARTIAL", "OVERDUE"] });
  assert.deepEqual(q.dueAmount, { $gt: 0 });
  assert.deepEqual(r.rows[0], ["STU-2", "Karim Mia", 3000, 100, 0, 1000, 1900, "Partial"]);
  await findTemplate("OUTSTANDING_FEES").run({ status: "OVERDUE" }, ctx);
  assert.equal(calls["StudentFee.find"][1][0].status, "OVERDUE");
});

test("EXPENSES: only RECORDED expenses", async () => {
  stub(Expense, "find", [{ expenseDate: new Date("2026-02-02"), category: Expense.schema.path("category").enumValues[0], description: "Chalk", amount: 80 }]);
  stub(Expense, "aggregate", [{ _id: null, total: 80, count: 1 }]);
  const r = await findTemplate("EXPENSES").run({ from: "2026-02-01", to: "2026-02-28" }, ctx);
  assertShape(r);
  assert.equal(calls["Expense.find"][0][0].status, "RECORDED");
  assert.equal(r.rows[0][3], 80);
});

test("STUDENT_LIST: class/section narrowing + display lookup never pass undefined into a query", async () => {
  const classId = oid();
  const sectionId = oid();
  stub(AcademicYear, "findOne", { _id: oid() });
  stub(StudentEnrollment, "find", (q) => (q.studentId ? [{ studentId: S1._id, classId, sectionId, rollNumber: "7" }] : [{ studentId: S1._id }]));
  stub(Student, "find", [S1]);
  stub(Student, "countDocuments", 1);
  stub(ClassModel, "find", [{ _id: classId, name: "Six" }]);
  stub(ClassModel, "findById", { name: "Six" });
  stub(Section, "find", [{ _id: sectionId, name: "A" }]);
  stub(Section, "findById", { name: "A" });
  const r = await findTemplate("STUDENT_LIST").run({ status: "ACTIVE", classId: String(classId), sectionId: String(sectionId) }, ctx);
  assertShape(r);
  assert.deepEqual(r.rows[0], ["STU-1", "Rina Akter", "Female", "Six", "A", "7", "0171", "Active"]);
  assert.deepEqual(r.filterSummary, ["Status: Active", "Class: Six", "Section: A"]);
  for (const [q] of calls["StudentEnrollment.find"]) for (const [k, v] of Object.entries(q)) assert.notEqual(v, undefined, `enrollment query key "${k}" must not be undefined (Mongo would treat it as null)`);
});

test("STUDENT_ATTENDANCE: percentage formula, holidays excluded, ids cast to ObjectId in $match", async () => {
  stub(StudentAttendance, "aggregate", [
    { _id: S1._id, total: 12, present: 8, absent: 1, late: 1, leave: 0, half: 2, holiday: 0 }, // (8+1+1)/12 = 83.3
    { _id: S2._id, total: 10, present: 4, absent: 4, late: 0, leave: 0, half: 0, holiday: 2 }, // working 8 → 4/8 = 50
  ]);
  stub(Student, "find", [S1, S2]);
  const classId = String(oid());
  const r = await findTemplate("STUDENT_ATTENDANCE").run({ from: "2026-01-01", to: "2026-01-31", classId }, ctx);
  assertShape(r);
  const byId = Object.fromEntries(r.rows.map((x) => [x[0], x]));
  assert.equal(byId["STU-1"][2], 12);
  assert.equal(byId["STU-1"][8], 83.3);
  assert.equal(byId["STU-2"][2], 8, "working days exclude holidays");
  assert.equal(byId["STU-2"][8], 50);
  const match = calls["StudentAttendance.aggregate"][0][0][0].$match;
  assert.ok(match.classId instanceof mongoose.Types.ObjectId, "aggregate $match must receive a real ObjectId — it does not auto-cast");
  assert.deepEqual(match.status, { $ne: "DRAFT" });
  assert.ok(r.summary.some((s) => s.label === "How it's calculated"));
});

test("EXAM_RESULTS: only PUBLISHED, ranked, pass rate computed; unknown exam is a 404", async () => {
  stub(Exam, "findById", { examName: "Half Yearly" });
  stub(ExamResult, "find", [
    { studentId: S1._id, position: 1, totalMarks: 500, obtainedMarks: 450, percentage: 90, grade: "A+", gpa: 5 },
    { studentId: S2._id, position: 2, totalMarks: 500, obtainedMarks: 150, percentage: 30, grade: "F", gpa: 0 },
  ]);
  stub(Student, "find", [S1, S2]);
  const r = await findTemplate("EXAM_RESULTS").run({ examId: String(oid()) }, ctx);
  assertShape(r);
  assert.equal(calls["ExamResult.find"][0][0].status, "PUBLISHED", "draft results must never leak into a report");
  assert.equal(r.summary.find((s) => s.label === "Pass rate").value, 50);
  assert.equal(r.summary.find((s) => s.label === "Average").value, 60);
  assert.deepEqual(r.filterSummary, ["Exam: Half Yearly"]);
  stub(Exam, "findById", null);
  await assert.rejects(() => findTemplate("EXAM_RESULTS").run({ examId: String(oid()) }, ctx), (e) => e.statusCode === 404);
});

test("LIBRARY_OVERDUE: uses the issue snapshot, computes days and fine from library settings", async () => {
  const due = new Date(Date.now() - 4 * 24 * 60 * 60 * 1000);
  stub(BookIssue, "find", [{ borrower: { name: "Rina Akter", code: "STU-1" }, borrowerType: "STUDENT", bookTitle: "Physics", barcode: "BK-000001", issueDate: new Date(due.getTime() - 14 * 86400000), dueDate: due }]);
  stub(LibrarySetting, "findOneAndUpdate", { finePerDay: 5, maxFinePerIssue: null });
  const r = await findTemplate("LIBRARY_OVERDUE").run({}, ctx);
  assertShape(r);
  assert.equal(calls["BookIssue.find"][0][0].status, "ISSUED");
  assert.equal(r.rows[0][0], "Rina Akter");
  assert.ok(r.rows[0][7] >= 4 && r.rows[0][7] <= 5, "about 4 days overdue");
  assert.equal(r.rows[0][8], r.rows[0][7] * 5);
  assert.equal(r.summary.find((s) => s.label === "Overdue loans").value, 1);
});

test("TRANSPORT_ROSTER: only ACTIVE assignments, sorted by route then stop order", async () => {
  const a = (route, seq, stop, student) => ({ routeId: { name: route }, vehicleId: { vehicleNumber: "BUS-1" }, stopId: { sequence: seq, name: stop, pickupTime: "07:00" }, studentId: student });
  stub(TransportAssignment, "find", [a("Route B", 1, "B-gate", S1), a("Route A", 3, "A-3", S2), a("Route A", 1, "A-1", S1)]);
  stub(TransportRoute, "findById", null);
  const r = await findTemplate("TRANSPORT_ROSTER").run({}, ctx);
  assertShape(r);
  assert.equal(calls["TransportAssignment.find"][0][0].status, "ACTIVE");
  assert.deepEqual(r.rows.map((x) => `${x[0]}/${x[2]}`), ["Route A/1", "Route A/3", "Route B/1"]);
  assert.equal(r.summary.find((s) => s.label === "Routes").value, 2);
});

test("HOSTEL_OCCUPANCY: only ACTIVE allocations, rooms sorted numerically", async () => {
  const a = (room, bed, student) => ({ hostelId: { name: "North" }, roomId: { roomNumber: room }, bedId: { bedNumber: bed }, studentId: student, startDate: new Date("2026-01-01") });
  stub(HostelAllocation, "find", [a("101", "B", S1), a("20", "A", S2), a("101", "A", S2)]);
  stub(Hostel, "findById", null);
  const r = await findTemplate("HOSTEL_OCCUPANCY").run({}, ctx);
  assertShape(r);
  assert.equal(calls["HostelAllocation.find"][0][0].status, "ACTIVE");
  assert.deepEqual(r.rows.map((x) => `${x[1]}${x[2]}`), ["20A", "101A", "101B"], "Room 20 sorts before Room 101");
});

test("all 10 templates were exercised by a runner test", () => {
  const exercised = ["FINANCIAL_SUMMARY", "FEE_COLLECTION", "OUTSTANDING_FEES", "EXPENSES", "STUDENT_LIST", "STUDENT_ATTENDANCE", "EXAM_RESULTS", "LIBRARY_OVERDUE", "TRANSPORT_ROSTER", "HOSTEL_OCCUPANCY"];
  assert.deepEqual([...exercised].sort(), REPORT_TEMPLATES.map((t) => t.key).sort());
});
