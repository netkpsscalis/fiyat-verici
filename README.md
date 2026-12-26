# Fiyat Verici

Telefoncu için **ikinci el alış fiyatı** uygulaması. Müşterinin getirdiği cihazın durumunu birkaç dokunuşla girersin,
uygulama piyasa verisine göre **En az / Ortalama / En çok** alış teklifini, her teklifte bırakacağın kârı ve fiyatın hangi
kaynaklardan geldiğini gösterir.

Telefona uygulama gibi kurulur (PWA).

## Bölümler

| Sekme | Ne işe yarar |
|---|---|
| **Al** | Marka, model, hafıza ve cihazın durumunu seç; alış teklifini gör. Getmobil fiyatı bir günden eskiyse kendiliğinden yenilenir. İlan fiyatlarını yapıştır, sonucu "Aldım" ya da "Müşteri vermedi" ile işle. |
| **Stok ve satış** | Al ekranının üstündeki düğmeyle açılır. Aldığın cihazlar burada bekler; satınca "Sattım" ile fiyatı gir. Kâr, satış süresi ve tekliflerin kabul oranı görünür. |
| **Ayarlar** | Kâr payları, en az kâr, kaynak oranları, durum kesintileri, uygulamanın öğrendikleri ve günlük güncellemenin durumu. |

## Fiyat nasıl hesaplanır?

1. **Satış değeri:** Kendi satışların ve Sahibinden/Dolap/Letgo ilanları, tazeliğe göre ağırlıklandırılıp ortancası alınır.
   Yeterli taze ilan ya da satış yoksa Getmobil de hesaba girer: aynı cihazı satan dükkanların **ucuz çeyreği × %82**
   (pahalı ilanlar satılmadan beklediği için orta fiyat yanıltır). Aynı kaynağın yeni fiyatı eskisinin yerine geçer.
2. **Durum kesintileri:** Cihazın durumuna göre yüzde ya da TL kesintiler uygulanır (Ayarlar'dan değiştirilebilir).
3. **Teklifler:** Satış değerinden marka grubunun kâr payı düşülür. Android cihazlar ikinci elde daha hızlı değer kaybettiği
   ve ilan fiyatından pazarlıkla satıldığı için ilan fiyatına ayrıca "satış oranı" uygulanır:

   | Grup | Kâr payı (en çok / ortalama / en az) | Satış oranı | 26.000 TL'lik ilana teklif |
   |---|---|---|---|
   | Apple | %10 / %13 / %17 | %100 | 21.500 / 22.500 / 23.250 |
   | Samsung | %13 / %17 / %22 | %94 | 19.000 / 20.250 / 21.250 |
   | Xiaomi / Redmi / POCO | %16 / %21 / %26 | %90 | 17.300 / 18.400 / 19.600 |
   | Diğer Android | %18 / %23 / %30 | %88 | |

   Hepsi Ayarlar'dan değiştirilir. Kendi satış kayıtlarına satış oranı uygulanmaz.
4. **Senin fiyatın:** Sarı etikette "Senin fiyatın" kutusuna cihazı kaça satacağını yazarsan, ikinci satırda o fiyattan
   hesaplanan teklifler çıkar. Bu fiyat cihazın bu haliyle satış fiyatı sayılır: sadece marka grubunun kâr payları ve en az
   kâr uygulanır, durum kesintisi ve satış oranı uygulanmaz. Piyasa (Getmobil/ilan) satırı ayrı hesaplanır. Rakip alış teklifi varsa ortalama teklif onunla harmanlanır. Her cihazda en az kâr
   tutarı korunur.
5. **Güven:** Veri azsa ya da eskiyse uygulama uyarır.
6. **Öğrenme:** Her satışta (satıldığı durumun kesintileri geri eklenerek) ve her ilan yapıştırmada, kaynakların tahmini
   gerçekle karşılaştırılır. Düzeltme marka grubuna ve kaynağa göre ayrı tutulur; 3 örnekte yarısı uygulanır, örnek arttıkça
   tamamına yaklaşır. Alış fiyatların kullanılmaz: ucuza almak piyasanın düştüğünü göstermez.
7. **Fiyat eğilimi:** Getmobil fiyatlarının en az 14 günlük değişiminden aylık yön bulunur, eski fiyatlar bugüne taşınır.

## Kaynaklar

| Kaynak | Durum |
|---|---|
| Getmobil (yenilenmiş 2. el fiyatlar) | Otomatik, her sabah 07:00. Al ekranında cihaz seçilince fiyat eskiyse kendiliğinden, düğmeyle de anında yenilenir. Getmobil'de görülen yeni modeller kataloğa kendiliğinden eklenir. |
| Sahibinden, Dolap, Letgo, Facebook (2. el ilan) | Bot korumalı, otomatik okunamaz. Al ekranındaki "İlan fiyatlarını yapıştır" kutusuna arama sonucunu yapıştır; hasarlı, kilitli, başka model ve başka hafızalı ilanlar ile uç fiyatlar atlanır. |

Kaynaklar **robots.txt kurallarına uyarak** ve kendini açıkça tanıtarak okunur; bot doğrulaması isteyen siteler atlatılmaya
çalışılmaz.

## Bilgisayarda çalıştırma

Gerekenler: Node.js 24.

```bash
npm install
cp .env.example .env.local
npm run db:setup
npm run dev
```

Tarayıcıda http://localhost:3000 adresini aç. Aynı Wi-Fi'daki telefondan bilgisayarın yerel IP adresiyle de açılır
(ör. http://192.168.1.21:3000).

Getmobil fiyatlarını elle güncellemek için:

```bash
npm run sources
```

Testler:

```bash
npm test
```

## Yayına alma (her yerden erişim, telefona kurulum)

Üç ücretsiz hesap gerekir: **GitHub**, **Turso** (veritabanı) ve **Vercel** (uygulama).

1. **Kodu GitHub'a yükle.** Yeni bir özel (private) depo aç ve bu klasörü oraya gönder.
2. **Turso veritabanı oluştur.** turso.tech'te bir veritabanı aç. Veritabanı adresini (`libsql://...turso.io`) ve bir
   erişim anahtarını (token) al. Bilgisayarda `.env.local` dosyasında `DATABASE_URL` ve `DATABASE_AUTH_TOKEN` alanlarını
   bunlarla doldurup tabloları ve kataloğu oluştur:
   ```bash
   npm run db:setup
   ```
3. **Vercel'e bağla.** vercel.com'da GitHub deposunu içe aktar. Ortam değişkenleri (Environment Variables):
   - `DATABASE_URL`, `DATABASE_AUTH_TOKEN`: Turso'dan aldıkların
   - `APP_PASSWORD`: uygulamaya giriş şifren
   - `AUTH_SECRET`: uzun, rastgele bir metin (en az 32 karakter)
4. **Günlük güncellemeyi aç.** GitHub deposunda Settings › Secrets and variables › Actions bölümüne `DATABASE_URL` ve
   `DATABASE_AUTH_TOKEN` ekle. `.github/workflows/sources.yml` her sabah 07:00'de çalışır; Actions sekmesinden elle de
   başlatılabilir.
5. **Telefona kur.** Vercel'in verdiği adresi telefonda aç, şifreyle gir.
   - iPhone (Safari): Paylaş › Ana Ekrana Ekle
   - Android (Chrome): menü › Uygulamayı yükle
