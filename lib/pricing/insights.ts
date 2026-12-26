/** Dükkanın kendi kayıtlarından çıkan sonuçlar: ne kadar kâr, kaç günde satış, teklifler tutuyor mu */
import { BRAND_GROUPS, type BrandGroup } from "./settings";
import { DAY_MS, median } from "./stats";

export interface ClosedDeal {
  group: BrandGroup;
  bought: number;
  sold: number;
  cost: number;
  boughtAt: number;
  soldAt: number;
}

export interface OfferOutcome {
  group: BrandGroup;
  bought: boolean;
}

export interface GroupInsight {
  group: BrandGroup;
  deals: number;
  profitTotal: number;
  profitMedian: number | null;
  daysMedian: number | null;
  offers: number;
  accepted: number;
  tip: string | null;
}

/** Bundan az teklifle yorum yapılmaz */
export const MIN_OFFERS = 10;

function tipFor(offers: number, accepted: number): string | null {
  if (offers < MIN_OFFERS) return null;
  const rate = accepted / offers;
  if (rate >= 0.85) return "Neredeyse her teklifin kabul ediliyor: biraz daha düşük teklif verebilirsin.";
  if (rate <= 0.4) return "Müşterilerin çoğu vazgeçiyor: teklifin düşük kalıyor olabilir.";
  return "Teklif seviyen dengeli.";
}

export function groupInsights(deals: ClosedDeal[], outcomes: OfferOutcome[]): GroupInsight[] {
  return BRAND_GROUPS.flatMap((group) => {
    const d = deals.filter((x) => x.group === group);
    const o = outcomes.filter((x) => x.group === group);
    if (d.length === 0 && o.length === 0) return [];
    const profits = d.map((x) => x.sold - x.bought - x.cost);
    const accepted = o.filter((x) => x.bought).length;
    return [
      {
        group,
        deals: d.length,
        profitTotal: profits.reduce((a, b) => a + b, 0),
        profitMedian: median(profits),
        daysMedian: median(d.map((x) => Math.max(0, (x.soldAt - x.boughtAt) / DAY_MS))),
        offers: o.length,
        accepted,
        tip: tipFor(o.length, accepted),
      },
    ];
  });
}
