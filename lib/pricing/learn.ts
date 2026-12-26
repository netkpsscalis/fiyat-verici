/**
 * Öğrenilen düzeltmeler: dükkanın gerçek satışları ve yapıştırılan yerel ilanlar, kaynakların tahminiyle
 * karşılaştırılır. Veritabanına dokunmaz. Az veriyle büyük değişiklik yapmaz: örnek sayısı arttıkça
 * düzeltme yavaş yavaş devreye girer.
 */
import { BRAND_GROUPS, type BrandGroup } from "./settings";
import { DAY_MS, filterOutliers, median } from "./stats";

export type LearnedKind = "used_listing" | "refurb_retail";

export interface LearnedFactor {
  /** Kaynağın tahmini × bu katsayı = dükkanda gerçekleşen fiyat */
  factor: number;
  samples: number;
}

export interface LearnedTrend {
  /** Fiyatların aylık değişimi (%). -2 = ayda %2 düşüyor */
  monthlyPct: number;
  samples: number;
}

export type LearnedGroup = Record<LearnedKind, LearnedFactor> & { trend: LearnedTrend };

export interface Learned {
  groups: Record<BrandGroup, LearnedGroup>;
  updatedAt: number | null;
}

const emptyGroup = (): LearnedGroup => ({
  used_listing: { factor: 1, samples: 0 },
  refurb_retail: { factor: 1, samples: 0 },
  trend: { monthlyPct: 0, samples: 0 },
});

export function emptyLearned(): Learned {
  return {
    groups: Object.fromEntries(BRAND_GROUPS.map((g) => [g, emptyGroup()])) as Record<BrandGroup, LearnedGroup>,
    updatedAt: null,
  };
}

/** Kayıtlı veri eksik ya da eski biçimdeyse boş değerlerle tamamlanır */
export function mergeLearned(stored: Partial<Learned> | null | undefined): Learned {
  const base = emptyLearned();
  if (!stored?.groups) return base;
  for (const g of BRAND_GROUPS) base.groups[g] = { ...base.groups[g], ...stored.groups[g] };
  return { ...base, updatedAt: stored.updatedAt ?? null };
}

/** Bu kadar örnekte düzeltmenin yarısı uygulanır */
const FACTOR_PRIOR = 3;
const FACTOR_LIMIT = { min: 0.7, max: 1.3 };

/** ratios: gerçekleşen fiyat / tahmin */
export function learnFactor(ratios: number[]): LearnedFactor {
  const kept = filterOutliers(
    ratios.filter((r) => Number.isFinite(r) && r > 0),
    (r) => r,
  );
  const m = median(kept);
  if (m === null) return { factor: 1, samples: 0 };
  const shrunk = Math.exp((Math.log(m) * kept.length) / (kept.length + FACTOR_PRIOR));
  const factor = Math.min(FACTOR_LIMIT.max, Math.max(FACTOR_LIMIT.min, shrunk));
  return { factor: Math.round(factor * 1000) / 1000, samples: kept.length };
}

const TREND_MIN_SAMPLES = 8;
const TREND_PRIOR = 10;
const TREND_LIMIT = 5;
const TREND_MIN_SPAN_DAYS = 14;

/** series: her varyantın aynı kaynaktan zaman içindeki fiyatları */
export function learnTrend(series: { at: number; price: number }[][]): LearnedTrend {
  const rates: number[] = [];
  for (const s of series) {
    const sorted = [...s].sort((a, b) => a.at - b.at);
    const first = sorted[0];
    const last = sorted[sorted.length - 1];
    if (!first || !last || first.price <= 0) continue;
    const days = (last.at - first.at) / DAY_MS;
    if (days < TREND_MIN_SPAN_DAYS) continue;
    rates.push((Math.log(last.price / first.price) * 30) / days);
  }
  if (rates.length < TREND_MIN_SAMPLES) return { monthlyPct: 0, samples: rates.length };
  const m = median(filterOutliers(rates, (r) => r))!;
  const pct = (Math.exp((m * rates.length) / (rates.length + TREND_PRIOR)) - 1) * 100;
  return { monthlyPct: Math.round(Math.min(TREND_LIMIT, Math.max(-TREND_LIMIT, pct)) * 100) / 100, samples: rates.length };
}

/** `ageDays` gün önceki bir fiyatı bugüne taşıyan çarpan */
export function trendMultiplier(trend: LearnedTrend, ageDays: number): number {
  return Math.pow(1 + trend.monthlyPct / 100, Math.max(0, ageDays) / 30);
}
