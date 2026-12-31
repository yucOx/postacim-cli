# Güncelleme geri alma notu

AppImage güncellemeleri electron-updater tarafından kullanıcı önbelleğinde
tutulur. Güncelleme sonrası sorun yaşanırsa uygulamayı kapatın ve önbellekteki
önceki `.AppImage` dosyasını elle çalıştırın. Dosyanın konumu işletim sistemine
göre Electron `app.getPath('userData')` altında `pending` veya `cache`
alt dizinidir. Çalışan dosyayı silmeden önce yedeğini alın.

## İmzalı güncelleme yayını

Masaüstü istemcisi her denetimde platforma ait YAML dosyasının ham baytlarını
gömülü Ed25519 açık anahtarıyla doğrular. İmza yoksa veya geçersizse denetim
günlüğe yazılır ve indirme başlamaz. Bu kural `POSTACIM_UPDATE_URL` ile
seçilen sunucu için de geçerlidir. electron-updater paketi imzalı listedeki
SHA-512 özetiyle denetler. `POSTACIM_MINIMUM_ACCEPTED_VERSION` aday sürümün
alt sınırıdır. Daha eski bir kurulum bu sınıra veya üstüne yükseltilebilir.

### İlk üretim derlemesinden önce

Depodaki `UPDATE_PUBLIC_KEY` örnek bir açık anahtardır. Özel eşi saklanmadı.
Bu anahtarla dağıtılan istemciler üretim güncellemelerini kabul edemez.
Güvenilir bir makinede depo dışında, erişimi kısıtlı bir dizinde bir kez çalıştırın.

```sh
umask 077
openssl genpkey -algorithm ED25519 -out release-private.pem
openssl pkey -in release-private.pem -pubout -out release-public.pem
```

1. `src/updateGuard.mjs` içindeki `UPDATE_PUBLIC_KEY` değerini
   `release-public.pem` içeriğiyle değiştirin. Yalnız açık anahtarı depoya ekleyin.
2. Özel PEM dosyasının tamamını korumalı yayın ortamının
   `POSTACIM_UPDATE_SIGNING_KEY` CI sırrına güvenli biçimde aktarın.
   Özel anahtarın çevrimdışı yedeğini saklayın. Anahtarı günlüklerden, yapı
   çıktılarından ve çekme isteği işlerinden uzak tutun.
3. Anahtar değişiminde yeni açık anahtarı taşıyan geçiş sürümünü eski
   anahtarla imzalayın. İlk güvenilir istemciyi bağımsız olarak doğrulayın.

### Her yayında

Yalnız güvenilir derleme işinin ürettiği son dosyaları imzalayın. Yayın
sunucusundan yeniden indirilen dosyaları imzalamayın. CI sırrını sadece imza
adımında aynı adlı ortam değişkenine bağlayın. Proje kökünde çalıştırın.

```sh
node scripts/sign-update-manifest.mjs dist/latest*.yml
```

Yayın öncesinde her imzayı paketlenen açık anahtarla doğrulayın.

```sh
node --input-type=module - dist/latest*.yml <<'NODE'
import { verify } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { UPDATE_PUBLIC_KEY } from './src/updateGuard.mjs';
for (const file of process.argv.slice(2)) {
  if (!verify(null, readFileSync(file), UPDATE_PUBLIC_KEY, readFileSync(file + '.sig'))) {
    throw new Error(file + ' imzası geçersiz');
  }
}
NODE
```

İmzalar ikili biçimdedir. Örneğin `latest.yml`, `latest-linux.yml` ve
`latest-mac.yml` dosyalarının her birini kendi `.yml.sig` eki ve ilgili
kurulum paketleriyle aynı taslak yayına yükleyin. Satır sonlarını bile
değiştirmeyin. Tüm dosyalar tamamlanınca yayını açın.
