# Güncelleme geri alma notu

AppImage güncellemeleri electron-updater tarafından kullanıcı önbelleğinde
tutulur. Güncelleme sonrası sorun yaşanırsa uygulamayı kapatın ve önbellekteki
önceki `.AppImage` dosyasını elle çalıştırın. Dosyanın konumu işletim sistemine
göre Electron `app.getPath('userData')` altında `pending` veya `cache`
alt dizinidir. Çalışan dosyayı silmeden önce yedeğini alın.

Updater generic provider üzerinden `latest.yml` dosyasını ve AppImage'ın
SHA-512 özetini electron-updater ile doğrular. `allowDowngrade=false` ve sürüm
guard'ı daha düşük sürümlerin indirilmesini ve kurulmasını engeller. Minimum
kabul edilen sürüm `POSTACIM_MINIMUM_ACCEPTED_VERSION` ile yükseltilebilir.
