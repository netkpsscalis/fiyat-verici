"use client";

import { useState, useTransition } from "react";
import { recordSale } from "@/app/actions";
import { DeleteTransactionButton } from "@/components/DeleteTransactionButton";
import { formatTL, parsePrice, todayInTurkey } from "@/lib/format";

const inputClass = "h-11 w-full min-w-0 rounded-lg border border-line bg-ground px-3 text-base";

/** Stoktaki cihaz ve "Sattım" formu */
export function StockItem({ id, title, price, age }: { id: number; title: string; price: number; age: string }) {
  const [open, setOpen] = useState(false);
  const [sold, setSold] = useState("");
  const [cost, setCost] = useState("");
  const [day, setDay] = useState(todayInTurkey());
  const [repaired, setRepaired] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const soldPrice = parsePrice(sold);
  const costPrice = cost.trim() ? parsePrice(cost) : 0;

  function save() {
    if (!soldPrice) return setError("Sattığın fiyatı rakamla yaz. Örnek: 26.000");
    if (costPrice === null) return setError("Masrafı rakamla yaz ya da boş bırak.");
    setError(null);
    start(async () => {
      const res = await recordSale({ buyId: id, price: soldPrice, cost: costPrice, repaired, day });
      if (!res.ok) setError(res.error);
    });
  }

  return (
    <li className="px-3 py-2.5">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-medium">{title}</p>
          <p className="text-xs text-muted">
            <span className="num">{formatTL(price)}</span> alındı · {age}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-expanded={open}
            className="h-10 rounded-lg bg-ink px-4 text-sm font-semibold text-paper"
          >
            Sattım
          </button>
          <DeleteTransactionButton id={id} what="alış" />
        </div>
      </div>

      {open && (
        <div className="mt-3 space-y-3 pb-1">
          <div className="grid grid-cols-2 gap-2">
            <label className="text-sm">
              <span className="text-muted">Satış fiyatı</span>
              <input inputMode="numeric" value={sold} onChange={(e) => setSold(e.target.value)} placeholder="26.000" className={inputClass} />
            </label>
            <label className="text-sm">
              <span className="text-muted">Tamir, parça masrafı</span>
              <input inputMode="numeric" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="Yoksa boş" className={inputClass} />
            </label>
            <label className="text-sm">
              <span className="text-muted">Satış tarihi</span>
              <input type="date" value={day} max={todayInTurkey()} onChange={(e) => setDay(e.target.value)} className={inputClass} />
            </label>
            {soldPrice && costPrice !== null && (
              <p className="self-end pb-2.5 text-sm">
                Kârın <strong className="num">{formatTL(soldPrice - price - costPrice)}</strong>
              </p>
            )}
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={repaired} onChange={(e) => setRepaired(e.target.checked)} className="size-5" />
            Kusurlarını giderip sorunsuz sattım
          </label>
          <button
            type="button"
            onClick={save}
            disabled={pending}
            className="h-11 w-full rounded-lg border border-ink px-4 text-sm font-semibold disabled:opacity-60"
          >
            {pending ? "Kaydediliyor…" : "Satışı kaydet"}
          </button>
          {error && (
            <p role="alert" className="text-sm font-medium text-stop">
              {error}
            </p>
          )}
        </div>
      )}
    </li>
  );
}
