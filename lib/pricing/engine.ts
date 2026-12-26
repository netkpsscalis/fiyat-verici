/**
 * Fiyat motoru. Veritabanına dokunmaz; gözlemleri ve seçimleri alır, fiyatları hesaplar.
 * Hem sunucuda hem tarayıcıda (canlı fiyat etiketi için) çalışır.
 */
import type { ObservationKind, WarrantyType } from "@/lib/db/schema";
import {
  adjustmentFor,
  factorLabel,
  factorsFor,
  type Family,
  type Overrides,
  type Selection,
} from "./conditions";
import { emptyLearned, trendMultiplier, type Learned, type LearnedGroup } from "./learn";
import { brandGroupOf, MARKET_KINDS, type PricingSettings } from "./settings";
import { ageInDays, filterOutliers, freshnessWeight, median, roundPrice, weightedMedian } from "./stats";

export interface Observation {
  kind: ObservationKind;
  source: string;
  price: number;
  observedAt: Date | number;
  warranty?: WarrantyType | null;
  condition?: string | null;
  url?: string | null;
  /** Kaç ilanın ortası (toplu kaynaklar). Yoksa 1. */
  sampleSize?: number | null;
}

/** Toplu bir kayıt en fazla bu kadar tekil gözlem yerine geçer: tek kaynak tek başına "yüksek güven" veremez */
const MAX_SAMPLE_WEIGHT = 3;
const sampleWeight = (o: Observation) => Math.min(Math.max(o.sampleSize ?? 1, 1), MAX_SAMPLE_WEIGHT);
const sampleTotal = (list: Observation[]) => list.reduce((n, o) => n + Math.max(o.sampleSize ?? 1, 1), 0);

export interface UsedObservation extends Observation {
  /** Kaynak oranı, satış oranı, öğrenilen düzeltme ve fiyat eğiliminden sonra hesaba giren değer */
  adjusted: number;
  /** Kendi satışlarından ve yerel ilanlardan öğrenilen düzeltme (1 = yok) */
  learned: number;
  ageDays: number;
}

export type Confidence = "yuksek" | "orta" | "dusuk" | "yok";

export interface Reference {
  /** Kusursuz durumdaki cihazın dükkanda satılabileceği tahmini fiyat */
  value: number | null;
  method: "market" | "buyback" | "none";
  used: UsedObservation[];
  /** Hesaba giren toplam ilan/fiyat sayısı (toplu kayıtlar açılmış haliyle) */
  sampleCount: number;
  newestAgeDays: number | null;
  confidence: Confidence;
}

function inWindow(obs: Observation[], now: number, days: number) {
  return obs.filter((o) => ageInDays(o.observedAt, now) <= days);
}

/** Pencere içinde veri yoksa 90 güne kadar geriye bakar. */
function recent(obs: Observation[], now: number, windowDays: number) {
  const inWin = inWindow(obs, now, windowDays);
  return inWin.length > 0 ? inWin : inWindow(obs, now, 90);
}

/** Yapıştırılan ilanlarda aynı kaynağın en yeni kaydından bu kadar gün eskisi hâlâ sayılır */
const LISTING_SPAN_DAYS = 7;

/**
 * Aynı kaynağın yeni kaydı eskisinin yerine geçer. Yoksa her gün okunan Getmobil fiyatı onlarca ayrı
 * kanıt gibi sayılır, hem fiyat geriden gelir hem de güven olduğundan yüksek görünür.
 */
function newestPerSource(obs: Observation[]): Observation[] {
  const newest = new Map<string, number>();
  const key = (o: Observation) => `${o.kind}|${o.source}`;
  for (const o of obs) newest.set(key(o), Math.max(newest.get(key(o)) ?? 0, Number(o.observedAt)));
  return obs.filter((o) => {
    if (o.kind === "own_sell") return true;
    const gap = ageInDays(o.observedAt, newest.get(key(o))!);
    return o.kind === "used_listing" ? gap <= LISTING_SPAN_DAYS : gap === 0;
  });
}

/**
 * Kaynağın fiyatını dükkandaki bugünkü 2. el satış fiyatına çevirir.
 * Kendi satışın gerçekleşmiş fiyattır: ona sadece fiyat eğilimi uygulanır.
 */
function toMarketValue(o: Observation, s: PricingSettings, saleFactor: number, learned: LearnedGroup, now: number): UsedObservation {
  const trend = trendMultiplier(learned.trend, ageInDays(o.observedAt, now));
  if (o.kind === "own_sell") return toUsed(o, o.price * s.sourceAdjust.own_sell.factor * trend, now);
  const kind = o.kind as "used_listing" | "refurb_retail";
  const fix = learned[kind].factor;
  return toUsed(o, o.price * s.sourceAdjust[kind].factor * saleFactor * fix * trend, now, fix);
}

function kindWeight(o: Observation, s: PricingSettings): number {
  return s.sourceAdjust[o.kind as keyof PricingSettings["sourceAdjust"]]?.weight ?? 1;
}

function toUsed(o: Observation, adjusted: number, now: number, learned = 1): UsedObservation {
  return { ...o, adjusted, learned, ageDays: ageInDays(o.observedAt, now) };
}

/** Yerel kanıtın tek başına yeterli sayıldığı ağırlık (taze 2 ilan gibi) */
const LOCAL_ENOUGH = 1.5;

export function computeReference(
  observations: Observation[],
  opts: { now: Date | number; settings: PricingSettings; releaseYear: number; brandId?: string; learned?: Learned },
): Reference {
  const now = Number(opts.now);
  const s = opts.settings;
  const groupId = brandGroupOf(opts.brandId ?? "apple");
  const saleFactor = s.groups[groupId].saleFactor;
  const learned = (opts.learned ?? emptyLearned()).groups[groupId];

  // 1) 2. el piyasa: kendi satışların, ilanlar, yenilenmiş satış fiyatları
  const allMarket = newestPerSource(
    recent(
      observations.filter((o) => (MARKET_KINDS as string[]).includes(o.kind)),
      now,
      s.windowDays,
    ),
  );
  // Yeterince taze yerel ilan ya da kendi satışın varsa gerçek sokak fiyatı odur; garantili yenilenmiş fiyatı
  // yedek kalır. Tek ilan ya da eskimiş ilan tek başına karar vermez, yenilenmiş fiyatla birlikte tartılır.
  const local = allMarket.filter((o) => o.kind !== "refurb_retail");
  const localStrength = local.reduce((n, o) => n + sampleWeight(o) * freshnessWeight(ageInDays(o.observedAt, now)), 0);
  const market = localStrength >= LOCAL_ENOUGH ? local : allMarket;
  if (market.length > 0) {
    const used = filterOutliers(
      market.map((o) => toMarketValue(o, s, saleFactor, learned, now)),
      (u) => u.adjusted,
    );
    const value = weightedMedian(
      used.map((u) => ({ value: u.adjusted, weight: kindWeight(u, s) * freshnessWeight(u.ageDays) * sampleWeight(u) })),
    );
    const newest = Math.min(...used.map((u) => u.ageDays));
    const effective = used.reduce((n, u) => n + sampleWeight(u), 0);
    let confidence: Confidence = effective >= 5 ? "yuksek" : effective >= 2 ? "orta" : "dusuk";
    // Sadece yenilenmiş fiyat dolaylı bir kanıttır: az satıcı varsa güvenilmez
    if (used.every((u) => u.kind === "refurb_retail")) confidence = sampleTotal(used) >= 3 ? "orta" : "dusuk";
    if (newest > s.freshDays * 2) confidence = "dusuk";
    else if (newest > s.freshDays && confidence === "yuksek") confidence = "orta";
    return { value, method: "market", used, sampleCount: sampleTotal(used), newestAgeDays: newest, confidence };
  }

  // 2) Sadece rakip geri alım teklifleri varsa: geri alım fiyatından satış değerine geri git
  const buyback = recent(
    observations.filter((o) => o.kind === "buyback"),
    now,
    s.windowDays,
  );
  if (buyback.length > 0) {
    const used = buyback.map((o) => toUsed(o, o.price / s.buybackRatio, now));
    const value = median(used.map((u) => u.adjusted));
    return {
      value,
      method: "buyback",
      used,
      sampleCount: sampleTotal(used),
      newestAgeDays: Math.min(...used.map((u) => u.ageDays)),
      confidence: "dusuk",
    };
  }

  return { value: null, method: "none", used: [], sampleCount: 0, newestAgeDays: null, confidence: "yok" };
}

export interface AppliedAdjustment {
  factorId: string;
  factorLabel: string;
  optionLabel: string;
  mode: "pct" | "fixed";
  value: number;
}

export interface Adjustments {
  /** Yüzde kesintilerin çarpımı (1 = kesinti yok) */
  multiplier: number;
  /** Sabit TL kesintilerin toplamı */
  fixedTotal: number;
  applied: AppliedAdjustment[];
  /** Cihazın alınmasını engelleyen durumlar */
  blocked: string[];
  /** Cevaplanmamış sorular */
  missing: string[];
}

export function computeAdjustments(family: Family, selection: Selection, overrides: Overrides = {}): Adjustments {
  const out: Adjustments = { multiplier: 1, fixedTotal: 0, applied: [], blocked: [], missing: [] };
  for (const f of factorsFor(family)) {
    const raw = selection[f.id];
    const chosen = f.multi ? (Array.isArray(raw) ? raw : []) : typeof raw === "string" ? [raw] : [];
    if (!f.multi && chosen.length === 0) {
      out.missing.push(factorLabel(f, family));
      continue;
    }
    for (const optId of chosen) {
      const opt = f.options.find((o) => o.id === optId);
      if (!opt) continue;
      if (opt.blocking) out.blocked.push(opt.label);
      const adj = adjustmentFor(f.id, opt, overrides);
      if (adj.value === 0) continue;
      if (adj.mode === "pct") out.multiplier *= 1 - adj.value / 100;
      else out.fixedTotal += adj.value;
      out.applied.push({
        factorId: f.id,
        factorLabel: factorLabel(f, family),
        optionLabel: opt.label,
        mode: adj.mode,
        value: adj.value,
      });
    }
  }
  return out;
}

/**
 * Bu durumda satılan cihazın fiyatından, kusursuz cihazın fiyatını bulur (kesintileri geri ekler).
 * Çok hasarlı cihazda sonuç güvenilmez olduğu için null döner.
 */
export function flawlessPrice(price: number, family: Family, selection: Selection, overrides: Overrides = {}): number | null {
  const adj = computeAdjustments(family, selection, overrides);
  if (adj.blocked.length || adj.multiplier < 0.6) return null;
  return Math.round((price + adj.fixedTotal) / adj.multiplier);
}

export interface PriceTriple {
  min: number;
  mid: number;
  max: number;
}

export interface BuyQuote {
  reference: Reference;
  adjustments: Adjustments;
  /** Bu durumdaki cihazın tahmini satış değeri */
  resale: number | null;
  offers: PriceTriple | null;
  competitor: { median: number; adjusted: number; count: number; sources: string[] } | null;
  warnings: string[];
}

export function computeBuyQuote(input: {
  observations: Observation[];
  family: Family;
  brandId: string;
  releaseYear: number;
  selection: Selection;
  settings: PricingSettings;
  overrides?: Overrides;
  learned?: Learned;
  now?: Date | number;
}): BuyQuote {
  const now = Number(input.now ?? Date.now());
  const s = input.settings;
  const reference = computeReference(input.observations, {
    now,
    settings: s,
    releaseYear: input.releaseYear,
    brandId: input.brandId,
    learned: input.learned,
  });
  const adjustments = computeAdjustments(input.family, input.selection, input.overrides);
  const warnings: string[] = [];

  const buybacks = recent(
    input.observations.filter((o) => o.kind === "buyback"),
    now,
    s.windowDays,
  );
  const bbMedian = median(buybacks.map((o) => o.price));
  const competitor =
    bbMedian === null
      ? null
      : {
          median: bbMedian,
          adjusted: Math.max(0, bbMedian * adjustments.multiplier - adjustments.fixedTotal),
          count: buybacks.length,
          sources: [...new Set(buybacks.map((o) => o.source))],
        };

  if (adjustments.missing.length) warnings.push(`Cevaplanmadı: ${adjustments.missing.join(", ")}`);
  const age = Math.round(reference.newestAgeDays ?? 0);
  if (age > s.freshDays * 2) warnings.push(`En yeni fiyat ${age} günlük. Fiyatları yenilemeden teklif verme.`);
  else if (reference.confidence === "dusuk") warnings.push("Piyasa verisi az. Birkaç ilan yapıştırırsan teklif sağlamlaşır.");
  if (reference.used.length > 0 && reference.used.every((u) => u.kind === "refurb_retail")) {
    warnings.push("Sadece Getmobil fiyatı var, satış tahmini yaklaşık. “En çok”a çıkmadan önce birkaç yerel ilan yapıştır.");
  }
  if (reference.method === "buyback") warnings.push("2. el satış verisi yok; rakip geri alım tekliflerinden tahmin edildi.");

  if (adjustments.blocked.length) {
    return { reference, adjustments, resale: null, offers: null, competitor, warnings: [`ALINMAZ: ${adjustments.blocked.join(", ")}`, ...warnings] };
  }
  if (reference.value === null) {
    return { reference, adjustments, resale: null, offers: null, competitor, warnings: ["Bu model için hiç fiyat verisi yok. İlan fiyatlarını yapıştırarak ekle.", ...warnings] };
  }

  const resale = Math.max(0, reference.value * adjustments.multiplier - adjustments.fixedTotal);
  const own = offersFromResale(resale, s, input.brandId, competitor?.adjusted);
  warnings.push(...own.warnings);

  return {
    reference,
    adjustments,
    resale: roundPrice(resale),
    offers: own.offers,
    competitor,
    warnings,
  };
}

/**
 * Satış fiyatından alış teklifleri: marka grubunun kâr payları ve en az kâr.
 * Kullanıcının "bunu kaça satarım" diye yazdığı fiyat da buradan geçer.
 */
export function offersFromResale(
  resale: number,
  settings: PricingSettings,
  brandId: string,
  competitorAdjusted?: number,
): { offers: PriceTriple; warnings: string[] } {
  const group = settings.groups[brandGroupOf(brandId)];
  const m = group.margins;
  const max = Math.max(0, Math.min(resale * (1 - m.max / 100), resale - group.minProfit));
  const min = Math.min(max, resale * (1 - m.min / 100));
  let mid = resale * (1 - m.mid / 100);
  if (competitorAdjusted !== undefined) mid = (mid + competitorAdjusted) / 2;
  mid = Math.min(max, Math.max(min, mid));
  const warnings = resale - max < group.minProfit ? ["Kâr payı en az kâr tutarının altında kalıyor."] : [];
  return {
    offers: { min: roundPrice(min, "down"), mid: roundPrice(mid, "down"), max: roundPrice(max, "down") },
    warnings,
  };
}
