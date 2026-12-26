/**
 * Getmobil yenilenmiş cihaz satış fiyatları. Site haritasından modelin ürün sayfaları bulunur; her sayfa
 * bir hafıza + renk + kozmetik derece içindir ve o cihazı satan dükkanların fiyatlarını listeler.
 */
import { slug } from "@/data/seed/devices";
import { median, quantile } from "@/lib/pricing/stats";
import type { CatalogModel } from "@/lib/types";
import { politeFetch } from "./http";
import { extractOffers, parseSize, type ExtractedOffer } from "./jsonld";

export const GETMOBIL_SITEMAP = "https://getmobil.com/sitemap_products.xml";

/** Aynı model bazen farklı yazılır: "samsung-galaxy-a24", "a53", "xiaomi-redmi-note-12" → diğerleriyle aynı biçime getirilir */
function cleanFolder(brand: string, folder: string): string {
  if (brand === "samsung") return folder.replace(/^samsung-/, "").replace(/^(?=[asmz]\d)/, "galaxy-");
  if (brand === "xiaomi") return folder.replace(/^xiaomi-(?=redmi|poco|mi-)/, "");
  return folder;
}

/** Site haritasındaki ürün linklerini "marka/model" klasörüne göre gruplar. */
export function groupSitemap(xml: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  // iPhone adreslerinde işletim sistemi klasörü yok (cep-telefonu/apple/iphone-13/…), Android'de var
  // (cep-telefonu/android-telefonlar/samsung/galaxy-s24/…)
  for (const m of xml.matchAll(/<loc>(https:\/\/getmobil\.com\/satin-al\/cep-telefonu\/(?:[^/<]+\/)?([^/<]+)\/([^/<]+)\/[^/<]+\/?)<\/loc>/g)) {
    const key = `${m[2]}/${cleanFolder(m[2], m[3])}`;
    out.set(key, [...(out.get(key) ?? []), m[1]]);
  }
  return out;
}

/** Katalogdaki modelin Getmobil'deki klasör adı adayları */
export function folderKeys(model: CatalogModel): string[] {
  const s = slug(model.name);
  const brands = model.brandId === "xiaomi" ? ["xiaomi", "redmi", "poco"] : [model.brandId];
  const base = [s, s.replace(/^xiaomi-/, ""), s.replace(/^(redmi|poco)-/, "")];
  // Getmobil bazı modellere "-5g" ekliyor (galaxy-s22-5g, galaxy-a56-5g); önce tam ad denenir
  const names = new Set([...base, ...base.map((n) => `${n}-5g`)]);
  return [...names].flatMap((n) => brands.map((b) => `${b}/${n}`));
}

/** Teklifleri katalog varyantlarına dağıtır. RAM yazmıyorsa aynı depolamalı bütün varyantlara gider. */
export function offersByVariant(
  model: CatalogModel,
  offers: ExtractedOffer[],
): { byVariant: Map<string, number[]>; missing: { ramGb: number | null; storageGb: number; prices: number[] }[] } {
  const out = new Map<string, number[]>();
  const missing = new Map<string, { ramGb: number | null; storageGb: number; prices: number[] }>();
  for (const o of offers) {
    if (o.inStock === false || o.condition === "new") continue;
    if (o.currency && o.currency !== "TRY") continue;
    const size = parseSize(o.size) ?? parseSize(o.name);
    if (!size) continue;
    const targets = model.variants.filter(
      (v) => v.storageGb === size.storageGb && (size.ramGb === null || v.ramGb === null || v.ramGb === size.ramGb),
    );
    if (targets.length === 0) {
      // Katalogda olmayan hafıza seçeneği: çağıran taraf ekleyebilsin diye bildirilir
      const key = `${size.ramGb ?? ""}/${size.storageGb}`;
      const cur = missing.get(key) ?? { ramGb: size.ramGb, storageGb: size.storageGb, prices: [] };
      cur.prices.push(o.price);
      missing.set(key, cur);
      continue;
    }
    for (const v of targets) out.set(v.id, [...(out.get(v.id) ?? []), o.price]);
  }
  return { byVariant: out, missing: [...missing.values()] };
}

/** Getmobil site haritasındaki marka klasörü → katalogdaki marka */
const BRAND_FOLDERS: Record<string, string> = {
  apple: "apple",
  samsung: "samsung",
  xiaomi: "xiaomi",
  redmi: "xiaomi",
  poco: "xiaomi",
  oppo: "oppo",
  honor: "honor",
  huawei: "huawei",
  realme: "realme",
  vivo: "vivo",
  tecno: "tecno",
  infinix: "infinix",
  "general-mobile": "general-mobile",
  casper: "casper",
  reeder: "reeder",
  omix: "omix",
  nothing: "nothing",
  tcl: "tcl",
  zte: "zte",
  alcatel: "alcatel",
  motorola: "motorola",
  oneplus: "oneplus",
  google: "google",
  nokia: "nokia",
  sony: "sony",
  asus: "asus",
};

/** "galaxy-s24-ultra" → "Galaxy S24 Ultra", "iphone-15-pro" → "iPhone 15 Pro" */
export function modelNameFromSlug(slug: string, brandId: string): string {
  const words = slug.replace(/-5g$/, "").split("-");
  return words
    .map((w) => {
      if (w === "iphone") return "iPhone";
      if (w === "poco") return "POCO";
      if (/^\d/.test(w)) return w.toUpperCase();
      if (w.length <= 2) return w.toUpperCase();
      return w.charAt(0).toLocaleUpperCase("tr") + w.slice(1);
    })
    .join(" ")
    .replace(/^Apple /, "")
    .trim();
}

/** Getmobil POCO/Redmi/Xiaomi klasörlerinde adı seri öneki olmadan yazar ("x7-pro", "14t"): katalogdaki adla aynı olsun */
export function withSeriesPrefix(folder: string, name: string): string {
  if (folder === "poco" && !/^poco\b/i.test(name)) return `POCO ${name}`;
  if (folder === "redmi" && !/^redmi\b/i.test(name)) return `Redmi ${name}`;
  if (folder === "xiaomi") {
    if (/^MI\b/.test(name)) return name.replace(/^MI\b/, "Mi").replace(/(\d+) T\b/, "$1T");
    if (/^\d/.test(name)) return `Xiaomi ${name}`;
    if (/^[XFMC]\d/.test(name)) return `POCO ${name}`;
  }
  return name;
}

/** Site haritasındaki bütün telefon modelleri: kataloğu genişletmek için */
export function modelsFromSitemap(xml: string): { brandId: string; name: string; key: string }[] {
  const out: { brandId: string; name: string; key: string }[] = [];
  for (const key of groupSitemap(xml).keys()) {
    const [folder, modelSlug] = key.split("/");
    const brandId = BRAND_FOLDERS[folder];
    if (!brandId || !modelSlug) continue;
    const name = withSeriesPrefix(folder, modelNameFromSlug(modelSlug, brandId));
    if (name.split(" ").length > 5 || name.length > 40) continue;
    out.push({ brandId, name, key });
  }
  return out;
}

/** Ürün adresindeki hafıza: "…-iphone-13-128-gb-mavi-813/" → 128 */
export function storageFromUrl(url: string): number | null {
  const m = /-(\d{2,4})-gb(?=[-/])|-(\d)-tb(?=[-/])/.exec(url);
  if (!m) return null;
  return m[2] ? Number(m[2]) * 1024 : Number(m[1]);
}

/** Sayfadaki aynı modelin diğer renk ve kozmetik derece sayfaları */
export function linkedPages(html: string): string[] {
  const found = html.matchAll(/"url":"(https:\/\/getmobil\.com\/satin-al\/cep-telefonu\/[^"#]+)"/g);
  return [...new Set([...found].map((m) => m[1]))];
}

/**
 * Kusursuz cihazın fiyatını anlatan teklifler: "İyi" ve altı kozmetik dereceler alınmaz, aynı satıcının
 * birkaç rengi varsa en ucuzu sayılır (yoksa çok renk satan dükkan fiyatı kendine çeker).
 */
export function comparableOffers(offers: ExtractedOffer[]): ExtractedOffer[] {
  const best = new Map<string, ExtractedOffer>();
  offers.forEach((o, i) => {
    if (o.inStock === false || (o.grade && !/^(mükemmel|premium)/i.test(o.grade))) return;
    const key = `${o.seller ?? `#${i}`}|${o.size ?? o.name}`;
    const cur = best.get(key);
    if (!cur || o.price < cur.price) best.set(key, o);
  });
  return [...best.values()];
}

export interface PriceSummary {
  /** Satıcıların ucuz çeyreği: müşteri aynı cihazın pahalısını almaz, pahalı ilanlar satılmadan bekler */
  low: number;
  median: number;
  min: number;
  max: number;
  sellers: number;
}

export function summarizePrices(prices: number[]): PriceSummary | null {
  // Uç fiyat ayıklanmaz: çeyrek zaten tek tük uç fiyattan etkilenmez, ayıklama en ucuz gerçek satıcıyı atabiliyordu
  if (prices.length === 0) return null;
  return {
    low: Math.round(quantile(prices, 0.25)!),
    median: Math.round(median(prices)!),
    min: Math.min(...prices),
    max: Math.max(...prices),
    sellers: prices.length,
  };
}

export interface SourceResult {
  variantId: string;
  summary: PriceSummary;
  url: string;
}

export interface MissingVariant {
  modelId: string;
  ramGb: number | null;
  storageGb: number;
  summary: PriceSummary;
}

/** Art arda bu kadar sayfa açılmazsa site erişimi kesmiş demektir; ısrar edilmez */
const MAX_FAILURES = 4;

export async function fetchGetmobil(
  models: CatalogModel[],
  opts: {
    log?: (msg: string) => void;
    sitemapXml?: string;
    /** Sadece bu hafıza okunur (Al ekranında bakılan cihaz) */
    storageGb?: number;
    /** Hafıza başına site haritasından okunacak renk sayfası ve oradan gidilecek başka derece sayfası */
    pages?: { listed: number; linked: number };
    /** Bu andan sonra yeni modele başlanmaz; kalanlar bir sonraki çalışmada okunur */
    deadline?: number;
    /** Her model bitince çağrılır: uzun çalışma yarıda kesilse de okunanlar kaydedilmiş olur */
    onModel?: (r: { results: SourceResult[]; missingVariants: MissingVariant[] }) => Promise<void>;
  } = {},
): Promise<{ results: SourceResult[]; missing: string[]; postponed: number }> {
  const log = opts.log ?? (() => {});
  const pages = opts.pages ?? { listed: 2, linked: 1 };
  const groups = groupSitemap(opts.sitemapXml ?? (await politeFetch(GETMOBIL_SITEMAP)));
  const listedUrls = new Set([...groups.values()].flat());
  const results: SourceResult[] = [];
  const missing: string[] = [];
  let failures = 0;
  let postponed = 0;

  async function read(url: string): Promise<string | null> {
    try {
      const html = await politeFetch(url);
      failures = 0;
      return html;
    } catch (e) {
      log(`  ${url}: ${(e as Error).message}`);
      if (++failures >= MAX_FAILURES) throw e;
      return null;
    }
  }

  for (const model of models) {
    const key = folderKeys(model).find((k) => groups.has(k));
    if (!key) {
      missing.push(model.name);
      continue;
    }
    if (opts.deadline && Date.now() > opts.deadline) {
      postponed++;
      continue;
    }
    // eSIM'li cihazlar Türkiye'de ayrı fiyatlanır, karıştırılmaz
    const urls = groups.get(key)!.filter((u) => !u.includes("-esim-"));
    const storages = [...new Set(urls.map(storageFromUrl))].filter((s) => !opts.storageGb || s === opts.storageGb);
    const found: SourceResult[] = [];
    const missingVariants: MissingVariant[] = [];

    for (const storage of storages) {
      const listed = urls.filter((u) => storageFromUrl(u) === storage).slice(0, pages.listed);
      const offers: ExtractedOffer[] = [];
      const linked = new Set<string>();
      for (const url of listed) {
        const html = await read(url);
        if (!html) continue;
        offers.push(...extractOffers(html));
        for (const u of linkedPages(html)) {
          if (!listedUrls.has(u) && !u.includes("-esim-") && storageFromUrl(u) === storage) linked.add(u);
        }
      }
      // Site haritasında olmayan derece sayfaları: yeni numaralılar "Premium", eskiler çoğunlukla "İyi"
      const idOf = (u: string) => Number(/-(\d+)\/?$/.exec(u)?.[1] ?? 0);
      for (const url of [...linked].sort((a, b) => idOf(b) - idOf(a)).slice(0, pages.linked)) {
        const html = await read(url);
        if (html) offers.push(...extractOffers(html));
      }
      const res = offersByVariant(model, comparableOffers(offers));
      for (const [variantId, prices] of res.byVariant) {
        const summary = summarizePrices(prices);
        if (summary) found.push({ variantId, summary, url: listed[0] });
      }
      for (const m of res.missing) {
        const summary = summarizePrices(m.prices);
        if (summary) missingVariants.push({ modelId: model.id, ramGb: m.ramGb, storageGb: m.storageGb, summary });
      }
    }
    await opts.onModel?.({ results: found, missingVariants });
    results.push(...found);
    log(`  ${model.name}: ${found.map((f) => `${f.summary.low} (${f.summary.sellers} satıcı)`).join(", ") || "satıcı yok"}`);
  }
  return { results, missing, postponed };
}
