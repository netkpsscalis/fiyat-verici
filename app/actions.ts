"use server";

import { and, eq, gte } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { after } from "next/server";
import { z } from "zod";
import { authEnabled, createSessionToken, safeEqual, SESSION_COOKIE, SESSION_DAYS } from "@/lib/auth";
import { getObservations } from "@/lib/data";
import { db, schema } from "@/lib/db/client";
import { defaultSelection } from "@/lib/pricing/conditions";
import type { ActionResult, ObservationDTO } from "@/lib/types";

export async function fetchMarket(variantId: string): Promise<ObservationDTO[]> {
  return getObservations(z.string().min(1).parse(variantId));
}

/** Öğrenme, kullanıcı beklemeden arkada yapılır; hata verirse kayıt yine de geçerlidir */
function relearnLater() {
  after(async () => {
    try {
      const { relearn } = await import("@/lib/learning");
      await relearn();
    } catch (e) {
      console.error("Öğrenme yenilenemedi:", e);
    }
  });
}

const price = z.number().positive("Fiyat sıfırdan büyük olmalı.").max(2_000_000, "Fiyat çok yüksek, kontrol et.");
const selectionInput = z.record(z.string(), z.union([z.string(), z.array(z.string())]).optional());

const outcomeInput = z.object({
  variantId: z.string().min(1),
  outcome: z.enum(["bought", "lost"]),
  offered: price,
  asked: price.nullable(),
  selection: selectionInput,
  /** O anda ekranda görünen teklif, sonradan incelemek için */
  result: z.record(z.string(), z.unknown()),
});

/** Verilen teklifin sonucu. Alındıysa cihaz stoğa da girer. */
export async function recordOutcome(input: z.input<typeof outcomeInput>): Promise<ActionResult> {
  const parsed = outcomeInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Bilgiler eksik." };
  const d = parsed.data;
  await db.transaction(async (tx) => {
    const [quote] = await tx
      .insert(schema.quotes)
      .values({
        mode: "buy",
        variantId: d.variantId,
        input: { selection: d.selection },
        result: d.result,
        outcome: d.outcome,
        offered: d.offered,
        asked: d.asked,
      })
      .returning({ id: schema.quotes.id });
    if (d.outcome === "bought") {
      await tx
        .insert(schema.transactions)
        .values({ type: "buy", variantId: d.variantId, price: d.offered, conditions: d.selection, quoteId: quote.id });
    }
  });
  revalidatePath("/gecmis");
  return { ok: true, data: undefined };
}

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Tarih geçersiz.");
const saleInput = z.union([
  // Stoktaki cihaz
  z.object({ buyId: z.number().int(), price, cost: z.number().min(0).max(500_000), repaired: z.boolean(), day }),
  // Stokta kaydı olmayan, dükkanda daha önce satılmış cihaz
  z.object({ variantId: z.string().min(1), price, selection: selectionInput, day }),
]);

/** Satışı kaydeder. Satış fiyatı, aynı cihazın sonraki tekliflerinde en güçlü kanıt olur. */
export async function recordSale(input: z.input<typeof saleInput>): Promise<ActionResult> {
  const parsed = saleInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Bilgiler eksik." };
  const d = parsed.data;
  const now = Date.now();
  // Gün seçilir; öğlen saati, saat dilimi farkında başka güne kaymasın diye
  const soldAt = new Date(Math.min(now, new Date(`${d.day}T12:00:00+03:00`).getTime()));
  if (Number.isNaN(soldAt.getTime()) || now - soldAt.getTime() > 365 * 86_400_000) return { ok: false, error: "Tarih geçersiz." };

  if ("buyId" in d) {
    const [row] = await db
      .select({ t: schema.transactions, m: schema.models })
      .from(schema.transactions)
      .innerJoin(schema.variants, eq(schema.transactions.variantId, schema.variants.id))
      .innerJoin(schema.models, eq(schema.variants.modelId, schema.models.id))
      .where(and(eq(schema.transactions.id, d.buyId), eq(schema.transactions.type, "buy")));
    if (!row) return { ok: false, error: "Alış kaydı bulunamadı." };
    const [already] = await db.select().from(schema.transactions).where(eq(schema.transactions.buyId, d.buyId));
    if (already) return { ok: false, error: "Bu cihaz zaten satılmış." };
    await db.insert(schema.transactions).values({
      type: "sell",
      variantId: row.t.variantId,
      price: d.price,
      cost: d.cost,
      buyId: d.buyId,
      conditions: d.repaired ? defaultSelection(row.m.family) : row.t.conditions,
      // Alışla aynı gün satılan cihaz, alıştan önce satılmış görünmesin
      createdAt: new Date(Math.max(soldAt.getTime(), row.t.createdAt.getTime())),
    });
  } else {
    await db
      .insert(schema.transactions)
      .values({ type: "sell", variantId: d.variantId, price: d.price, conditions: d.selection, createdAt: soldAt });
  }
  relearnLater();
  revalidatePath("/gecmis");
  return { ok: true, data: undefined };
}

/** Yanlış girilen alış ya da satışı siler; hesap bir sonraki teklifte kendiliğinden düzelir. */
export async function deleteTransaction(id: number): Promise<ActionResult> {
  const txId = z.number().int().parse(id);
  const [sold] = await db.select().from(schema.transactions).where(eq(schema.transactions.buyId, txId));
  if (sold) return { ok: false, error: "Önce bu cihazın satış kaydını sil." };
  const [gone] = await db.delete(schema.transactions).where(eq(schema.transactions.id, txId)).returning();
  // Yanlış alışın teklif sonucu da silinir, yoksa "kabul edilen teklif" sayılmaya devam eder
  if (gone?.quoteId) await db.delete(schema.quotes).where(eq(schema.quotes.id, gone.quoteId));
  relearnLater();
  revalidatePath("/gecmis");
  return { ok: true, data: undefined };
}

export async function login(_prev: { error?: string } | undefined, formData: FormData): Promise<{ error?: string }> {
  if (!authEnabled()) redirect("/al");
  const password = String(formData.get("sifre") ?? "");
  if (!safeEqual(password, process.env.APP_PASSWORD!)) return { error: "Şifre yanlış." };
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_DAYS * 86_400,
    path: "/",
  });
  redirect("/al");
}

export async function logout() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/giris");
}

const listingInput = z.object({
  variantId: z.string().min(1, "Önce model ve hafıza seç."),
  platform: z.enum(["sahibinden", "dolap", "letgo", "getmobil", "facebook", "diger"]),
  prices: z.array(z.number().positive().max(2_000_000)).min(1, "Kaydedilecek ilan yok.").max(200),
});

/**
 * Sahibinden/Dolap/Letgo aramasından yapıştırılan ilan fiyatları.
 * Her platform için günde tek kayıt: ilanların ortancası, ilan sayısı kadar ağırlıkla.
 */
export async function addListingPrices(
  input: z.input<typeof listingInput>,
): Promise<ActionResult<{ count: number; median: number }>> {
  const parsed = listingInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Bilgiler eksik." };
  const d = parsed.data;
  const sorted = [...d.prices].sort((a, b) => a - b);
  const mid = sorted.length / 2;
  const median = Math.round(sorted.length % 2 ? sorted[Math.floor(mid)] : (sorted[mid - 1] + sorted[mid]) / 2);
  const observedAt = new Date();
  const startOfDay = new Date(observedAt);
  startOfDay.setHours(0, 0, 0, 0);

  await db
    .delete(schema.priceObservations)
    .where(
      and(
        eq(schema.priceObservations.variantId, d.variantId),
        eq(schema.priceObservations.source, d.platform),
        eq(schema.priceObservations.kind, "used_listing"),
        gte(schema.priceObservations.observedAt, startOfDay),
      ),
    );
  await db.insert(schema.priceObservations).values({
    variantId: d.variantId,
    kind: "used_listing",
    source: d.platform,
    price: median,
    sampleSize: sorted.length,
    note: `${sorted.length} ilan · ${sorted[0]}–${sorted[sorted.length - 1]} TL`,
    observedAt,
  });
  relearnLater();

  return { ok: true, data: { count: sorted.length, median } };
}
