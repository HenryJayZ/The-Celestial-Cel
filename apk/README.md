# `/apk/` — Offline Android APK Output

This folder is explicitly un-ignored in `.gitignore` (`!/apk/` and `!/apk/*.apk`) so compiled `.apk` files stay tracked on GitHub.

## Why no `.apk` binary is pre-compiled inside the AI Studio web container
This container runs Node.js only and does **not** include the Java JDK or Android SDK (`aapt2`, `d8`, `apksigner`, Gradle). Because a valid Android `.apk` requires compiled DEX bytecode and APK v2/v3 signing from the Android SDK, an `.apk` binary cannot be generated directly inside the web preview container.

## Automatic GitHub Sync Build (Recommended)
When you sync this repo to GitHub:
1. GitHub Actions (`.github/workflows/build-apk.yml`) automatically runs on every push using JDK 21 + Android SDK.
2. It compiles the 100% offline production bundle (`dist/`, excluding unused `assets/aistudio`), syncs Capacitor Android (`/android`), runs `./gradlew assembleDebug`, and commits **`/apk/TheCelestialCel-offline.apk`** directly back into this `/apk/` folder (and also attaches it as a GitHub Actions Artifact).
3. Pull or download `apk/TheCelestialCel-offline.apk` straight from GitHub!

## Local PC Build (Optional)
If you have JDK 21 and Android SDK installed locally:
```bash
npm install
npm run build:apk
```
That outputs **`apk/TheCelestialCel-offline.apk`**.
