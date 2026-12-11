import { describe, expect, it } from "vitest";
import {
  attachmentDisposition,
  canDownloadLeaseWorkbook,
  workbookDownloadName,
} from "@/lib/download-filename";

describe("workbookDownloadName", () => {
  it("uses the source PDF name for a single lease", () => {
    expect(workbookDownloadName("mcdonalds_lease.pdf")).toBe(
      "mcdonalds_lease_abstracted.xlsx",
    );
  });

  it("preserves the source stem with spaces, dots and accents", () => {
    expect(workbookDownloadName("Bail été.v2.PDF")).toBe("Bail été.v2_abstracted.xlsx");
  });

  it("sanitizes unsafe characters and emits a UTF-8 content disposition", () => {
    const filename = workbookDownloadName("client:lease?.PDF");
    expect(filename).toBe("client_lease__abstracted.xlsx");
    expect(attachmentDisposition(filename)).toContain(
      "filename*=UTF-8''client_lease__abstracted.xlsx",
    );
  });
});

describe("canDownloadLeaseWorkbook", () => {
  it("unlocks only finished workbooks after settlement", () => {
    expect(canDownloadLeaseWorkbook("CAPTURING", "SUCCEEDED")).toBe(false);
    expect(canDownloadLeaseWorkbook("COMPLETE", "SUCCEEDED")).toBe(true);
    expect(canDownloadLeaseWorkbook("COMPLETE", "FAILED")).toBe(true);
    expect(canDownloadLeaseWorkbook("NOT_CHARGED", "FAILED")).toBe(true);
    expect(canDownloadLeaseWorkbook("NOT_CHARGED", "SUCCEEDED")).toBe(false);
    expect(canDownloadLeaseWorkbook("NOT_CHARGED", "QUEUED")).toBe(false);
  });
});
