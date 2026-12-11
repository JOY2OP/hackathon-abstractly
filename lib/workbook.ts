import ExcelJS from "exceljs";
import { FIELD_LABELS, PRIMARY_FIELD_KEYS } from "@/lib/constants";
import type { LeaseJobRecord } from "@/lib/schema";

const navy = "12233F";
const blue = "3B82F6";
const paleBlue = "EAF2FF";
const paleAmber = "FFF7E6";
const paleRed = "FDECEC";

function titleRow(sheet: ExcelJS.Worksheet, title: string, columnCount: number) {
  sheet.mergeCells(1, 1, 1, columnCount);
  const cell = sheet.getCell(1, 1);
  cell.value = title;
  cell.font = { bold: true, color: { argb: "FFFFFFFF" }, size: 16 };
  cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${navy}` } };
  cell.alignment = { vertical: "middle" };
  sheet.getRow(1).height = 30;
}

function styleHeader(row: ExcelJS.Row) {
  row.font = { bold: true, color: { argb: "FFFFFFFF" } };
  row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${blue}` } };
  row.alignment = { vertical: "middle", wrapText: true };
  row.height = 28;
}

function applySheetDefaults(sheet: ExcelJS.Worksheet) {
  sheet.views = [{ state: "frozen", ySplit: 3 }];
  sheet.eachRow((row) => {
    row.eachCell((cell) => {
      cell.alignment = { ...cell.alignment, vertical: "top", wrapText: true };
      cell.border = {
        bottom: { style: "hair", color: { argb: "FFD7DFEA" } },
      };
    });
  });
}

export function createLeaseWorkbook(job: LeaseJobRecord) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Abstractly";
  workbook.created = new Date();
  workbook.subject = "AI-assisted commercial lease abstract";

  const abstracts = workbook.addWorksheet("Lease Abstracts");
  const abstractHeaders = [
    "Source File",
    "Result",
    "Document Title",
    ...PRIMARY_FIELD_KEYS.map((key) => FIELD_LABELS[key]),
    "Scope Note",
  ];
  titleRow(abstracts, "ABSTRACTLY | COMMERCIAL LEASE ABSTRACT", abstractHeaders.length);
  abstracts.mergeCells(2, 1, 2, abstractHeaders.length);
  abstracts.getCell("A2").value = job.success
    ? "AI-generated abstract. Human review required."
    : "This lease did not pass validation. Review the QC tab for the reason.";
  abstracts.addRow(abstractHeaders);
  styleHeader(abstracts.getRow(3));
  const extracted = job.success ? job.extracted : null;
  const abstractRow = abstracts.addRow([
    job.filename,
    job.success ? "Successful" : "Not charged",
    extracted?.documentTitle ?? "",
    ...PRIMARY_FIELD_KEYS.map((key) => extracted?.[key].value ?? ""),
    extracted?.scopeNote ?? job.failureReason ?? "",
  ]);
  if (!job.success) {
    abstractRow.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${paleRed}` } };
  }
  abstracts.columns = [28, 14, 28, ...Array(12).fill(24), 34].map((width) => ({ width }));
  applySheetDefaults(abstracts);

  const dates = workbook.addWorksheet("Rent & Critical Dates");
  titleRow(dates, "ABSTRACTLY | RENT & CRITICAL DATES", 11);
  dates.mergeCells("A2:K2");
  dates.getCell("A2").value =
    job.success ? "Confirm conditional dates before calendaring." : "No validated rent schedule or critical dates.";
  dates.addRow([
    "Source File",
    "Type",
    "Event / Period Start",
    "Period End / Deadline",
    "Annual Base Rent",
    "Monthly Installment",
    "Rate / Area",
    "Trigger / Rule",
    "Status",
    "Source",
    "Notes",
  ]);
  styleHeader(dates.getRow(3));
  if (extracted) {
    for (const rent of extracted.rentSchedule) {
      dates.addRow([
        job.filename,
        "Rent",
        rent.periodStart,
        rent.periodEnd,
        rent.annualBaseRent,
        rent.monthlyInstallment,
        rent.ratePerArea,
        "",
        "extracted",
        rent.page ? `${rent.clause || "Lease"}, PDF p. ${rent.page}` : "",
        rent.notes,
      ]);
    }
    for (const item of extracted.criticalDates) {
      dates.addRow([
        job.filename,
        "Critical date",
        item.event,
        item.deadlineOrWindow,
        "",
        "",
        "",
        item.triggerOrRule,
        item.status,
        item.page ? `${item.clause || "Lease"}, PDF p. ${item.page}` : "",
        item.actionNote,
      ]);
    }
  }
  dates.columns = [26, 15, 24, 24, 18, 18, 16, 30, 18, 24, 34].map(
    (width) => ({ width }),
  );
  applySheetDefaults(dates);

  const qc = workbook.addWorksheet("QC & Sources");
  titleRow(qc, "ABSTRACTLY | QC & SOURCE REGISTER", 9);
  qc.mergeCells("A2:I2");
  qc.getCell("A2").value =
    "Only source-backed values are reported. ‘Couldn't find’ means the system did not locate enough evidence.";
  qc.addRow([
    "Source File",
    "Field",
    "Value",
    "Status",
    "PDF Page",
    "Clause",
    "Evidence",
    "Notes",
    "Validation",
  ]);
  styleHeader(qc.getRow(3));
  if (!extracted) {
    qc.addRow([
      job.filename, "Document", "", "Validation failed", "", "", "",
      job.failureReason ?? "Processing failed.", "Not charged",
    ]);
  } else {
    for (const key of PRIMARY_FIELD_KEYS) {
      const field = extracted[key];
      const invalid = job.validation?.invalidCitations.includes(FIELD_LABELS[key]);
      const row = qc.addRow([
        job.filename,
        FIELD_LABELS[key],
        field.value,
        field.status,
        field.page ?? "",
        field.clause,
        field.evidence,
        field.notes,
        invalid ? "Citation not verified" : field.status === "couldnt_find" ? "Not found" : "Verified",
      ]);
      const color = invalid
        ? paleRed
        : field.status === "conditional" || field.status === "review_required"
          ? paleAmber
          : paleBlue;
      row.fill = { type: "pattern", pattern: "solid", fgColor: { argb: `FF${color}` } };
    }
  }
  qc.columns = [26, 24, 34, 18, 12, 18, 46, 34, 22].map((width) => ({ width }));
  applySheetDefaults(qc);

  return workbook;
}

