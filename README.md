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
## ESP32-S3 pin bağlantıları
Aşağıdaki tablo, önceki Deck Studio firmware yapılandırmasının varsayılan bağlantılarıdır (ILI9341 SPI TFT ve XPT2046 dokunmatik). Bu depo yalnızca masaüstü uygulamasını içerir; firmware ve pin ayarları kullanılan cihazda ayrıca bulunmalıdır. Farklı firmware veya ekran kullanıyorsan kendi yapılandırmanı kontrol et.
| İşlev | ESP32-S3 | Ekran / dokunmatik modülü pini |
|---|---|---|
| TFT MOSI (SPI veri) | GPIO 11 | SDI / MOSI |
| TFT SCLK (SPI saat) | GPIO 12 | SCK / CLK |
| TFT MISO (SPI okuma) | GPIO 13 | SDO / MISO |
| TFT CS | GPIO 10 | CS / TFT_CS |
| TFT DC | GPIO 9 | DC / RS |
| TFT RST | GPIO 8 | RESET / RST |
| TFT arka ışık (PWM) | GPIO 7 | LED / BL |
| Dokunmatik CS | GPIO 4 | T_CS / Touch_CS |
| Dokunmatik CLK | GPIO 12 (ortak) | T_CLK / T_SCK |
| Dokunmatik MOSI | GPIO 11 (ortak) | T_DIN / T_MOSI |
| Dokunmatik MISO | GPIO 13 (ortak) | T_DO / T_MISO |
| Dokunmatik IRQ | Bağlanmaz | T_IRQ |
| Besleme | 3.3 V | VCC / 3V3 |
| Toprak | GND | GND |

TFT ve dokunmatik SPI veri ve saat hatlarını paylaşır; CS pinleri ayrıdır. XPT2046 3.3 V mantıkla çalışır; 5 V mantık uygulama. Modülün besleme ve arka ışık gereksinimlerini kendi veri sayfasından kontrol et; arka ışık akımı GPIO kapasitesini aşıyorsa uygun sürücü kullan. GPIO 19/20 yerel USB için ayrılmıştır.

## Gerekli donanım

- **Kart:** Yerel USB OTG destekli ESP32-S3 geliştirme kartı (ör. ESP32-S3 DevKitC-1; N8R8 veya N16R8). PSRAM zorunlu değildir. Kart üzerinde listelenen GPIO pinlerinin erişilebilir olduğundan emin ol.
- **Ekran:** XPT2046 dokunmatik denetleyicili 2,4 inç, 240 × 320 SPI TFT ekran; varsayılan sürücü ILI9341. Önceki firmware ST7789 / ST7789_2 ve 240 × 240 GC9A01 sürücülerini de destekler; farklı ekranlarda sürücü seçimi ve uyumlu dokunmatik gerekir.
- **Diğerleri:** USB veri kablosu, bağlantı kabloları ve gerekirse breadboard. Arka ışığın akım gereksinimine göre uygun sürücü devresi gerekebilir.

## Firmware ve yazılım

Bu depo yalnızca Electron masaüstü uygulamasını içerir; cihaza uyumlu ESP32-S3 firmware ayrıca yüklenmelidir. Önceki firmware Arduino IDE, ESP32 kart paketi ve TFT_eSPI, ArduinoJson ile PNGdec kütüphanelerini kullanıyordu. Kullanılan firmwarein sürücü seçimi, USB seri/HID ayarları ve pinleri cihaza uygun olmalıdır.

### Önceki firmware için Arduino IDE ayarları

- Kart: **ESP32S3 Dev Module**; flash boyutunu kartındaki modüle göre seç.
- USB Mode: **USB-OTG (TinyUSB)**; USB CDC On Boot: **Enabled**. Aynı USB portunda HID ve seri iletişim için TinyUSB gerekir.
- Partition Scheme: **Huge APP (3MB No OTA/1MB SPIFFS)**; PSRAM gerekli değil.
- Önceki belgelerde test edilen kütüphaneler: **TFT_eSPI 2.5.43**, **ArduinoJson 7.4.3**, **PNGdec 1.1.6**. LittleFS, FS, SPI, USB ve USBHIDKeyboard ESP32 çekirdeğiyle gelir.
- TFT sürücüsü ve pin tanımları firmwarein `User_Setup.h` dosyasına göre seçilir. Bu depo firmware dosyasını barındırmadığından tek başına karta yüklenebilir bir firmware sağlamaz.

Fiziksel kart ve ekranın uyumluluğu ayrıca doğrulanmalıdır.



## Teşekkür ve ilham

Mimari tasarımda yaklaşımlarından ilham aldığımız açık kaynak projelere ve katkıda bulunanlara teşekkürler:

- [Fenish/decky](https://github.com/Fenish/decky)
- [fadyfaheem/stream32](https://github.com/fadyfaheem/stream32)
- [jangellx/ESPDeck](https://github.com/jangellx/ESPDeck)
