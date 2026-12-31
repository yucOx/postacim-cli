# postacim — Masaüstü (Electron)

[English](README.en.md)

postacim masaüstü uygulaması: **Electron sarmalayıcı**. İnce istemcidir —
kripto ve arayüz web uygulamasının kendisidir; ama masaüstünde web kodu
sunucudan indirilmez: pakete gömülü, sha256 manifest'le doğrulanan
**sabitlenmiş web paketi (pinned web bundle)** üzerinden yüklenir
(aşağıda). Discord'un masaüstü uygulaması ile aynı model:
Electron + sabit Chromium, LiveKit/WebRTC açısından öngörülebilir ve
güvenilir bir ortam verir. Tauri/WebKitGTK alternatifi WebRTC'de
güvenilmez olduğundan bilinçli olarak tercih edilmedi.

Uygulama **postacim'e özeldir**: sunucu adresi sorulmaz ve girilemez —
doğrudan `https://postacim.dev`'e bağlanır.

Masaüstü kabuğu kripto işine karışmaz; E2EE tarayıcıdakiyle birebir aynı
koddur (aynı web paketi, aynı libsodium zincirleri).

![Masaüstü sohbeti](https://raw.githubusercontent.com/yucOx/postacim/v1.6.0/docs/screenshots/desktop-tr.png)

[Nasıl çalışır?](https://postacim.dev/#/nasil-calisir) · [Son sürümü indir](https://github.com/yucOx/postacim-cli/releases/latest)

## Öne çıkanlar

- **Ekran/pencere kaynak seçici** — ekran paylaşımı başlatılırken uygulamanın
  kendi seçim penceresi açılır: ekranlar ve pencereler küçük resimli liste
  hâlinde sunulur, kaynak oradan seçilir.
- **Uygulama içinden güncelleme** — açılışta ve 4 saatte bir denetler; yeni
  sürümü arka planda indirip "yeniden başlat" diye sorar. Tepsi menüsündeki
  **Güncellemeleri denetle** anında tetikler (güncel/yeni/hata sonucunu
  söyler, indirme yüzdesi tepsi ipucunda). Kaynak: bu deponun Releases'i.
- **Sistemle başlatma** ve **"kapatınca tepsiye gizlen"** tercihleri — tepsi
  menüsünden açılıp kapatılır.
- **Tepsiye gizlenme** — tercih açıkken pencere kapatınca uygulama çıkmaz,
  sistem tepsisine gizlenir; tepsiden tekrar açılır.
- **Okunmamış sayacı** — uygulama rozeti + tepsi ipucu (tooltip) üzerinden
  okunmamış mesaj sayısı görünür.
- **Secure-context muafiyeti (http)** — mikrofon, kamera, bildirim ve
  pencere-içi-pencere (PiP) özellikleri tarayıcıdaki "yalnız https" kısıtı
  olmadan çalışır. Muafiyet **yalnızca postacim.dev kaynağına** uygulanır;
  uygulama rastgele sitelere ayrıcalık kazanmaz.
- **Ekran paylaşımı** — `getDisplayMedia` yerel kaynak seçici ile çağrılır;
  paylaşım başlatılırken uygulamanın kendi penceresi açılır, ekranlar ve
  pencereler küçük resimle listelenir (tarayıcı sekmesi yerine).
- **Yayın sesi (Linux)** — tarayıcıların Linux'ta veremediği sistem sesi:
  Go Live diyaloğunda ses açıkken ana süreç varsayılan çıkışı izleyen bir
  sanal mikrofon yükler (PipeWire/PulseWire, `pactl` gerekir), yayın bitince
  kaldırır. Windows'ta ses Electron'un loopback'iyle gelir.
- **Tek örnek kilidi** — ikinci başlatma yeni pencere açmaz, mevcut örneği
  öne getirir.
- **Dış bağlantılar** — uygulama içindeki harici linkler sistem tarayıcısında
  açılır.

## Linux’ta OBS veya Brave ile aynı kamerayı kullanma

1. Tepsiden **Kamerayı PipeWire ile kullan (deneysel)** seçeneğini aç.
   **Çıkış** ile uygulamayı kapatıp yeniden başlat. Tepsi yoksa tek
   oturumluk deneme için uygulamayı `--postacim-pipewire-camera` ile başlat.
2. OBS veya Brave’de de aynı kamerayı PipeWire üzerinden aç. Masaüstü
   kamera izin penceresi gösterirse seçimini kontrol et. postacim’in
   cihaz ayarlarında kamerayı yeniden seçip önizlemeyi dene.

Kamera portalı ve paylaşıma uygun bir PipeWire kaynağı gerekir. Başka
bir uygulama kamerayı doğrudan V4L2 üzerinden kilitlediyse önce o uygulamada
kamerayı serbest bırak. OBS sanal kamera sürücüsü tek okuyucuya izin
veriyorsa ikinci okuyucu desteklenmeyebilir. Bu durumda OBS’de pencereli
projektör açıp postacim’de o pencereyi sessiz ekran paylaşımıyla göster.
Kamera görünmezse seçeneği kapatıp uygulamayı yeniden başlat.

## Geliştirici kurulumu

```bash
npm install && npm start
```

Sunucu adresi **girilemez** — uygulama `src/main.js` içindeki `PROD_SERVER`
sabitine (`https://postacim.dev`) bağlıdır. Geliştirme sırasında başka bir
sunucuyu denemek için yalnızca o sabit elle değiştirilir.

Pencere konumu gibi tercihler `~/.config/postacim/config.json` içinde
tutulur (paketlenmiş uygulamada `productName` dizindir; geliştirme modunda
`postacim-cli`).

## Güncelleme ve geri alma

Linux AppImage güncellemeleri kullanıcı önbelleğinde önceki `.AppImage` dosyasını
tutar. Sorunlu bir güncellemede uygulamayı kapatıp önbellekteki önceki dosyayı
elle çalıştırabilirsiniz. Ayrıntılı not için [`docs/update-rollback.md`](docs/update-rollback.md)
dosyasına bakın.

## Sabitlenmiş web paketi (pinned web bundle)

Masaüstü uygulaması postacim.dev'in **sayfa varlıklarını** (index.html,
JS, CSS, fontlar, sesler) sunucudan indirmez: bunlar uygulama paketinin
içine gömülüdür (`webapp/`) ve her dosyanın sha256 hash'i
`webapp/manifest.json`'de listelenir. Açılışta yine `https://postacim.dev`
yüklenir, ama varlık istekleri yerel paketten servis edilir:

- **`/api`, `/ws`, `/livekit`** çağrıları gerçek ağa gider — veri ve
  sinyal trafiği her zaman sunucudadır.
- Manifest'te olmayan bir varlık **403** ile engellenir; diskte
  değiştirilmiş bir dosya sha256 uyuşmazlığından **500** alır.
- `index.html`'e, web'in nginx conf'undaki politikaya uyarlanmış bir CSP
  başlığı eklenir.

Güvenlik anlamı: ele geçen sunucu masaüstü istemcisine **değiştirilmiş JS
basamaz** — ana depodaki "Web JS trust" sınırının masaüstü kapanışı.
Web istemcisi (tarayıcı) için aynı koruma yoktur; orada manifest
doğrulaması elle yapılır.

Güncelleme akışı: web kodu değişince yeni masaüstü sürümü gerekir —
`desktop-v*` etiketi yeni paketi keser.

Üretim:

```bash
npm run web:embed   # postacim deposundan klon + build → webapp/ + manifest
```

Varsayılan olarak en son `v*` etiketi gömülür; `POSTACIM_REF=main npm run
web:embed` ile dal/etiket seçilir, `POSTACIM_GIT_URL` ile klon adresi
değiştirilir. `webapp/` yoksa (build edilmemiş dev klonu) uygulama uyarı
verir ve eski davranışla — kodu sunucudan yükleyerek — çalışır.

## Paketleme

```bash
npm run dist
```

`dist` öncesinde pinned paket otomatik yeniden üretilir (`predist` →
`web:embed`).

Çıktı `dist/` altındadır: **AppImage + deb** (x64, Linux). Yerel
`npm run dist` yalnız Linux üretir; **Windows (nsis kurulum exe)** ve
**macOS (dmg, x64 + arm64)** paketleri CI'dan gelir — `desktop-v*` tag'i
[release workflow](.github/workflows/desktop-release.yml)'unu tetikler,
çıktılar GitHub Release'e yüklenir.

## İçerik yapısı

```
├── scripts/embed-web.sh  # pinned web bundle üretici (klon + build + manifest)
├── src/main.js       # ana süreç (Electron main)
├── src/picker.html   # ekran paylaşımı kaynak seçici sayfası
├── src/system-audio.js  # Linux yayın sesi — sanal mikrofon köprüsü (pactl)
├── test/            # node --test: sistem sesi köprüsü (sahte pactl)
├── src/preload.cjs   # yalnız kaynak seçici için IPC köprüsü
├── build/icon.png    # uygulama ikonu
└── webapp/           # gömülü web paketi + manifest (web:embed üretir, git'e girmez)
```

## Bilinen sınırlar

- Ekran paylaşımı sesi **Windows**'ta (Electron loopback) ve **Linux**'ta
  (PipeWire/PulseAudio sanal mikrofonu) taşınır — **diğer tüm sistem sesi**
  (oyun, müzik) paylaşılır. Linux'ta uygulamanın kendi arama sesi yayından
  çıkarılır (yankı engelleme): katılımcılar yayından kendi seslerini geri
  duymaz. Windows'ta bu engelleme doğrulanmadı — orada kulaklık önerilir.
  Linux'ta `pactl` yoksa yayın sessiz devam eder. macOS'ta sistem sesi
  paylaşılmaz.
- **macOS paketi imzasız** — ilk açılışta Gatekeeper engeller; elle geçilir
  (uygulamaya Sağ tık → Aç veya Sistem Ayarları → Gizlilik ve Güvenlik).
- **Windows paketi imzasız** — kurulumda SmartScreen uyarısı görünebilir
  ("Yine de çalıştır" ile geçilir).
- **Otomatik güncelleme** — `electron-updater` bu deponun Releases'ine
  bağlanır; `desktop-v*` etiketli sürümler oradan gelir.
  Uygulama içinden: tepsi → Güncellemeleri denetle.
  `POSTACIM_UPDATE_URL` HTTPS gerektirir. Geçersiz adreslerde varsayılan
  GitHub adresi kullanılır. Yalnızca yerel testlerde HTTP için
  `POSTACIM_ALLOW_INSECURE_UPDATE=1` ayarlayın.
- **Geliştirici araçları** — F12 yalnızca `--dev-remote` veya
  `POSTACIM_DEV_REMOTE=1` ile çalışır. Bu mod gömülü paketi atlar.
- **Web bundle sürüm kayması** — gömülü web paketi, gömüldüğü andaki web
  kodunu taşır; sunucu API sürümünün gerisine düşebilir. API uyumluluk
  penceresi geniş tutulur; web kodu değişince yeni uygulama sürümü
  (`desktop-v*` etiketi) gerekir.

## Gizlilik notu

Masaüstü kabuğu mesaj içeriğine **dokunmaz**; E2EE tarayıcıdakiyle aynı
koddur — pakete gömülü, sha256 ile doğrulanan aynı web paketi çalışır.
Kabuğun eklediği şey yalnızca yukarıdaki masaüstü kolaylıklarıdır;
şifreleme, anahtar türetimi ve anahtar saklama tamamen web uygulamasındaki
mantıkla, sabitlenmiş paketteki kodda gerçekleşir. Sunucu ele geçse bile
masaüstü istemcisinin çalıştırdığı JS değişemez (bkz. "Sabitlenmiş web
paketi"); tarayıcı istemcisi için aynı güvence yoktur — bkz. ana depodaki
[JS integrity doğrulaması](https://github.com/yucOx/postacim).
