import type { Metadata } from "next";
import { BuyWizard } from "@/components/BuyWizard";
import { getCatalog, getLearned, getOverrides, getSettings } from "@/lib/data";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Cihaz al" };

export default async function AlPage() {
  const [catalog, settings, overrides, learned] = await Promise.all([getCatalog(), getSettings(), getOverrides(), getLearned()]);
  return <BuyWizard catalog={catalog} settings={settings} overrides={overrides} learned={learned} />;
}
