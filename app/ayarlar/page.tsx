import type { Metadata } from "next";
import Link from "next/link";
import { logout } from "@/app/actions";
import { SettingsForm } from "@/components/SettingsForm";
import { authEnabled } from "@/lib/auth";
import { getLearned, getOverrides, getSettings, getSourceHealth } from "@/lib/data";
import { formatAge } from "@/lib/format";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ayarlar" };

export default async function AyarlarPage() {
  const [settings, overrides, learned, health] = await Promise.all([getSettings(), getOverrides(), getLearned(), getSourceHealth()]);

  return (
    <div className="space-y-8">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-display text-3xl font-extrabold uppercase leading-none tracking-tight [font-stretch:118%]">
            Ayarlar
          </h1>
          <p className="mt-2 max-w-2xl text-muted">Kâr payların ve durum kesintilerin. Değişiklik bundan sonraki tekliflere uygulanır.</p>
        </div>
        <nav className="flex flex-wrap gap-2 text-sm font-semibold">
          <Link href="/gecmis" className="rounded-md border border-line bg-paper px-3 py-2 hover:border-muted">
            Stok ve satış
          </Link>
          {authEnabled() && (
            <form action={logout}>
              <button type="submit" className="rounded-md border border-line bg-paper px-3 py-2 hover:border-muted">
                Çıkış yap
              </button>
            </form>
          )}
        </nav>
      </header>
      <section
        className={
          health.ok ? "rounded-lg border border-line bg-paper px-4 py-3 text-sm" : "rounded-lg border border-stop/40 bg-stop/5 px-4 py-3 text-sm text-stop"
        }
      >
        <p className="font-semibold">
          {health.ok ? "Günlük fiyat güncellemesi çalışıyor" : "Günlük fiyat güncellemesi çalışmıyor"}
        </p>
        <p className="mt-0.5">
          Son başarılı güncelleme: {formatAge(health.ageDays)}
          {health.error && ` · Son hata: ${health.error}`}
          {!health.ok && ". Al ekranında seçtiğin cihazın fiyatı yine de kendiliğinden yenilenir."}
        </p>
      </section>
      <SettingsForm settings={settings} overrides={overrides} learned={learned} />
    </div>
  );
}
