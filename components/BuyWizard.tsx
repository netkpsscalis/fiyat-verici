"use client";

import { RotateCcw } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { fetchMarket } from "@/app/actions";
import { BuyBreakdown } from "@/components/BuyBreakdown";
import { AddVariantChips } from "@/components/AddVariantChips";
import { Chip } from "@/components/Chip";
import { ListingPasteBox } from "@/components/ListingPasteBox";
import { ModelPicker, rememberModel } from "@/components/ModelPicker";
import { QuoteActions } from "@/components/QuoteActions";
import { BuyTag } from "@/components/BuyTag";
import { RefreshSourcesButton } from "@/components/RefreshSourcesButton";
import { adjustmentText, parsePrice, variantLabel } from "@/lib/format";
import {
  adjustmentFor,
  defaultSelection,
  factorLabel,
  factorsFor,
  GROUPS,
  type Overrides,
  type Selection,
} from "@/lib/pricing/conditions";
import { computeBuyQuote, offersFromResale } from "@/lib/pricing/engine";
import type { Learned } from "@/lib/pricing/learn";
import type { PricingSettings } from "@/lib/pricing/settings";
import type { CatalogBrand, CatalogModel, ObservationDTO } from "@/lib/types";

/** Getmobil fiyatı bundan eskiyse cihaz seçilince kendiliğinden yenilenir */
const AUTO_REFRESH_MS = 24 * 3_600_000;

export function BuyWizard({
  catalog,
  settings,
  overrides,
  learned,
}: {
  catalog: CatalogBrand[];
  settings: PricingSettings;
  overrides: Overrides;
  learned: Learned;
}) {
  const [model, setModel] = useState<CatalogModel | null>(null);
  const [variantId, setVariantId] = useState<string | null>(null);
  const [selection, setSelection] = useState<Selection>({});
  const [market, setMarket] = useState<{ variantId: string; rows: ObservationDTO[] } | null>(null);
  const [loading, startLoading] = useTransition();
  /** "Bu cihazı kaça satarım": kullanıcının kendi satış tahmini, hafıza değişince sıfırlanır */
  const [own, setOwn] = useState<{ variantId: string | null; text: string }>({ variantId: null, text: "" });
  const ownPriceText = own.variantId === variantId ? own.text : "";

  useEffect(() => {
    if (!variantId) return;
    let alive = true;
    startLoading(async () => {
      const rows = await fetchMarket(variantId);
      if (alive) setMarket({ variantId, rows });
    });
    return () => {
      alive = false;
    };
  }, [variantId]);

  function reloadMarket() {
    if (!variantId) return;
    const id = variantId;
    startLoading(async () => setMarket({ variantId: id, rows: await fetchMarket(id) }));
  }

  /** Getmobil okuması: cihaz başına durum, çünkü okunurken başka cihaza geçilebilir */
  const [refresh, setRefresh] = useState<Record<string, { pending: boolean; message: string | null }>>({});
  const tried = useRef(new Set<string>());
  const current = useRef<string | null>(null);
  useEffect(() => {
    current.current = variantId;
  }, [variantId]);

  const refreshPrices = useCallback(async (id: string) => {
    tried.current.add(id);
    setRefresh((r) => ({ ...r, [id]: { pending: true, message: null } }));
    let message = "Getmobil okunamadı. İnternetini kontrol edip yeniden dene.";
    try {
      const res = await fetch("/api/yenile", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ variantId: id }),
      });
      // Oturum bittiyse istek giriş sayfasına yönlenir
      if (res.redirected) message = "Oturumun kapanmış. Sayfayı yenileyip tekrar giriş yap.";
      else message = ((await res.json()) as { message: string }).message;
      const rows = await fetchMarket(id);
      if (current.current === id) setMarket({ variantId: id, rows });
    } catch {
      // mesaj yukarıda
    }
    setRefresh((r) => ({ ...r, [id]: { pending: false, message } }));
  }, []);

  // Eski fiyatla teklif verilmesin: Getmobil fiyatı bir günden eskiyse kendiliğinden yenilenir
  useEffect(() => {
    if (!market || market.variantId !== variantId || tried.current.has(market.variantId)) return;
    const newest = Math.max(0, ...market.rows.filter((o) => o.source === "getmobil").map((o) => o.observedAt));
    if (Date.now() - newest > AUTO_REFRESH_MS) void refreshPrices(market.variantId);
  }, [market, variantId, refreshPrices]);

  const rows = market?.variantId === variantId ? market.rows : null;
  const quote = useMemo(
    () =>
      model && rows
        ? computeBuyQuote({
            observations: rows,
            family: model.family,
            brandId: model.brandId,
            releaseYear: model.releaseYear,
            selection,
            settings,
            overrides,
            learned,
          })
        : null,
    [model, rows, selection, settings, overrides, learned],
  );

  function pickModel(m: CatalogModel) {
    rememberModel(m.id);
    setModel(m);
    setSelection(defaultSelection(m.family));
    setVariantId(m.variants.length === 1 ? m.variants[0].id : null);
  }

  function reset() {
    setModel(null);
    setVariantId(null);
    setSelection({});
  }

  function choose(factorId: string, optionId: string, multi?: boolean) {
    setSelection((prev) => {
      if (!multi) return { ...prev, [factorId]: optionId };
      const cur = Array.isArray(prev[factorId]) ? (prev[factorId] as string[]) : [];
      return { ...prev, [factorId]: cur.includes(optionId) ? cur.filter((x) => x !== optionId) : [...cur, optionId] };
    });
  }

  const ownResale = parsePrice(ownPriceText);
  const ownOffers = useMemo(
    () => (model && ownResale ? offersFromResale(ownResale, settings, model.brandId).offers : null),
    [model, ownResale, settings],
  );
  const refreshing = Boolean(variantId && refresh[variantId]?.pending);
  const tagProps = {
    quote,
    loading: loading || refreshing,
    refreshing,
    ownPriceText,
    onOwnPriceChange: (text: string) => setOwn({ variantId, text }),
    ownOffers,
    ownResale,
  };

  const variant = model?.variants.find((v) => v.id === variantId) ?? null;
  const allModels = useMemo(() => catalog.flatMap((b) => b.models), [catalog]);
  const tagTitle = model ? `${model.name}${variant ? ` · ${variantLabel(variant)}` : ""}` : "";

  return (
    <div className="lg:grid lg:grid-cols-[minmax(0,1fr)_400px] lg:items-start lg:gap-10">
      <div className="space-y-8">
        <header>
          <div className="flex items-end justify-between gap-3">
            <h1 className="font-display text-3xl font-extrabold uppercase leading-none tracking-tight [font-stretch:118%]">
              Cihaz al
            </h1>
            <Link href="/gecmis" className="shrink-0 rounded-md border border-line bg-paper px-3 py-2 text-sm font-semibold hover:border-muted">
              Stok ve satış
            </Link>
          </div>
          <p className="mt-2 text-muted">Cihazın durumunu işaretle, piyasaya göre ne teklif edeceğini gör.</p>
        </header>

        {!model ? (
          <ModelPicker catalog={catalog} onPick={pickModel} />
        ) : (
          <>
            <section className="flex items-center justify-between gap-3 rounded-lg border border-line bg-paper px-4 py-3">
              <div>
                <p className="eyebrow text-muted">
                  {model.brandName} · {model.releaseYear}
                </p>
                <p className="font-display text-xl font-bold [font-stretch:105%]">{model.name}</p>
              </div>
              <button
                type="button"
                onClick={reset}
                className="flex items-center gap-1.5 rounded-md px-3 py-2 text-sm font-medium text-muted hover:bg-ground hover:text-ink"
              >
                <RotateCcw aria-hidden size={16} /> Başka cihaz
              </button>
            </section>

            <FactorBlock label={model.family === "iphone" ? "Hafıza" : "RAM ve hafıza"}>
              {model.variants.length === 0 ? (
                <AddVariantChips modelId={model.id} family={model.family} onAdded={setVariantId} />
              ) : (
                <div className="flex flex-wrap gap-2">
                  {model.variants.map((v) => (
                    <Chip key={v.id} selected={v.id === variantId} onClick={() => setVariantId(v.id)}>
                      {variantLabel(v)}
                    </Chip>
                  ))}
                </div>
              )}
            </FactorBlock>

            {variantId && variant && (
              <section aria-labelledby="piyasa-baslik" className="space-y-3">
                <h2 id="piyasa-baslik" className="eyebrow border-b border-line pb-2 text-muted">
                  Piyasa fiyatları
                </h2>
                <RefreshSourcesButton
                  pending={refreshing}
                  message={refresh[variantId]?.message ?? null}
                  onRefresh={() => refreshPrices(variantId)}
                />
                <ListingPasteBox
                  key={variantId}
                  model={model}
                  storageGb={variant.storageGb}
                  variantId={variantId}
                  models={allModels}
                  onSaved={reloadMarket}
                />
              </section>
            )}

            {variantId &&
              GROUPS.map((g) => {
                const factors = factorsFor(model.family).filter((f) => f.group === g.id);
                if (factors.length === 0) return null;
                return (
                  <section key={g.id} aria-labelledby={`grup-${g.id}`} className="space-y-5">
                    <h2 id={`grup-${g.id}`} className="eyebrow border-b border-line pb-2 text-muted">
                      {g.label}
                    </h2>
                    {factors.map((f) => {
                      const cur = selection[f.id];
                      return (
                        <FactorBlock key={f.id} label={factorLabel(f, model.family)} help={f.help}>
                          <div className="flex flex-wrap gap-2">
                            {f.options.map((o) => {
                              const selected = f.multi
                                ? Array.isArray(cur) && cur.includes(o.id)
                                : cur === o.id;
                              return (
                                <Chip
                                  key={o.id}
                                  selected={selected}
                                  onClick={() => choose(f.id, o.id, f.multi)}
                                  sub={o.blocking ? undefined : adjustmentText(adjustmentFor(f.id, o, overrides))}
                                  tone={o.blocking ? "stop" : "ink"}
                                >
                                  {o.label}
                                </Chip>
                              );
                            })}
                          </div>
                        </FactorBlock>
                      );
                    })}
                  </section>
                );
              })}

            {quote && (
              <section id="dokum" aria-labelledby="dokum-baslik" className="scroll-mt-4 space-y-4">
                <h2 id="dokum-baslik" className="eyebrow border-b border-line pb-2 text-muted">
                  Bu fiyat nereden geldi?
                </h2>
                <BuyBreakdown
                  quote={quote}
                  settings={settings}
                  brandId={model.brandId}
                  own={ownResale && ownOffers ? { resale: ownResale, offers: ownOffers } : null}
                />
                {variantId && (
                  <QuoteActions
                    key={variantId}
                    quote={quote}
                    variantId={variantId}
                    selection={selection}
                    own={ownResale && ownOffers ? { resale: ownResale, offers: ownOffers } : null}
                    onSaleRecorded={reloadMarket}
                  />
                )}
              </section>
            )}

            {/* Telefonda altta sabit duran etiketin arkasında içerik kalmasın */}
            {variantId && <div aria-hidden className="h-60 lg:hidden" />}
          </>
        )}
      </div>

      {model && variantId && (
        <>
          <aside className="hidden lg:sticky lg:top-8 lg:block">
            <BuyTag {...tagProps} title={tagTitle} />
          </aside>
          <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-20 px-2 pb-2 lg:hidden">
            <BuyTag {...tagProps} title={tagTitle} compact />
          </div>
        </>
      )}
    </div>
  );
}

function FactorBlock({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="font-semibold">{label}</p>
      {help && <p className="mt-0.5 text-sm text-muted">{help}</p>}
      <div className="mt-2">{children}</div>
    </div>
  );
}
