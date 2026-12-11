export const MAX_LEASES = 50;
export const UNIT_AMOUNT_CENTS = 1_000;
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_BATCH_BYTES = 250 * 1024 * 1024;
export const BATCH_TTL_MS = 24 * 60 * 60 * 1_000;
export const PROCESSING_CONCURRENCY = 5;

export const PRIMARY_FIELD_KEYS = [
  "landlord",
  "tenant",
  "propertyAddress",
  "premises",
  "rentableArea",
  "permittedUse",
  "commencementDate",
  "expirationDate",
  "baseRent",
  "renewalOption",
  "operatingExpenses",
  "securityDeposit",
] as const;

export const MANDATORY_FIELD_KEYS = [
  "landlord",
  "tenant",
  "premises",
  "expirationDate",
  "baseRent",
] as const;

export const FIELD_LABELS: Record<(typeof PRIMARY_FIELD_KEYS)[number], string> = {
  landlord: "Landlord",
  tenant: "Tenant",
  propertyAddress: "Property",
  premises: "Premises",
  rentableArea: "Rentable Area",
  permittedUse: "Permitted Use",
  commencementDate: "Commencement",
  expirationDate: "Expiration",
  baseRent: "Base Rent",
  renewalOption: "Renewal Option",
  operatingExpenses: "Operating Expenses",
  securityDeposit: "Security / Letter of Credit",
};

