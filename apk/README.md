# `/apk/` — Offline Android APK

- **`/apk/TheCelestialCel-offline.apk`** (~13 MB, APK Signature Scheme v1 & v2 verified) is built directly into this root `/apk/` directory.
- **`.gitignore` rule**: `!/apk/` and `!/apk/*.apk` are explicitly un-ignored in `.gitignore`, so this APK syncs straight to GitHub for immediate download.
- **100% Offline**: Bundles the production game + Rapier3D WASM + Three.js engine + artwork locally inside Android WebView (`domStorageEnabled` & `databaseEnabled` enabled so progress and saves persist across restarts offline).
- **Rebuild**: Run `npm run build:apk` (or sync to GitHub where `.github/workflows/build-apk.yml` automatically rebuilds and updates `/apk/TheCelestialCel-offline.apk`).
