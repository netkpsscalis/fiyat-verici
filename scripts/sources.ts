/**
 * Günlük fiyat güncelleme. Örnekler:
 *   npm run sources
 *   npm run sources -- --source=getmobil --model=apple-iphone-15-pro
 *   npm run sources -- --source=getmobil
 */
import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");

const { runAll, SOURCES } = await import("../lib/sources/run");

const arg = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];
const only = arg("source") as (typeof SOURCES)[number] | undefined;
if (only && !SOURCES.includes(only)) {
  console.error(`Bilinmeyen kaynak: ${only}. Seçenekler: ${SOURCES.join(", ")}`);
  process.exit(1);
}
const model = arg("model");
const minutes = Number(arg("minutes")) || undefined;

// GitHub'da secrets eksikse boş bir dosya veritabanına bağlanıp anlaşılmaz bir hata vermesin
if (process.env.CI && !process.env.DATABASE_URL) {
  console.error(
    "::error::DATABASE_URL tanımlı değil. GitHub › Settings › Secrets and variables › Actions altına DATABASE_URL ve DATABASE_AUTH_TOKEN ekle.",
  );
  process.exit(1);
}
// Panelde gizlenmiş hali ("••••") kopyalanırsa anahtar sessizce geçersiz olur
if (/[^\x21-\x7e]/.test(process.env.DATABASE_AUTH_TOKEN ?? "")) {
  console.error("::error::DATABASE_AUTH_TOKEN geçersiz karakter içeriyor. Gizlenmiş hali (••••) değil, anahtarın kendisi yapıştırılmalı.");
  process.exit(1);
}

const started = Date.now();
const results = await runAll({ only, maxMinutes: minutes, modelIds: model ? model.split(",") : undefined, log: (m) => console.log(m) });
for (const r of results) console.log(`${r.ok ? "✓" : "✗"} ${r.source}: ${r.message}`);

// Kendi satışların, yapıştırılan ilanlar ve fiyat eğilimi her gün yeniden değerlendirilir
if (!model) {
  const { relearn } = await import("../lib/learning");
  const { groups } = await relearn();
  for (const [g, l] of Object.entries(groups)) {
    console.log(
      `· ${g}: Getmobil ×${l.refurb_retail.factor} (${l.refurb_retail.samples}), ilan ×${l.used_listing.factor} (${l.used_listing.samples}), eğilim %${l.trend.monthlyPct}/ay (${l.trend.samples})`,
    );
  }
}
console.log(`Bitti (${Math.round((Date.now() - started) / 1000)} sn).`);
process.exit(results.some((r) => !r.ok) ? 1 : 0);
