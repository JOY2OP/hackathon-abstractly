export const GRADUATED_PRICING = "graduated-v1";

export type CatalogLeaseRate = { priceId: string; unitAmount: number };

export const LEASE_TIERS = [
  { upTo: 1, unitAmount: 1000, label: "First lease", lookupKey: "abstractly_lease_first_v1" },
  { upTo: 3, unitAmount: 500, label: "Leases 2–3", lookupKey: "abstractly_lease_next_two_v1" },
  { upTo: Infinity, unitAmount: 100, label: "Leases 4+", lookupKey: "abstractly_lease_four_plus_v1" },
] as const;

export function leasePriceLines(count: number, rates?: readonly CatalogLeaseRate[] | null) {
  let previousLimit = 0;
  return LEASE_TIERS.map((tier, index) => {
    const quantity = Math.max(0, Math.min(count, tier.upTo) - previousLimit);
    previousLimit = tier.upTo;
    const rate = rates?.[index];
    return { ...tier, ...rate, priceId: rate?.priceId, quantity };
  }).filter((tier) => tier.quantity > 0);
}

export function graduatedLeaseTotal(count: number, rates?: readonly CatalogLeaseRate[] | null) {
  return leasePriceLines(count, rates).reduce((total, line) => total + line.quantity * line.unitAmount, 0);
}

export function batchLeaseTotal(
  count: number,
  batch: { pricingVersion: string | null; unitAmount: number; catalogRates?: CatalogLeaseRate[] | null },
) {
  return batch.pricingVersion === GRADUATED_PRICING
    ? graduatedLeaseTotal(count, batch.catalogRates)
    : count * batch.unitAmount;
}
