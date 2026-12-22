# Deck Studio

ESP32-S3 tabanlı DIY Stream Deck cihazını bilgisayarından yapılandırmak için geliştirilmiş bir Electron masaüstü uygulaması. Tuşlarına kısayol, program, web sitesi veya makro ata; profilini USB üzerinden cihazına gönder.

## Özellikler

- 3×2 veya 3×3 tuş düzeniyle profiller oluşturma ve yönetme
- Tuşlara etiket, simge ve eylem atama
- Klavye kısayolu, program çalıştırma, web sitesi açma ve çok adımlı makro desteği
- Profilleri JSON olarak içe ve dışa aktarma
- USB seri bağlantı üzerinden profil senkronizasyonu ve parlaklık ayarı
- Uyumlu cihazlarda HID modu ve dokunmatik ekran kalibrasyonu
- Pencere kapatıldığında sistem tepsisinden çalışmaya devam etme

## Gereksinimler

- Node.js **22.12.0 veya üzeri** ve npm
- USB seri bağlantısını ve uygulamanın protokolünü destekleyen uyumlu bir ESP32-S3 cihazı
- Gerekiyorsa cihazın USB/seri port sürücüsü

> Bu depo masaüstü uygulamasının kaynak kodunu içerir; ESP32 firmware kaynakları burada yer almaz. Gerçek cihazla kullanım için uygulamanın seri protokolünü destekleyen firmware gerekir.

## Kurulum ve çalıştırma

```bash
git clone https://github.com/FrukanDemr/deck-studio.git
cd deck-studio
npm ci
npm start
```

Geliştirme modunda başlatmak için:

```bash
npm run dev
```

## Nasıl kullanılır?

1. Uygulamayı aç ve bir profil seç veya yeni bir profil oluştur.
2. Tuş düzenini seç; önizlemedeki bir tuşa tıklayarak adını, simgesini ve eylemini ayarla.
3. ESP32-S3 cihazını USB ile bağla, uygulamada seri portunu seç ve **Bağlan** düğmesine bas.
4. Bağlantı kurulunca profil senkronize edilir; değişiklikleri gerektiğinde **Cihaza Gönder** ile tekrar gönderebilirsin.
5. İstersen parlaklığı ayarla, uyumlu cihazda HID modunu aç veya dokunmatik ekran kalibrasyonunu başlat.

**PC modu:** Eylemler bilgisayarda çalışır. **HID modu:** Uyumlu cihazda basit kısayollar USB klavye olarak gönderilir; diğer eylemler bilgisayarda çalışır. HID ayarını değiştirdikten sonra profili cihaza tekrar gönder.

Pencereyi kapatmak uygulamayı sistem tepsisine alır. Tamamen kapatmak için tepsi simgesinin menüsünden **Çıkış** seçeneğini kullan.

## Bağlantı ve profiller

Uygulama cihazla varsayılan olarak **115200 baud** hızında, satır tabanlı JSON mesajlarıyla haberleşir. Bağlantı kurulamazsa USB kablosunu, seçili seri portu, sürücüyü ve firmware uyumluluğunu kontrol et.

Profiller bilgisayarındaki uygulama veri dizininde yerel JSON dosyaları olarak tutulur. Veri dizinini isteğe bağlı olarak `DECK_STUDIO_DATA_DIR` ortam değişkeniyle değiştirebilirsin. Dışa aktardığın profilleri paylaşmadan önce içindeki program yollarını ve diğer bilgileri kontrol et.

## Testler

```bash
npm test
```

Testler uygulama mantığını ve seri iletişimin simüle edilmiş davranışlarını kontrol eder; gerçek cihaz uyumluluğu ayrıca doğrulanmalıdır.

## Proje yapısı

- `main.js`, `preload.js` — Electron ana süreci ve arayüz köprüsü
- `renderer/` — kullanıcı arayüzü
- `src/` — eylemler, profiller, simgeler ve seri iletişim
- `profiles/` — örnek profil
- `assets/` — uygulama ve tuş görselleri
- `test/` — otomatik testler
## Ekran görüntüleri
### Ana ekran
![Deck Studio ana ekranı](docs/screenshots/ui-main.png)
### Makro düzenleyici
![Deck Studio makro düzenleyici](docs/screenshots/ui-macro.png)
