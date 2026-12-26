/** Sunucu tarafı veri okuma. Sadece server component ve server action'lardan çağrılır. */
import { and, desc, eq, gte } from "drizzle-orm";
import { db, schema } from "@/lib/db/client";
import type { Family, Overrides, Selection } from "@/lib/pricing/conditions";
import { flawlessPrice } from "@/lib/pricing/engine";
import { mergeLearned, type Learned } from "@/lib/pricing/learn";
import { mergeSettings, type PricingSettings } from "@/lib/pricing/settings";
import { DAY_MS } from "@/lib/pricing/stats";
import { formatTL } from "@/lib/format";
import type { CatalogBrand, CatalogModel, CatalogVariant, ObservationDTO } from "@/lib/types";

export async function getCatalog(): Promise<CatalogBrand[]> {
  const [brands, models, variants] = await Promise.all([
    db.select().from(schema.brands).orderBy(schema.brands.sort),
    db.select().from(schema.models),
    db.select().from(schema.variants),
  ]);

  const variantsByModel = new Map<string, CatalogVariant[]>();
  for (const v of variants) {
    const list = variantsByModel.get(v.modelId) ?? [];
    list.push({ id: v.id, ramGb: v.ramGb, storageGb: v.storageGb });
    variantsByModel.set(v.modelId, list);
  }
  for (const list of variantsByModel.values()) {
    list.sort((a, b) => a.storageGb - b.storageGb || (a.ramGb ?? 0) - (b.ramGb ?? 0));
  }

  const brandName = new Map(brands.map((b) => [b.id, b.name]));
  const modelsByBrand = new Map<string, CatalogModel[]>();
  // Yeni modeller önce: dükkana en çok onlar geliyor
  const byName = new Intl.Collator("tr", { numeric: true });
  // Aynı ailede üst model önce: "S25 Ultra, S25+, S25 Edge, S25, S25 FE"
  const TIERS: [RegExp, number][] = [
    [/\b(ultra|pro max)$/i, 0],
    [/\bpro$/i, 1],
    [/(\+|\bplus)$/i, 1.5],
    [/\b(edge|air)$/i, 2],
    [/(\bfe|\blite|\de)$/i, 4],
  ];
  const tier = (name: string) => TIERS.find(([re]) => re.test(name))?.[1] ?? 3;
  const family = (name: string) => name.replace(/\s*(\+|plus|ultra|pro max|pro|edge|fe|lite)\s*$/i, "").replace(/(\d)e$/i, "$1");
  for (const m of [...models].sort(
    (a, b) =>
      b.releaseYear - a.releaseYear || byName.compare(family(b.name), family(a.name)) || tier(a.name) - tier(b.name),
  )) {
    const list = modelsByBrand.get(m.brandId) ?? [];
    list.push({
      id: m.id,
      brandId: m.brandId,
      brandName: brandName.get(m.brandId) ?? m.brandId,
      name: m.name,
      series: m.series,
      releaseYear: m.releaseYear,
      family: m.family,
      hasBatteryHealth: m.hasBatteryHealth,
      variants: variantsByModel.get(m.id) ?? [],
    });
    modelsByBrand.set(m.brandId, list);
  }

  return brands.map((b) => ({ id: b.id, name: b.name, models: modelsByBrand.get(b.id) ?? [] }));
}

function toDTO(o: typeof schema.priceObservations.$inferSelect): ObservationDTO {
  return {
    id: o.id,
    kind: o.kind,
    source: o.source,
    price: o.price,
    sampleSize: o.sampleSize,
    observedAt: o.observedAt.getTime(),
    warranty: o.warranty,
    condition: o.condition,
    url: o.url,
    note: o.note,
  };
}

/** Hesapta en fazla 90 gün geriye bakılır */
const OBSERVATION_DAYS = 90;

/**
 * Varyantın piyasa fiyatları + dükkanın kendi satışları. Satışlar ayrıca kopyalanmaz: her seferinde işlem
 * kaydından, satıldığı durumun kesintileri geri eklenerek "kusursuz cihaz" fiyatına çevrilir. Böylece satış
 * silinince ya da kesinti oranı değişince hesap kendiliğinden düzelir.
 */
export async function getObservations(variantId: string): Promise<ObservationDTO[]> {
  const since = new Date(Date.now() - OBSERVATION_DAYS * DAY_MS);
  const [rows, sales, overrides] = await Promise.all([
    db
      .select()
      .from(schema.priceObservations)
      .where(and(eq(schema.priceObservations.variantId, variantId), gte(schema.priceObservations.observedAt, since)))
      .orderBy(desc(schema.priceObservations.observedAt))
      .limit(500),
    getSales({ since, variantId }),
    getOverrides(),
  ]);
  const own = sales.flatMap((s): ObservationDTO[] => {
    const price = flawlessPrice(s.price, s.family, s.conditions, overrides);
    if (price === null) return [];
    return [
      {
        id: -s.id,
        kind: "own_sell",
        source: "own",
        price,
        sampleSize: 1,
        observedAt: s.soldAt.getTime(),
        warranty: null,
        condition: null,
        url: null,
        note: price === s.price ? null : `${formatTL(s.price)} satıldı, durum kesintileri geri eklendi`,
      },
    ];
  });
  return [...own, ...rows.map(toDTO)];
}

export interface Sale {
  id: number;
  variantId: string;
  brandId: string;
  family: Family;
  price: number;
  conditions: Selection;
  soldAt: Date;
}

export async function getSales(opts: { since: Date; variantId?: string }): Promise<Sale[]> {
  const rows = await db
    .select({ t: schema.transactions, m: schema.models })
    .from(schema.transactions)
    .innerJoin(schema.variants, eq(schema.transactions.variantId, schema.variants.id))
    .innerJoin(schema.models, eq(schema.variants.modelId, schema.models.id))
    .where(
      and(
        eq(schema.transactions.type, "sell"),
        gte(schema.transactions.createdAt, opts.since),
        opts.variantId ? eq(schema.transactions.variantId, opts.variantId) : undefined,
      ),
    );
  return rows.map(({ t, m }) => ({
    id: t.id,
    variantId: t.variantId,
    brandId: m.brandId,
    family: m.family,
    price: t.price,
    conditions: (t.conditions ?? {}) as Selection,
    soldAt: t.createdAt,
  }));
}

/** Günlük Getmobil güncellemesi yaşıyor mu? Sessizce durursa Ayarlar'da görünsün */
export async function getSourceHealth(): Promise<{ ok: boolean; ageDays: number | null; error: string | null }> {
  const [row] = await db.select().from(schema.sourceStatus).where(eq(schema.sourceStatus.source, "getmobil"));
  const ageDays = row?.lastOkAt ? (Date.now() - row.lastOkAt.getTime()) / DAY_MS : null;
  return { ok: ageDays !== null && ageDays < 2.5 && !row.lastError, ageDays, error: row?.lastError ?? null };
}

export async function getLearned(): Promise<Learned> {
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, "learned"));
  return mergeLearned(row?.value as Partial<Learned> | undefined);
}

export async function getSettings(): Promise<PricingSettings> {
  const [row] = await db.select().from(schema.settings).where(eq(schema.settings.key, "pricing"));
  return mergeSettings(row?.value as Partial<PricingSettings> | undefined);
}

export async function getOverrides(): Promise<Overrides> {
  const rows = await db.select().from(schema.deductionOverrides);
  return Object.fromEntries(rows.map((r) => [`${r.factorId}:${r.optionId}`, { mode: r.mode, value: r.value }]));
}
