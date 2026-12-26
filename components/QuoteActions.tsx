"use client";

import { useEffect, useState, useTransition } from "react";
import { recordOutcome, recordSale } from "@/app/actions";
import { formatTL, parsePrice, todayInTurkey } from "@/lib/format";
import type { Selection } from "@/lib/pricing/conditions";
import type { BuyQuote, PriceTriple } from "@/lib/pricing/engine";

const inputClass = "h-11 w-full min-w-0 rounded-lg border border-line bg-ground px-3 text-base";

/** Teklifin sonucu ve geçmiş satış girişi: uygulama buradan öğrenir */
export function QuoteActions({
  quote,
  variantId,
  selection,
  own,
  onSaleRecorded,
}: {
  quote: BuyQuote;
  variantId: string;
  selection: Selection;
  own: { resale: number; offers: PriceTriple } | null;
  onSaleRecorded: () => void;
}) {
  const [offered, setOffered] = useState("");
  const [asked, setAsked] = useState("");
  const [soldPrice, setSoldPrice] = useState("");
  const [soldDay, setSoldDay] = useState(todayInTurkey());
  const [done, setDone] = useState(false);
  const [message, setMessage] = useState<{ tone: "ok" | "stop"; text: string } | null>(null);
  const [pending, start] = useTransition();

  // Durum değişince önceki kaydın mesajı anlamını yitirir
  useEffect(() => {
    setDone(false);
    setMessage(null);
  }, [selection]);

  // Kendi yazdığın satış fiyatı varsa teklif ona göre verilmiştir
  const offers = own?.offers ?? quote.offers;
  const fail = (text: string) => setMessage({ tone: "stop", text });

  function save(outcome: "bought" | "lost") {
    const price = parsePrice(offered || String(offers?.mid ?? ""));
    if (!price) return fail("Müşteriye söylediğin fiyatı rakamla yaz. Örnek: 32.500");
    const askedPrice = asked.trim() ? parsePrice(asked) : null;
    if (asked.trim() && !askedPrice) return fail("Müşterinin istediği fiyatı rakamla yaz.");
    start(async () => {
      const res = await recordOutcome({
        variantId,
        outcome,
        offered: price,
        asked: askedPrice,
        selection,
        result: {
          offers: quote.offers,
          resale: quote.resale,
          reference: quote.reference.value,
          confidence: quote.reference.confidence,
          own,
        },
      });
      if (!res.ok) return fail(res.error);
      setDone(true);
      setMessage({
        tone: "ok",
        text: outcome === "bought" ? `${formatTL(price)} alış kaydedildi, cihaz stokta.` : "Kaydedildi: müşteri vermedi.",
      });
      setOffered("");
      setAsked("");
    });
  }

  function saveSale() {
    const price = parsePrice(soldPrice);
    if (!price) return fail("Sattığın fiyatı rakamla yaz. Örnek: 26.000");
    start(async () => {
      const res = await recordSale({ variantId, price, selection, day: soldDay });
      if (!res.ok) return fail(res.error);
      setMessage({ tone: "ok", text: `${formatTL(price)} satış kaydedildi, teklif buna göre güncellendi.` });
      setSoldPrice("");
      onSaleRecorded();
    });
  }

  return (
    <div className="space-y-4 rounded-lg border border-line bg-paper p-4">
      {offers && (
        <div className="space-y-3">
          <p className="font-semibold">Teklifin sonucu</p>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm">
              <span className="text-muted">Senin söylediğin</span>
              <input
                inputMode="numeric"
                value={offered}
                onChange={(e) => setOffered(e.target.value)}
                placeholder={formatTL(offers.mid)}
                className={inputClass}
              />
            </label>
            <label className="text-sm">
              <span className="text-muted">Müşterinin istediği</span>
              <input
                inputMode="numeric"
                value={asked}
                onChange={(e) => setAsked(e.target.value)}
                placeholder="Bilmiyorsan boş bırak"
                className={inputClass}
              />
            </label>
          </div>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => save("bought")}
              disabled={pending || done}
              className="h-11 rounded-lg bg-ink px-4 text-sm font-semibold text-paper disabled:opacity-60"
            >
              Aldım
            </button>
            <button
              type="button"
              onClick={() => save("lost")}
              disabled={pending || done}
              className="h-11 rounded-lg border border-ink px-4 text-sm font-semibold disabled:opacity-60"
            >
              Müşteri vermedi
            </button>
          </div>
        </div>
      )}

      <details>
        <summary className="cursor-pointer text-sm font-semibold">Bu cihazdan daha önce sattın mı? Fiyatını gir</summary>
        <p className="mt-1 text-sm text-muted">
          Yukarıda işaretli durumdaki bir cihazı kaça sattığını yaz. Gerçek satışın, bütün kaynaklardan daha güçlü sayılır.
        </p>
        <div className="mt-2 grid grid-cols-2 gap-2">
          <input
            inputMode="numeric"
            value={soldPrice}
            onChange={(e) => setSoldPrice(e.target.value)}
            placeholder="Satış ₺"
            aria-label="Sattığın fiyat"
            className={inputClass}
          />
          <input
            type="date"
            value={soldDay}
            max={todayInTurkey()}
            onChange={(e) => setSoldDay(e.target.value)}
            aria-label="Satış tarihi"
            className={inputClass}
          />
        </div>
        <button
          type="button"
          onClick={saveSale}
          disabled={pending || !soldPrice.trim()}
          className="mt-2 h-11 w-full rounded-lg border border-ink px-4 text-sm font-semibold disabled:opacity-60"
        >
          Satışı kaydet
        </button>
      </details>

      {message && (
        <p role="status" className={message.tone === "ok" ? "text-sm font-medium text-ok" : "text-sm font-medium text-stop"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
