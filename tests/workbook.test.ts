import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { PRIMARY_FIELD_KEYS } from "@/lib/constants";
import type { LeaseDatum, LeaseJobRecord } from "@/lib/schema";
import { createLeaseWorkbook } from "@/lib/workbook";

const datum: LeaseDatum = {
  value: "Example term", status: "extracted", page: 1, evidence: "Example term", clause: "1", notes: "",
};
const fields = Object.fromEntries(PRIMARY_FIELD_KEYS.map((key) => [key, datum])) as
  Record<(typeof PRIMARY_FIELD_KEYS)[number], LeaseDatum>;
const job: LeaseJobRecord = {
  id: "internal-job-id", batchId: "internal-batch-id", filename: "One.pdf", storedPath: "",
  status: "SUCCEEDED", success: true, failureReason: null, pageCount: 1, validation: null,
  extracted: {
    ...fields, isCommercialLease: true, documentTitle: "Example document", scopeNote: "",
    criticalDates: [],
    rentSchedule: [{
      periodStart: "Year 1", periodEnd: "Year 2", annualBaseRent: "$120", monthlyInstallment: "$10",
      ratePerArea: "", page: 1, clause: "2", evidence: "Example rent", notes: "",
    }],
  },
};

describe("createLeaseWorkbook", () => {
  it("writes one PDF per workbook and retains source filenames in each tab", async () => {
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await createLeaseWorkbook(job).xlsx.writeBuffer());
    expect(workbook.worksheets.map((sheet) => sheet.name)).toEqual([
      "Lease Abstracts",
      "Rent & Critical Dates",
      "QC & Sources",
    ]);
    for (const sheet of workbook.worksheets) {
      expect(sheet.getCell("A3").value).toBe("Source File");
      expect(sheet.getCell("A4").value).toBe("One.pdf");
      expect(sheet.getRow(3).values).not.toContain("Lease ID");
      expect(sheet.getRow(4).values).not.toContain(job.id);
    }
    expect(workbook.getWorksheet("Lease Abstracts")?.rowCount).toBe(4);
    const other = createLeaseWorkbook({ ...job, id: "different-job", filename: "Two.pdf" });
    expect(other.getWorksheet("Lease Abstracts")?.getCell("A4").value).toBe("Two.pdf");
  });

  it("reports failed validation without including unvalidated terms", () => {
    const failed = createLeaseWorkbook({
      ...job, success: false, status: "FAILED", failureReason: "Rent citation could not be verified.",
    });
    expect(failed.getWorksheet("Lease Abstracts")?.getCell("B4").value).toBe("Not charged");
    expect(failed.getWorksheet("Lease Abstracts")?.getCell("D4").value).toBe("");
    expect(failed.getWorksheet("Rent & Critical Dates")?.rowCount).toBe(3);
    expect(failed.getWorksheet("QC & Sources")?.getCell("H4").value).toBe("Rent citation could not be verified.");
  });
});
