"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db, schema } from "@/lib/db/client";
import type { ActionResult } from "@/lib/types";
import { variantId as buildVariantId } from "@/data/seed/devices";

const variantInput = z.object({
  modelId: z.string().min(1),
  ramGb: z.number().int().min(1).max(32).nullable(),
  storageGb: z.number().int().min(16).max(2048),
});

/** Katalogdaki bir modele hafıza seçeneği ekler. */
export async function addVariantToModel(input: z.input<typeof variantInput>): Promise<ActionResult<{ variantId: string }>> {
  const parsed = variantInput.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Hafıza bilgisi geçersiz." };
  const d = parsed.data;
  const [model] = await db.select().from(schema.models).where(eq(schema.models.id, d.modelId));
  if (!model) return { ok: false, error: "Model bulunamadı." };
  const variant = { ramGb: d.ramGb, storageGb: d.storageGb };
  const variantId = buildVariantId(d.modelId, variant);
  await db.insert(schema.variants).values({ id: variantId, modelId: d.modelId, ...variant }).onConflictDoNothing();
  revalidatePath("/", "layout");
  return { ok: true, data: { variantId } };
}
