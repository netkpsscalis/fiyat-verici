import { desc, eq, isNotNull } from "drizzle-orm";
import type { Metadata } from "next";
import Link from "next/link";
import { DeleteTransactionButton } from "@/components/DeleteTransactionButton";
import { StockItem } from "@/components/StockItem";
import { db, schema } from "@/lib/db/client";
import { formatAge, formatTL, variantLabel } from "@/lib/format";
import { groupInsights, MIN_OFFERS } from "@/lib/pricing/insights";
import { BRAND_GROUP_LABELS, brandGroupOf } from "@/lib/pricing/settings";
import { DAY_MS } from "@/lib/pricing/stats";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Stok ve satış" };

async function load() {
  const [txs, offers] = await Promise.all([
    db
      .select({ t: schema.transactions, v: schema.variants, m: schema.models })
      .from(schema.transactions)
      .innerJoin(schema.variants, eq(schema.transactions.variantId, schema.variants.id))
      .innerJoin(schema.models, eq(schema.variants.modelId, schema.models.id))
      .orderBy(desc(schema.transactions.createdAt), desc(schema.transactions.id))
      .limit(2000),
    db
      .select({ q: schema.quotes, v: schema.variants, m: schema.models })
      .from(schema.quotes)
      .innerJoin(schema.variants, eq(schema.quotes.variantId, schema.variants.id))
      .innerJoin(schema.models, eq(schema.variants.modelId, schema.models.id))
      .where(isNotNull(schema.quotes.outcome))
      .orderBy(desc(schema.quotes.createdAt), desc(schema.quotes.id))
      .limit(500),
  ]);
  const soldBuys = new Set(txs.map(({ t }) => t.buyId));
  const buys = new Map(txs.filter(({ t }) => t.type === "buy").map((x) => [x.t.id, x.t]));
  const stock = txs.filter(({ t }) => t.type === "buy" && !soldBuys.has(t.id));
  const sales = txs.filter(({ t }) => t.type === "sell").map((x) => ({ ...x, buy: buys.get(x.t.buyId ?? -1) ?? null }));
  const insights = groupInsights(
    sales.flatMap(({ t, m, buy }) =>
      buy
        ? [
            {
              group: brandGroupOf(m.brandId),
              bought: buy.price,
              sold: t.price,
              cost: t.cost ?? 0,
              boughtAt: buy.createdAt.getTime(),
              soldAt: t.createdAt.getTime(),
            },
          ]
        : [],
    ),
    offers.map(({ q, m }) => ({ group: brandGroupOf(m.brandId), bought: q.outcome === "bought" })),
  );
  return { stock, sales: sales.slice(0, 100), lost: offers.filter(({ q }) => q.outcome === "lost").slice(0, 30), insights };
}

export default async function StokPage() {
  const { stock, sales, lost, insights } = await load();
  const now = Date.now();
  const age = (d: Date) => formatAge((now - d.getTime()) / DAY_MS);
  const tied = stock.reduce((n, { t }) => n + t.price, 0);

  return (
    <div className="space-y-8">
      <header>
        <Link href="/al" className="text-sm text-muted underline underline-offset-2">
          ← Cihaz al
        </Link>
        <h1 className="mt-2 font-display text-3xl font-extrabold uppercase leading-none tracking-tight [font-stretch:118%]">
          Stok ve satış
        </h1>
        <p className="mt-2 text-muted">Sattığın her cihazı buraya işle: teklifler senin gerçek satışlarına göre düzelir.</p>
      </header>

      <section className="space-y-3">
        <h2 className="eyebrow text-muted">
          Stoktaki cihazlar{stock.length > 0 && ` · ${stock.length} cihaz, ${formatTL(tied)}`}
        </h2>
        {stock.length === 0 ? (
          <Empty>Stok boş. Cihaz alınca teklif ekranındaki &ldquo;Aldım&rdquo; ile buraya düşer.</Empty>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {stock.map(({ t, v, m }) => (
              <StockItem key={t.id} id={t.id} title={`${m.name} · ${variantLabel(v)}`} price={t.price} age={age(t.createdAt)} />
            ))}
          </ul>
        )}
      </section>

      {insights.length > 0 && (
        <section className="space-y-3">
          <h2 className="eyebrow text-muted">Sonuçların</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {insights.map((i) => (
              <li key={i.group} className="space-y-1 px-3 py-3 text-sm">
                <p className="text-base font-semibold">{BRAND_GROUP_LABELS[i.group]}</p>
                {i.deals > 0 && (
                  <p>
                    {i.deals} satış · toplam kâr <strong className="num">{formatTL(i.profitTotal)}</strong> · cihaz başı{" "}
                    <strong className="num">{formatTL(i.profitMedian)}</strong> · ortalama{" "}
                    <strong>{Math.round(i.daysMedian ?? 0)} günde</strong> satılıyor
                  </p>
                )}
                {i.offers > 0 && (
                  <p>
                    {i.offers} tekliften {i.accepted} tanesi kabul edildi.{" "}
                    <span className="text-muted">
                      {i.tip ?? `Yorum için ${MIN_OFFERS - i.offers} teklif daha gerekiyor.`}
                    </span>
                  </p>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="space-y-3">
        <h2 className="eyebrow text-muted">Satışlar</h2>
        {sales.length === 0 ? (
          <Empty>Henüz satış yok.</Empty>
        ) : (
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {sales.map(({ t, v, m, buy }) => (
              <li key={t.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {m.name} · {variantLabel(v)}
                  </p>
                  <p className="text-xs text-muted">
                    {age(t.createdAt)}
                    {buy && (
                      <>
                        {" · "}alış {formatTL(buy.price)}
                        {t.cost ? ` · masraf ${formatTL(t.cost)}` : ""} ·{" "}
                        <strong className="text-ink">kâr {formatTL(t.price - buy.price - (t.cost ?? 0))}</strong>
                      </>
                    )}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <p className="num text-lg font-bold">{formatTL(t.price)}</p>
                  <DeleteTransactionButton id={t.id} what="satış" />
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {lost.length > 0 && (
        <section className="space-y-3">
          <h2 className="eyebrow text-muted">Müşterinin vermedikleri</h2>
          <ul className="divide-y divide-line rounded-lg border border-line bg-paper">
            {lost.map(({ q, v, m }) => (
              <li key={q.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                <div className="min-w-0">
                  <p className="truncate font-medium">
                    {m.name} · {variantLabel(v)}
                  </p>
                  <p className="text-xs text-muted">
                    {age(q.createdAt)}
                    {q.asked ? ` · müşteri ${formatTL(q.asked)} istedi` : ""}
                  </p>
                </div>
                <p className="num shrink-0 text-lg font-bold">{formatTL(q.offered)}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return <p className="rounded-lg border border-dashed border-line px-4 py-6 text-center text-muted">{children}</p>;
}
