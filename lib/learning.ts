/**
 * Öğrenme: dükkanın gerçek satışları ve yapıştırılan yerel ilanlar, kaynakların o günkü tahminiyle
 * karşılaştırılır; Getmobil fiyatlarının zaman içindeki değişiminden fiyat eğilimi bulunur.
 * Sonuç "learned" anahtarında saklanır, kullanıcının ayarlarına karışmaz.
 */
import { and, eq, gte, inArray } from "drizzle-orm";
import { getCatalog, getOverrides, getSales, getSettings } from "@/lib/data";
import { db, schema } from "@/lib/db/client";
import { computeReference, flawlessPrice, type Observation } from "@/lib/pricing/engine";
import { emptyLearned, learnFactor, learnTrend, type Learned, type LearnedKind } from "@/lib/pricing/learn";
import { BRAND_GROUPS, brandGroupOf, type BrandGroup } from "@/lib/pricing/settings";
import { ageInDays, DAY_MS } from "@/lib/pricing/stats";

const LOOKBACK_DAYS = 180;
const TREND_DAYS = 75;
/** Satış, o tarihe bu kadar yakın kaynak fiyatıyla karşılaştırılır */
const NEAR_DAYS = 10;
/** Yerel piyasayı temsil etmesi için yapıştırmada en az bu kadar ilan olmalı */
const MIN_LISTINGS = 3;
const KINDS: LearnedKind[] = ["used_listing", "refurb_retail"];

/** Eski sürümün orta fiyat kayıtları ("8 ilan · …") yeni ucuz çeyrek fiyatlarıyla karşılaştırılmaz */
const isComparable = (o: { kind: string; note: string | null }) => o.kind !== "refurb_retail" || Boolean(o.note?.includes("satıcı"));

export async function relearn(): Promise<Learned> {
  const since = new Date(Date.now() - LOOKBACK_DAYS * DAY_MS);
  const [settings, overrides, catalog, sales, listings] = await Promise.all([
    getSettings(),
    getOverrides(),
    getCatalog(),
    getSales({ since }),
    db
      .select()
      .from(schema.priceObservations)
      .where(and(eq(schema.priceObservations.kind, "used_listing"), gte(schema.priceObservations.observedAt, since))),
  ]);
  const modelOf = new Map(catalog.flatMap((b) => b.models).flatMap((m) => m.variants.map((v) => [v.id, m] as const)));

  const ids = [...new Set([...sales, ...listings].map((x) => x.variantId))];
  const nearby = ids.length
    ? await db
        .select()
        .from(schema.priceObservations)
        .where(and(inArray(schema.priceObservations.variantId, ids), gte(schema.priceObservations.observedAt, since)))
    : [];

  /** Tek bir kaynak türünün, o tarihte kusursuz cihaz için verdiği tahmin (öğrenilen düzeltme olmadan) */
  function estimate(variantId: string, kind: LearnedKind, at: Date): number | null {
    const model = modelOf.get(variantId);
    if (!model) return null;
    const obs: Observation[] = nearby
      .filter((o) => o.variantId === variantId && o.kind === kind && isComparable(o))
      .filter((o) => Math.abs(ageInDays(o.observedAt, at)) <= NEAR_DAYS);
    return computeReference(obs, { now: at, settings, releaseYear: model.releaseYear, brandId: model.brandId }).value;
  }

  const ratios = Object.fromEntries(BRAND_GROUPS.map((g) => [g, { used_listing: [], refurb_retail: [] }])) as unknown as Record<
    BrandGroup,
    Record<LearnedKind, number[]>
  >;

  // 1) Gerçek satışlar iki kaynağı da düzeltir
  for (const s of sales) {
    const actual = flawlessPrice(s.price, s.family, s.conditions, overrides);
    if (actual === null) continue;
    for (const kind of KINDS) {
      const predicted = estimate(s.variantId, kind, s.soldAt);
      if (predicted) ratios[brandGroupOf(s.brandId)][kind].push(actual / predicted);
    }
  }

  // 2) Yerel ilanlar Getmobil oranını düzeltir: her cihazın en yeni yapıştırması bir örnektir
  const newest = new Map<string, (typeof listings)[number]>();
  for (const l of listings) {
    if (l.sampleSize < MIN_LISTINGS) continue;
    if (!newest.has(l.variantId) || newest.get(l.variantId)!.observedAt < l.observedAt) newest.set(l.variantId, l);
  }
  for (const l of newest.values()) {
    const local = estimate(l.variantId, "used_listing", l.observedAt);
    const refurb = estimate(l.variantId, "refurb_retail", l.observedAt);
    if (local && refurb) ratios[brandGroupOf(modelOf.get(l.variantId)!.brandId)].refurb_retail.push(local / refurb);
  }

  const learned = emptyLearned();
  for (const g of BRAND_GROUPS) for (const k of KINDS) learned.groups[g][k] = learnFactor(ratios[g][k]);

  // 3) Fiyat eğilimi: aynı cihazın Getmobil fiyatı zamanla nasıl değişti
  const history = await db
    .select({
      variantId: schema.priceObservations.variantId,
      kind: schema.priceObservations.kind,
      note: schema.priceObservations.note,
      price: schema.priceObservations.price,
      at: schema.priceObservations.observedAt,
    })
    .from(schema.priceObservations)
    .where(and(eq(schema.priceObservations.source, "getmobil"), gte(schema.priceObservations.observedAt, new Date(Date.now() - TREND_DAYS * DAY_MS))));
  const series: Record<BrandGroup, Map<string, { at: number; price: number }[]>> = {
    apple: new Map(),
    samsung: new Map(),
    xiaomi: new Map(),
    diger: new Map(),
  };
  for (const h of history) {
    const model = modelOf.get(h.variantId);
    if (!model || !isComparable(h)) continue;
    const m = series[brandGroupOf(model.brandId)];
    m.set(h.variantId, [...(m.get(h.variantId) ?? []), { at: h.at.getTime(), price: h.price }]);
  }
  for (const g of BRAND_GROUPS) learned.groups[g].trend = learnTrend([...series[g].values()]);

  learned.updatedAt = Date.now();
  await db
    .insert(schema.settings)
    .values({ key: "learned", value: learned })
    .onConflictDoUpdate({ target: schema.settings.key, set: { value: learned } });
  return learned;
}
