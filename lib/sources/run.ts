/**
 * Kaynak çalıştırıcı: Getmobil'deki 2. el (yenilenmiş) fiyatları okur, sonuçları piyasa fiyatı olarak yazar.
 * Aynı gün tekrar çalışırsa o günün kaydını günceller (çift kayıt olmaz).
 */
import { and, eq, gte, max } from "drizzle-orm";
import { modelId as buildModelId, variantId as buildVariantId } from "@/data/seed/devices";
import { guessReleaseYear } from "@/lib/catalogYear";
import { getCatalog } from "@/lib/data";
import { db, schema } from "@/lib/db/client";
import { formatTL } from "@/lib/format";
import type { CatalogModel } from "@/lib/types";
import { BRAND_NAMES } from "./catalogAuto";
import { fetchGetmobil, folderKeys, GETMOBIL_SITEMAP, modelsFromSitemap, type PriceSummary } from "./getmobil";
import { politeFetch } from "./http";

export const SOURCES = ["getmobil"] as const;
export type SourceId = string;

export interface RunSummary {
  source: SourceId;
  ok: boolean;
  count: number;
  message: string;
}

function startOfDay(d = new Date()) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

/** Bir varyant için bir kaynaktan günde tek kayıt: aynı günün eski kaydı silinip yenisi yazılır. */
async function writeDaily(row: {
  variantId: string;
  kind: typeof schema.priceObservations.$inferInsert.kind;
  source: string;
  price: number;
  url: string | null;
  note: string | null;
  warranty?: typeof schema.priceObservations.$inferInsert.warranty;
  sampleSize?: number;
}) {
  await db
    .delete(schema.priceObservations)
    .where(
      and(
        eq(schema.priceObservations.variantId, row.variantId),
        eq(schema.priceObservations.source, row.source),
        eq(schema.priceObservations.kind, row.kind),
        gte(schema.priceObservations.observedAt, startOfDay()),
      ),
    );
  await db.insert(schema.priceObservations).values({ ...row, warranty: row.warranty ?? null, observedAt: new Date() });
}

/** Modeli (ve markasını) kataloğa ekler; varyantı yoksa sonra oluşur. */
async function ensureModel(brandId: string, name: string): Promise<string> {
  const id = buildModelId(brandId, name);
  await db.insert(schema.brands).values({ id: brandId, name: BRAND_NAMES[brandId] ?? brandId, sort: 90 }).onConflictDoNothing();
  await db
    .insert(schema.models)
    .values({
      id,
      brandId,
      name,
      series: name.split(" ")[0],
      releaseYear: guessReleaseYear(brandId, name) ?? new Date().getFullYear() - 1,
      family: brandId === "apple" ? "iphone" : "android",
      hasBatteryHealth: brandId === "apple",
      sort: 0,
    })
    .onConflictDoNothing();
  return id;
}

/** Katalogda olmayan bir telefonu kataloğa ekler ve varyant kimliğini döndürür. */
async function ensureVariant(c: { brandId: string; name: string; ramGb: number | null; storageGb: number }): Promise<string> {
  const modelId = await ensureModel(c.brandId, c.name);
  const variant = { ramGb: c.ramGb, storageGb: c.storageGb };
  const vId = buildVariantId(modelId, variant);
  await db.insert(schema.variants).values({ id: vId, modelId, ...variant }).onConflictDoNothing();
  return vId;
}

async function setStatus(source: string, ok: boolean, count: number, error: string | null) {
  const now = new Date();
  const values = { source, lastRunAt: now, lastCount: count, lastError: error, ...(ok ? { lastOkAt: now } : {}) };
  await db.insert(schema.sourceStatus).values(values).onConflictDoUpdate({ target: schema.sourceStatus.source, set: values });
}

async function enabledSources(): Promise<Set<string>> {
  const rows = await db.select().from(schema.sourceStatus);
  const disabled = new Set(rows.filter((r) => !r.enabled).map((r) => r.source));
  return new Set(SOURCES.filter((s) => !disabled.has(s)));
}

/** Site haritası günde birkaç kez değişir; aynı sunucuda art arda bakılan cihazlar için yeniden indirilmez */
let sitemapCache: { xml: string; at: number } | null = null;
const SITEMAP_TTL_MS = 3 * 3_600_000;

async function sitemap(): Promise<string> {
  if (!sitemapCache || Date.now() - sitemapCache.at > SITEMAP_TTL_MS) {
    sitemapCache = { xml: await politeFetch(GETMOBIL_SITEMAP), at: Date.now() };
  }
  return sitemapCache.xml;
}

const priceRow = (summary: PriceSummary, url: string | null) => ({
  kind: "refurb_retail" as const,
  source: "getmobil",
  price: summary.low,
  url,
  note: `${summary.sellers} satıcı · en ucuz ${formatTL(summary.min)} · orta ${formatTL(summary.median)}`,
  sampleSize: summary.sellers,
});

/** En uzun süredir okunmayan modeller önce: süre yetmezse ertesi gün kalanlardan devam edilir */
async function stalestFirst(models: CatalogModel[]): Promise<CatalogModel[]> {
  const rows = await db
    .select({ modelId: schema.variants.modelId, at: max(schema.priceObservations.observedAt) })
    .from(schema.priceObservations)
    .innerJoin(schema.variants, eq(schema.priceObservations.variantId, schema.variants.id))
    .where(eq(schema.priceObservations.source, "getmobil"))
    .groupBy(schema.variants.modelId);
  const last = new Map(rows.map((r) => [r.modelId, r.at?.getTime() ?? 0]));
  const today = startOfDay().getTime();
  return models
    .filter((m) => (last.get(m.id) ?? 0) < today)
    .sort((a, b) => (last.get(a.id) ?? 0) - (last.get(b.id) ?? 0));
}

export async function runGetmobil(
  opts: { modelIds?: string[]; storageGb?: number; maxMinutes?: number; log?: (m: string) => void } = {},
): Promise<RunSummary> {
  const log = opts.log ?? (() => {});
  const single = Boolean(opts.modelIds);
  let count = 0;
  try {
    const sitemapXml = await sitemap();
    let addedModels = 0;
    // Tüm katalog taranıyorsa önce Getmobil'deki modeller kataloğa eklenir
    if (!single) {
      const known = (await getCatalog()).flatMap((b) => b.models);
      const existing = new Set(known.map((m) => m.id));
      // Katalogda başka yazılışla duran model ikinci kez eklenmez ("Galaxy S10+" ve "galaxy-s10-plus")
      const covered = new Set(known.flatMap(folderKeys));
      for (const entry of modelsFromSitemap(sitemapXml)) {
        const id = buildModelId(entry.brandId, entry.name);
        if (existing.has(id) || covered.has(entry.key)) continue;
        await ensureModel(entry.brandId, entry.name);
        existing.add(id);
        addedModels++;
      }
      if (addedModels) log(`  kataloğa eklenen model: ${addedModels}`);
    }
    const all = (await getCatalog()).flatMap((b) => b.models);
    const models = single ? all.filter((m) => opts.modelIds!.includes(m.id)) : await stalestFirst(all);
    const byId = new Map(models.map((m) => [m.id, m]));

    const { missing, postponed } = await fetchGetmobil(models, {
      log,
      sitemapXml,
      storageGb: opts.storageGb,
      // Tek cihaza bakılırken daha çok renk ve derece okunur: fiyat daha çok satıcıya dayanır
      pages: opts.storageGb ? { listed: 3, linked: 2 } : { listed: 2, linked: 1 },
      deadline: opts.maxMinutes ? Date.now() + opts.maxMinutes * 60_000 : undefined,
      onModel: async ({ results, missingVariants }) => {
        for (const r of results) await writeDaily({ variantId: r.variantId, ...priceRow(r.summary, r.url) });
        // Katalogda olmayan hafıza seçenekleri oluşturulur ve fiyatları yazılır
        for (const mv of missingVariants) {
          const model = byId.get(mv.modelId)!;
          const variantId = await ensureVariant({ brandId: model.brandId, name: model.name, ramGb: mv.ramGb, storageGb: mv.storageGb });
          await writeDaily({ variantId, ...priceRow(mv.summary, null) });
        }
        count += results.length + missingVariants.length;
      },
    });

    const onSite = models.length - missing.length;
    // Site yapısı değişirse sayfalar açılır ama fiyat okunamaz; sessizce "başarılı" sayılmaz
    const lostBrand = !single && lostABrand(models, new Set(missing));
    if (!single && (lostBrand || (onSite > 0 && count === 0))) {
      throw new Error(lostBrand ? "iPhone ya da Samsung sayfaları bulunamadı: Getmobil site yapısı değişmiş olabilir." : "Sayfalar açıldı ama fiyat okunamadı.");
    }
    const message = `${count} hafıza güncellendi${addedModels ? `, ${addedModels} yeni model` : ""}${postponed ? ` · ${postponed} model sonraki güne kaldı` : ""}${missing.length ? ` · Getmobil'de olmayan: ${missing.length} model` : ""}`;
    if (!single) await setStatus("getmobil", true, count, null);
    return { source: "getmobil", ok: true, count, message };
  } catch (e) {
    const message = (e as Error).message;
    if (!single) await setStatus("getmobil", false, count, message);
    return { source: "getmobil", ok: false, count, message };
  }
}

/** Apple ya da Samsung'un hiçbir modeli sitede bulunamadıysa okuyucu bozulmuştur */
function lostABrand(models: CatalogModel[], missing: Set<string>): boolean {
  return ["apple", "samsung"].some((b) => {
    const mine = models.filter((m) => m.brandId === b);
    return mine.length >= 10 && mine.every((m) => missing.has(m.name));
  });
}

export async function runAll(
  opts: { only?: SourceId; modelIds?: string[]; maxMinutes?: number; log?: (m: string) => void } = {},
): Promise<RunSummary[]> {
  const enabled = await enabledSources();
  if (opts.only && opts.only !== "getmobil") return [];
  if (!opts.only && !enabled.has("getmobil")) return [];
  opts.log?.("▶ getmobil");
  return [await runGetmobil(opts)];
}
