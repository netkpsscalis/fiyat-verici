import { describe, expect, it } from "vitest";
import { learnFactor, learnTrend, mergeLearned, trendMultiplier } from "./learn";
import { DAY_MS } from "./stats";

describe("learnFactor", () => {
  it("tek satışla fiyatı az, çok satışla neredeyse tam düzeltir", () => {
    expect(learnFactor([0.9]).factor).toBeCloseTo(0.974, 2);
    expect(learnFactor(Array(3).fill(0.9)).factor).toBeCloseTo(0.949, 2);
    expect(learnFactor(Array(30).fill(0.9)).factor).toBeCloseTo(0.91, 2);
  });
  it("uç satışı atar, sınırı aşmaz, veri yoksa 1 kalır", () => {
    expect(learnFactor([1, 0.98, 1.02, 1.01, 0.2]).factor).toBeCloseTo(1, 1);
    expect(learnFactor(Array(50).fill(3)).factor).toBe(1.3);
    expect(learnFactor([])).toEqual({ factor: 1, samples: 0 });
  });
});

describe("learnTrend", () => {
  const pair = (from: number, to: number, days = 30) => [
    { at: 0, price: from },
    { at: days * DAY_MS, price: to },
  ];
  it("yeterli cihazda aylık değişimi bulur", () => {
    const t = learnTrend(Array(40).fill(pair(10_000, 9_700)));
    expect(t.monthlyPct).toBeCloseTo(-2.4, 1);
    expect(trendMultiplier(t, 30)).toBeCloseTo(0.976, 2);
  });
  it("az cihazda ya da kısa sürede eğilim uydurmaz", () => {
    expect(learnTrend(Array(5).fill(pair(10_000, 8_000))).monthlyPct).toBe(0);
    expect(learnTrend(Array(40).fill(pair(10_000, 8_000, 5)))).toEqual({ monthlyPct: 0, samples: 0 });
  });
});

it("eksik kayıtlı veri tamamlanır", () => {
  const l = mergeLearned({ groups: { apple: { refurb_retail: { factor: 0.9, samples: 4 } } } } as never);
  expect(l.groups.apple.refurb_retail.factor).toBe(0.9);
  expect(l.groups.apple.trend.monthlyPct).toBe(0);
  expect(l.groups.samsung.used_listing.factor).toBe(1);
});
