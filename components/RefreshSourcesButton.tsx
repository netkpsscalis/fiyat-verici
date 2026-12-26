"use client";

import { RotateCcw } from "lucide-react";

/** Getmobil fiyatının güncellenme durumu ve elle yenileme */
export function RefreshSourcesButton({
  pending,
  message,
  onRefresh,
}: {
  pending: boolean;
  message: string | null;
  onRefresh: () => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={onRefresh}
        className="inline-flex h-9 items-center gap-1.5 rounded-md border border-line bg-paper px-3 text-sm font-medium hover:border-muted disabled:opacity-60"
      >
        <RotateCcw aria-hidden size={15} className={pending ? "animate-spin" : undefined} />
        {pending ? "Getmobil okunuyor…" : "Getmobil fiyatlarını yenile"}
      </button>
      {message && !pending && (
        <p role="status" className="text-xs text-muted">
          {message}
        </p>
      )}
    </div>
  );
}
