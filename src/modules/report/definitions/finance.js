import { z } from "zod";
import Transaction from "../../transaction/transaction.model.js";
import Payment from "../../payment/payment.model.js";
import StudentFee from "../../student-fee/studentFee.model.js";
import Expense from "../../expense/expense.model.js";
import Student from "../../student/student.model.js";
import { dateRangeFields, withDateOrder, dayBounds, isoDate, money, DATE_FILTERS, titleCase } from "./helpers.js";

const SOURCE_LABELS = {
  STUDENT_FEE_PAYMENT: "Student fees",
  SALARY_PAYMENT: "Salaries",
  EXPENSE: "General expenses",
  LIBRARY_FINE: "Library fines",
  TRANSPORT_FEE: "Transport fees",
  HOSTEL_FEE: "Hostel fees",
};

/** { studentFeeId → student } so a payment row can show a name without N queries. */
const studentsForFees = async (fees) => {
  const studentIds = [...new Set(fees.map((f) => String(f.studentId)))];
  const students = await Student.find({ _id: { $in: studentIds } }).select("studentId personalInfo.fullName").lean();
  return new Map(students.map((s) => [String(s._id), s]));
};

export const financeReports = [
  {
    key: "FINANCIAL_SUMMARY",
    title: "Financial Summary",
    description: "Income and expenses over a period, grouped by source. Reversed entries are excluded.",
    module: "Finance",
    permission: "finance:list",
    filters: DATE_FILTERS,
    schema: withDateOrder(z.object(dateRangeFields)),
    async run(f) {
      const { start, end } = dayBounds(f);
      const groups = await Transaction.aggregate([
        { $match: { status: "COMPLETED", transactionDate: { $gte: start, $lte: end } } },
        { $group: { _id: { type: "$transactionType", source: "$referenceType" }, count: { $sum: 1 }, total: { $sum: "$amount" } } },
        { $sort: { "_id.type": -1, "_id.source": 1 } }, // INCOME before EXPENSE
      ]);

      let income = 0;
      let expense = 0;
      const rows = groups.map((g) => {
        if (g._id.type === "INCOME") income += g.total;
        else expense += g.total;
        return [SOURCE_LABELS[g._id.source] ?? titleCase(g._id.source), titleCase(g._id.type), g.count, money(g.total)];
      });

      return {
        columns: [
          { key: "source", label: "Source", type: "string" },
          { key: "type", label: "Type", type: "string" },
          { key: "count", label: "Transactions", type: "number" },
          { key: "total", label: "Total", type: "money" },
        ],
        rows,
        summary: [
          { label: "Total income", value: money(income), type: "money" },
          { label: "Total expenses", value: money(expense), type: "money" },
          { label: "Net", value: money(income - expense), type: "money" },
        ],
        filterSummary: [`From ${f.from}`, `To ${f.to}`],
      };
    },
  },

  {
    key: "FEE_COLLECTION",
    title: "Fee Collection",
    description: "Student fee payments received in a period. Reversed payments are excluded.",
    module: "Finance",
    permission: "finance:list",
    filters: [
      ...DATE_FILTERS,
      { key: "paymentMethod", label: "Payment method", kind: "select", options: Payment.schema.path("paymentMethod").enumValues.map((v) => ({ value: v, label: titleCase(v) })) },
    ],
    schema: withDateOrder(z.object({ ...dateRangeFields, paymentMethod: z.enum(Payment.schema.path("paymentMethod").enumValues).optional() })),
    async run(f, { limit }) {
      const { start, end } = dayBounds(f);
      const match = { status: "COMPLETED", paymentDate: { $gte: start, $lte: end } };
      if (f.paymentMethod) match.paymentMethod = f.paymentMethod;

      const [payments, totals] = await Promise.all([
        Payment.find(match).sort("paymentDate").limit(limit).lean(),
        Payment.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]),
      ]);
      const fees = await StudentFee.find({ _id: { $in: payments.map((p) => p.studentFeeId) } }).select("studentId").lean();
      const feeById = new Map(fees.map((x) => [String(x._id), x]));
      const studentById = await studentsForFees(fees);

      const rows = payments.map((p) => {
        const student = studentById.get(String(feeById.get(String(p.studentFeeId))?.studentId));
        return [isoDate(p.paymentDate), student?.studentId ?? "", student?.personalInfo.fullName ?? "", titleCase(p.paymentMethod), p.transactionId ?? "", money(p.amount)];
      });

      return {
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "studentId", label: "Student ID", type: "string" },
          { key: "student", label: "Student", type: "string" },
          { key: "method", label: "Method", type: "string" },
          { key: "reference", label: "Reference", type: "string" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows,
        // From an aggregate over ALL matching payments, so the total stays right even when the row list is cut at the cap.
        summary: [
          { label: "Payments", value: totals[0]?.count ?? 0, type: "number" },
          { label: "Total collected", value: money(totals[0]?.total), type: "money" },
        ],
        filterSummary: [`From ${f.from}`, `To ${f.to}`, ...(f.paymentMethod ? [`Method: ${titleCase(f.paymentMethod)}`] : [])],
      };
    },
  },

  {
    key: "OUTSTANDING_FEES",
    title: "Outstanding Fees",
    description: "Student fees that are not fully paid, as of today.",
    module: "Finance",
    permission: "finance:list",
    filters: [
      {
        key: "status",
        label: "Status",
        kind: "select",
        options: [
          { value: "PENDING", label: "Pending" },
          { value: "PARTIAL", label: "Partially paid" },
          { value: "OVERDUE", label: "Overdue" },
        ],
      },
    ],
    schema: z.object({ status: z.enum(["PENDING", "PARTIAL", "OVERDUE"]).optional() }),
    async run(f, { limit }) {
      const match = { dueAmount: { $gt: 0 }, status: f.status ?? { $in: ["PENDING", "PARTIAL", "OVERDUE"] } };
      const [fees, totals] = await Promise.all([
        StudentFee.find(match).sort({ dueAmount: -1 }).limit(limit).lean(),
        StudentFee.aggregate([{ $match: match }, { $group: { _id: null, due: { $sum: "$dueAmount" }, count: { $sum: 1 } } }]),
      ]);
      const studentById = await studentsForFees(fees);

      const rows = fees.map((x) => {
        const s = studentById.get(String(x.studentId));
        return [s?.studentId ?? "", s?.personalInfo.fullName ?? "", money(x.amount), money(x.discount), money(x.fine), money(x.paidAmount), money(x.dueAmount), titleCase(x.status)];
      });

      return {
        columns: [
          { key: "studentId", label: "Student ID", type: "string" },
          { key: "student", label: "Student", type: "string" },
          { key: "amount", label: "Amount", type: "money" },
          { key: "discount", label: "Discount", type: "money" },
          { key: "fine", label: "Fine", type: "money" },
          { key: "paid", label: "Paid", type: "money" },
          { key: "due", label: "Due", type: "money" },
          { key: "status", label: "Status", type: "string" },
        ],
        rows,
        summary: [
          { label: "Fees outstanding", value: totals[0]?.count ?? 0, type: "number" },
          { label: "Total due", value: money(totals[0]?.due), type: "money" },
        ],
        filterSummary: [f.status ? `Status: ${titleCase(f.status)}` : "All outstanding statuses"],
      };
    },
  },

  {
    key: "EXPENSES",
    title: "Expenses",
    description: "Recorded school expenses over a period. Reversed expenses are excluded.",
    module: "Finance",
    permission: "finance:list",
    filters: [
      ...DATE_FILTERS,
      { key: "category", label: "Category", kind: "select", options: Expense.schema.path("category").enumValues.map((v) => ({ value: v, label: v })) },
    ],
    schema: withDateOrder(z.object({ ...dateRangeFields, category: z.enum(Expense.schema.path("category").enumValues).optional() })),
    async run(f, { limit }) {
      const { start, end } = dayBounds(f);
      const match = { status: "RECORDED", expenseDate: { $gte: start, $lte: end } };
      if (f.category) match.category = f.category;

      const [expenses, totals] = await Promise.all([
        Expense.find(match).sort("expenseDate").limit(limit).lean(),
        Expense.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: "$amount" }, count: { $sum: 1 } } }]),
      ]);

      return {
        columns: [
          { key: "date", label: "Date", type: "date" },
          { key: "category", label: "Category", type: "string" },
          { key: "description", label: "Description", type: "string" },
          { key: "amount", label: "Amount", type: "money" },
        ],
        rows: expenses.map((e) => [isoDate(e.expenseDate), e.category, e.description ?? "", money(e.amount)]),
        summary: [
          { label: "Expenses", value: totals[0]?.count ?? 0, type: "number" },
          { label: "Total spent", value: money(totals[0]?.total), type: "money" },
        ],
        filterSummary: [`From ${f.from}`, `To ${f.to}`, ...(f.category ? [`Category: ${f.category}`] : [])],
      };
    },
  },
];
