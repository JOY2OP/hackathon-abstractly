import { describe, expect, it } from "vitest";
import { MAX_LEASES, UNIT_AMOUNT_CENTS } from "@/lib/constants";
import { batchLeaseTotal, graduatedLeaseTotal, GRADUATED_PRICING, leasePriceLines } from "@/lib/pricing";

describe("outcome pricing", () => {
  it("uses graduated rates at the authorization boundaries", () => {
    expect(MAX_LEASES).toBe(50);
    expect([0, 1, 2, 3, 4, MAX_LEASES].map((count) => graduatedLeaseTotal(count))).toEqual([
      0, 1_000, 1_500, 2_000, 2_100, 6_700,
    ]);
  });

  it("uses the batch's saved catalog amounts for successful leases", () => {
    const catalogRates = [
      { priceId: "price_first", unitAmount: 1100 },
      { priceId: "price_next_two", unitAmount: 600 },
      { priceId: "price_four_plus", unitAmount: 200 },
    ];
    expect(leasePriceLines(4, catalogRates).map((line) => line.priceId)).toEqual(
      catalogRates.map((rate) => rate.priceId),
    );
    expect(batchLeaseTotal(3, { pricingVersion: GRADUATED_PRICING, unitAmount: UNIT_AMOUNT_CENTS, catalogRates })).toBe(2300);
  });

  it("prices only successful leases and keeps older authorizations flat", () => {
    const batch = { pricingVersion: GRADUATED_PRICING, unitAmount: UNIT_AMOUNT_CENTS };
    expect(batchLeaseTotal(3, batch)).toBe(2_000);
    expect(batchLeaseTotal(4, { ...batch, pricingVersion: null })).toBe(4_000);
    expect(leasePriceLines(4).map(({ quantity, unitAmount }) => [quantity, unitAmount])).toEqual([
      [1, 1_000], [2, 500], [1, 100],
    ]);
  });
});

