"use client";

import { Trash2 } from "lucide-react";
import { useTransition } from "react";
import { deleteTransaction } from "@/app/actions";

/** Yanlış girilen kaydı onay sorarak siler */
export function DeleteTransactionButton({ id, what }: { id: number; what: "alış" | "satış" }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      aria-label={`Bu ${what} kaydını sil`}
      onClick={() => {
        if (!window.confirm(`Bu ${what} kaydı silinsin mi? Geri alınamaz.`)) return;
        start(async () => {
          const res = await deleteTransaction(id);
          if (!res.ok) window.alert(res.error);
        });
      }}
      className="grid size-10 place-items-center rounded-md text-muted hover:text-stop disabled:opacity-50"
    >
      <Trash2 aria-hidden size={17} />
    </button>
  );
}
