import { describe, expect, it } from "vitest";
import { PRIMARY_FIELD_KEYS } from "@/lib/constants";
import type { LeaseAbstract, LeaseDatum } from "@/lib/schema";
import { validateLease } from "@/lib/validation";

function datum(value: string, evidence = value): LeaseDatum {
  return {
    value,
    status: "extracted",
    page: 1,
    clause: "Summary",
    evidence,
    notes: "",
  };
}

function abstract(): LeaseAbstract {
  return {
    isCommercialLease: true,
    documentTitle: "Sample Office Lease",
    landlord: datum("Sample Owner LLC"),
    tenant: datum("Sample Tenant Inc"),
    propertyAddress: datum("201 Third Street"),
    premises: datum("Suite 200 and Suite 300"),
    rentableArea: datum("57,530 RSF"),
    permittedUse: datum("General office use"),
    commencementDate: datum("October 1, 2025"),
    expirationDate: datum("February 28, 2029"),
    baseRent: datum("$225,325.83 monthly"),
    renewalOption: datum("One three-year option"),
    operatingExpenses: datum("Share above the 2026 Base Year"),
    securityDeposit: datum("$850,000 letter of credit"),
    rentSchedule: [],
    criticalDates: [],
    scopeNote: "First-pass abstraction.",
  };
}

function pageFor(data: LeaseAbstract) {
  return PRIMARY_FIELD_KEYS.map((key) => data[key].evidence).join(" • ");
}

describe("validateLease", () => {
  it("passes a commercial lease with all mandatory fields and matching evidence", () => {
    const data = abstract();
    const result = validateLease(data, [pageFor(data)]);
    expect(result.passed).toBe(true);
    expect(result.populatedPrimaryFields).toBe(12);
    expect(result.invalidCitations).toEqual([]);
  });

  it("fails without a mandatory commercial term", () => {
    const data = abstract();
    data.expirationDate = {
      value: "Couldn't find",
      status: "couldnt_find",
      page: null,
      clause: "",
      evidence: "",
      notes: "",
    };
    const result = validateLease(data, [pageFor(data)]);
    expect(result.passed).toBe(false);
    expect(result.missingMandatoryFields).toContain("Expiration");
  });

  it("fails when the cited evidence is not on the cited page", () => {
    const data = abstract();
    data.baseRent.evidence = "A fabricated amount that is not in the PDF";
    const result = validateLease(data, ["The page contains the other terms only."]);
    expect(result.passed).toBe(false);
    expect(result.invalidCitations).toContain("Base Rent");
  });
});

