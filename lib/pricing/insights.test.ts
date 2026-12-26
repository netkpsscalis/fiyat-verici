import { describe, expect, it } from "vitest";
import { groupInsights, type OfferOutcome } from "./insights";
import { DAY_MS } from "./stats";

const outcomes = (n: number, bought: number): OfferOutcome[] =>
  Array.from({ length: n }, (_, i) => ({ group: "samsung", bought: i < bought }));

describe("groupInsights", () => {
  it("masrafı düşülmüş kârı ve satış süresini bulur", () => {
    const [r] = groupInsights(
      [
        { group: "apple", bought: 20_000, sold: 24_000, cost: 1_000, boughtAt: 0, soldAt: 4 * DAY_MS },
        { group: "apple", bought: 10_000, sold: 12_000, cost: 0, boughtAt: 0, soldAt: 10 * DAY_MS },
      ],
      [],
    );
    expect(r).toMatchObject({ deals: 2, profitTotal: 5_000, profitMedian: 2_500, daysMedian: 7, tip: null });
  });
  it("az teklifte yorum yapmaz, yeterli teklifte yön gösterir", () => {
    expect(groupInsights([], outcomes(9, 0))[0].tip).toBeNull();
    expect(groupInsights([], outcomes(10, 2))[0].tip).toMatch(/vazgeçiyor/);
    expect(groupInsights([], outcomes(10, 10))[0].tip).toMatch(/düşük teklif/);
    expect(groupInsights([], outcomes(10, 6))[0].tip).toMatch(/dengeli/);
  });
});
