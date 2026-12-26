import { describe, expect, it } from "vitest";
import { comparableOffers, groupSitemap, modelNameFromSlug, storageFromUrl, summarizePrices, withSeriesPrefix } from "./getmobil";
import { extractOffers } from "./jsonld";

const name = (folder: string, slug: string) => withSeriesPrefix(folder, modelNameFromSlug(slug, "xiaomi"));

describe("withSeriesPrefix", () => {
  it("Getmobil'in öneksiz Xiaomi adlarını katalogdaki ada çevirir", () => {
    expect(name("xiaomi", "14t-pro")).toBe("Xiaomi 14T Pro");
    expect(name("poco", "x7-pro")).toBe("POCO X7 Pro");
    expect(name("xiaomi", "c40")).toBe("POCO C40");
    expect(name("xiaomi", "mi-11-t-pro")).toBe("Mi 11T Pro");
    expect(name("redmi", "note-13")).toBe("Redmi Note 13");
    expect(name("xiaomi", "redmi-note-13")).toBe("Redmi Note 13");
  });
});

describe("yeni sayfa yapısı", () => {
  const base = "https://getmobil.com/satin-al/cep-telefonu";
  it("işletim sistemi klasörü olmayan iPhone adreslerini de gruplar", () => {
    const g = groupSitemap(
      [`${base}/apple/iphone-13/apple-iphone-13-128-gb-mavi-813/`, `${base}/android-telefonlar/samsung/galaxy-s24/samsung-galaxy-s24-256-gb-siyah-1/`]
        .map((u) => `<loc>${u}</loc>`)
        .join(""),
    );
    expect([...g.keys()]).toEqual(["apple/iphone-13", "samsung/galaxy-s24"]);
  });

  it("aynı modelin farklı yazılışlarını tek klasörde toplar", () => {
    const u = (folder: string) => `<loc>${base}/android-telefonlar/samsung/${folder}/samsung-galaxy-a53-128-gb-siyah-1/</loc>`;
    expect([...groupSitemap(u("a53") + u("samsung-galaxy-a53") + u("galaxy-a53")).entries()].map(([k, v]) => [k, v.length])).toEqual([
      ["samsung/galaxy-a53", 3],
    ]);
  });

  it("adresteki hafızayı okur, model numarasıyla karıştırmaz", () => {
    expect(storageFromUrl(`${base}/x/galaxy-a55/samsung-galaxy-a55-128-gb-siyah-16809/`)).toBe(128);
    expect(storageFromUrl(`${base}/x/iphone-15-pro/apple-iphone-15-pro-1-tb-naturel-17537/`)).toBe(1024);
    expect(storageFromUrl(`${base}/x/iphone-15-pro/apple-iphone-15-pro-naturel-17537/`)).toBeNull();
  });

  it("satıcı başına en ucuzu alır, düşük kozmetik dereceyi almaz", () => {
    const page = (grade: string, offers: [string, number][]) =>
      `<script type="application/ld+json">${JSON.stringify({
        "@type": "ProductGroup",
        hasVariant: [
          {
            name: "iPhone 13 128 GB",
            size: "128 GB",
            additionalProperty: [{ name: "Kozmetik Durumu", value: grade }],
            offers: offers.map(([name, price]) => ({ price, priceCurrency: "TRY", availability: "InStock", seller: { name } })),
          },
          { url: `${base}/baska-renk/` },
        ],
      })}</script>`;
    const all = [
      ...extractOffers(page("Mükemmel", [["A", 30_000], ["B", 34_000]])),
      ...extractOffers(page("Premium+", [["A", 29_000], ["C", 31_000]])),
      ...extractOffers(page("İyi", [["D", 20_000]])),
    ];
    expect(comparableOffers(all).map((o) => [o.seller, o.price])).toEqual([["A", 29_000], ["B", 34_000], ["C", 31_000]]);
  });

  it("ucuz çeyreği bulur: pahalı satıcılar fiyatı yukarı çekmez", () => {
    // Getmobil'de gerçek iPhone 13 128 GB satıcı fiyatları (27 Aralık 2026)
    const p = [30299, 27499, 30999, 30999, 34500, 36000, 37000, 36000, 35550, 34999, 35999, 36999, 39000, 37500, 37999, 38000, 38999];
    expect(summarizePrices(p)).toEqual({ low: 34_500, median: 36_000, min: 27_499, max: 39_000, sellers: 17 });
    expect(summarizePrices([])).toBeNull();
  });
});
