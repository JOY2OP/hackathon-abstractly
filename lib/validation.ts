import {
  FIELD_LABELS,
  MANDATORY_FIELD_KEYS,
  PRIMARY_FIELD_KEYS,
} from "@/lib/constants";
import { normalizeEvidence } from "@/lib/pdf";
import type { LeaseAbstract, LeaseDatum, ValidationReport } from "@/lib/schema";

export function isPopulated(field: LeaseDatum) {
  const normalized = normalizeEvidence(field.value);
  return (
    field.status !== "couldnt_find" &&
    normalized.length > 0 &&
    normalized !== "couldn t find" &&
    normalized !== "not found"
  );
}

function citationMatches(field: LeaseDatum, pages: string[]) {
  if (!isPopulated(field)) return true;
  if (!field.page || field.page < 1 || field.page > pages.length) return false;
  const evidence = normalizeEvidence(field.evidence);
  if (evidence.length < 4) return false;
  return normalizeEvidence(pages[field.page - 1] ?? "").includes(evidence);
}

export function validateLease(
  extracted: LeaseAbstract,
  pages: string[],
): ValidationReport {
  const populated = PRIMARY_FIELD_KEYS.filter((key) => isPopulated(extracted[key]));
  const missingMandatoryFields = MANDATORY_FIELD_KEYS.filter(
    (key) => !isPopulated(extracted[key]),
  ).map((key) => FIELD_LABELS[key]);
  const invalidCitations = PRIMARY_FIELD_KEYS.filter(
    (key) => isPopulated(extracted[key]) && !citationMatches(extracted[key], pages),
  ).map((key) => FIELD_LABELS[key]);

  const reasons: string[] = [];
  if (!extracted.isCommercialLease) reasons.push("Document is not a commercial lease.");
  if (populated.length < 8) {
    reasons.push(`Only ${populated.length} of 12 primary fields were populated.`);
  }
  if (missingMandatoryFields.length) {
    reasons.push(`Missing mandatory fields: ${missingMandatoryFields.join(", ")}.`);
  }
  if (invalidCitations.length) {
    reasons.push(`Evidence could not be verified for: ${invalidCitations.join(", ")}.`);
  }

  return {
    passed: reasons.length === 0,
    isCommercialLease: extracted.isCommercialLease,
    populatedPrimaryFields: populated.length,
    requiredPrimaryFields: 8,
    missingMandatoryFields,
    invalidCitations,
    reasons,
  };
}

