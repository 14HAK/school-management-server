import { z } from "zod";
import BookIssue from "../../book-issue/bookIssue.model.js";
import TransportAssignment from "../../transport-assignment/transportAssignment.model.js";
import TransportRoute from "../../transport-route/transportRoute.model.js";
import HostelAllocation from "../../hostel-allocation/hostelAllocation.model.js";
import Hostel from "../../hostel/hostel.model.js";
import { getLibrarySettings } from "../../library-setting/librarySetting.service.js";
import { computeOverdueDays, computeOverdueFine } from "../../../utils/library.util.js";
import { objectId, isoDate, money, titleCase } from "./helpers.js";

const BORROWER_TYPES = ["STUDENT", "TEACHER", "STAFF"];

export const operationsReports = [
  {
    key: "LIBRARY_OVERDUE",
    title: "Overdue Library Books",
    description: "Books past their due date as of right now, with the fine accrued so far.",
    module: "Library",
    permission: "library:list",
    filters: [{ key: "borrowerType", label: "Borrower type", kind: "select", options: BORROWER_TYPES.map((v) => ({ value: v, label: titleCase(v) })) }],
    schema: z.object({ borrowerType: z.enum(BORROWER_TYPES).optional() }),
    async run(f, { limit }) {
      const now = new Date();
      const match = { status: "ISSUED", dueDate: { $lt: now } };
      if (f.borrowerType) match.borrowerType = f.borrowerType;

      const [issues, settings] = await Promise.all([BookIssue.find(match).sort("dueDate").limit(limit).lean(), getLibrarySettings()]);

      let fines = 0;
      const rows = issues.map((i) => {
        const days = computeOverdueDays(i.dueDate, now);
        const fine = computeOverdueFine(days, settings.finePerDay, settings.maxFinePerIssue);
        fines += fine;
        // Borrower and book come from the snapshot on the issue, so history reads correctly
        // even if the person or book was later renamed or removed.
        return [i.borrower.name, i.borrower.code ?? "", titleCase(i.borrowerType), i.bookTitle, i.barcode, isoDate(i.issueDate), isoDate(i.dueDate), days, money(fine)];
      });

      return {
        columns: [
          { key: "borrower", label: "Borrower", type: "string" },
          { key: "code", label: "ID", type: "string" },
          { key: "type", label: "Type", type: "string" },
          { key: "book", label: "Book", type: "string" },
          { key: "barcode", label: "Barcode", type: "string" },
          { key: "issued", label: "Issued", type: "date" },
          { key: "due", label: "Due", type: "date" },
          { key: "days", label: "Days overdue", type: "number" },
          { key: "fine", label: "Fine so far", type: "money" },
        ],
        rows,
        summary: [
          { label: "Overdue loans", value: rows.length, type: "number" },
          { label: "Fines accrued so far", value: money(fines), type: "money" },
        ],
        filterSummary: [`As of ${isoDate(now)}`, ...(f.borrowerType ? [`Borrower type: ${titleCase(f.borrowerType)}`] : [])],
      };
    },
  },

  {
    key: "TRANSPORT_ROSTER",
    title: "Transport Roster",
    description: "Students currently assigned to transport, grouped by route and stop order.",
    module: "Transport",
    permission: "transport:list",
    filters: [{ key: "routeId", label: "Route", kind: "route" }],
    schema: z.object({ routeId: objectId.optional() }),
    async run(f, { limit }) {
      const match = { status: "ACTIVE" };
      if (f.routeId) match.routeId = f.routeId;

      const [assignments, route] = await Promise.all([
        TransportAssignment.find(match)
          .populate("studentId", "personalInfo.fullName studentId")
          .populate("vehicleId", "vehicleNumber")
          .populate("routeId", "name")
          .populate("stopId", "name sequence pickupTime")
          .limit(limit)
          .lean(),
        f.routeId ? TransportRoute.findById(f.routeId).select("name").lean() : null,
      ]);

      const rows = assignments
        .map((a) => [a.routeId?.name ?? "", a.vehicleId?.vehicleNumber ?? "", a.stopId?.sequence ?? 0, a.stopId?.name ?? "", a.stopId?.pickupTime ?? "", a.studentId?.studentId ?? "", a.studentId?.personalInfo.fullName ?? ""])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || a[2] - b[2] || String(a[6]).localeCompare(String(b[6])));

      return {
        columns: [
          { key: "route", label: "Route", type: "string" },
          { key: "vehicle", label: "Vehicle", type: "string" },
          { key: "stopNo", label: "Stop #", type: "number" },
          { key: "stop", label: "Stop", type: "string" },
          { key: "pickup", label: "Pickup", type: "string" },
          { key: "studentId", label: "Student ID", type: "string" },
          { key: "student", label: "Student", type: "string" },
        ],
        rows,
        summary: [
          { label: "Students on transport", value: rows.length, type: "number" },
          { label: "Routes", value: new Set(rows.map((r) => r[0])).size, type: "number" },
        ],
        filterSummary: [route ? `Route: ${route.name}` : "All routes"],
      };
    },
  },

  {
    key: "HOSTEL_OCCUPANCY",
    title: "Hostel Occupancy",
    description: "Residents currently allocated, by hostel, room and bed.",
    module: "Hostel",
    permission: "hostel:list",
    filters: [{ key: "hostelId", label: "Hostel", kind: "hostel" }],
    schema: z.object({ hostelId: objectId.optional() }),
    async run(f, { limit }) {
      const match = { status: "ACTIVE" };
      if (f.hostelId) match.hostelId = f.hostelId;

      const [allocations, hostel] = await Promise.all([
        HostelAllocation.find(match)
          .populate("studentId", "personalInfo.fullName studentId")
          .populate("hostelId", "name")
          .populate("roomId", "roomNumber")
          .populate("bedId", "bedNumber")
          .limit(limit)
          .lean(),
        f.hostelId ? Hostel.findById(f.hostelId).select("name").lean() : null,
      ]);

      const rows = allocations
        .map((a) => [a.hostelId?.name ?? "", a.roomId?.roomNumber ?? "", a.bedId?.bedNumber ?? "", a.studentId?.studentId ?? "", a.studentId?.personalInfo.fullName ?? "", isoDate(a.startDate)])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0])) || String(a[1]).localeCompare(String(b[1]), undefined, { numeric: true }) || String(a[2]).localeCompare(String(b[2])));

      return {
        columns: [
          { key: "hostel", label: "Hostel", type: "string" },
          { key: "room", label: "Room", type: "string" },
          { key: "bed", label: "Bed", type: "string" },
          { key: "studentId", label: "Student ID", type: "string" },
          { key: "student", label: "Resident", type: "string" },
          { key: "since", label: "Since", type: "date" },
        ],
        rows,
        summary: [{ label: "Residents", value: rows.length, type: "number" }],
        filterSummary: [hostel ? `Hostel: ${hostel.name}` : "All hostels"],
      };
    },
  },
];
