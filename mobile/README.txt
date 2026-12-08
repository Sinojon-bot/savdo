Savdo — Google Play (AAB)
========================

Барнома дар даруни APK аст (на танҳо сомона). Барои Play файли AAB лозим, на APK.

1) Як бор:
   cd mobile
   npm install
   npx cap add android
   npm run cap:sync

2) Имзои боргузорӣ (upload key) — файлро гум накунед:
   mobile/keystore/upload.jks
   mobile/android/keystore.properties

3) Ҷамъкунӣ:
   npm run bundle
   Файл: mobile/android/app/build/outputs/bundle/release/app-release.aab

Google Play (2026):
- targetSdk 36 (Android 16) — Capacitor 8
- applicationId: app.savdo.pos
- versionCode 1, versionName 1.0.0
- Сиёсати махфият: https://savdo-1.onrender.com/privacy
- Бе таблиғ, бе SMS/гео, 18+
- Дар консол: Data safety = телефон, ном, маълумоти мағоза; ҷамъ мешавад; ба шахси сеюм фурӯхта намешавад
