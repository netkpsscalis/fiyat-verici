import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import { runGetmobil } from "@/lib/sources/run";

/** Birkaç sayfa, aralarında bekleyerek okunur */
export const maxDuration = 60;

const input = z.object({ variantId: z.string().min(1).max(200) });

/**
 * Bakılan cihazın Getmobil fiyatlarını yeniler. Server action değil: action'lar sıraya girer, fiyat okunurken
 * başka cihaza geçmek ya da alışı kaydetmek beklemek zorunda kalırdı.
 */
export async function POST(req: Request) {
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, message: "Cihaz seçilmedi." }, { status: 400 });
  const [variant] = await db.select().from(schema.variants).where(eq(schema.variants.id, parsed.data.variantId));
  if (!variant) return NextResponse.json({ ok: false, message: "Cihaz bulunamadı." }, { status: 404 });
  const r = await runGetmobil({ modelIds: [variant.modelId], storageGb: variant.storageGb });
  return NextResponse.json({
    ok: r.ok,
    message: r.ok ? (r.count ? "Getmobil fiyatı güncel." : "Bu cihaz şu an Getmobil'de satılmıyor. İlan fiyatı yapıştır.") : r.message,
  });
}
