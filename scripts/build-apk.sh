#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

echo "[1/4] Building compact offline production web bundle..."
npm run build

# Strip non-runtime chat attachment archive from APK web payload so APK stays tiny
rm -rf dist/assets/aistudio

echo "[2/4] Syncing offline bundle + Android plugin scaffolding..."
npx cap sync android

echo "[3/4] Compiling Android APK via Gradle (release: R8 + resource shrinking)..."
cd "$ROOT_DIR/android"
chmod +x ./gradlew
./gradlew assembleRelease --no-daemon --max-workers=2

echo "[4/4] Copying compiled APK to /apk/..."
mkdir -p "$ROOT_DIR/apk"
cp -f "$ROOT_DIR/android/app/build/outputs/apk/release/app-release.apk" "$ROOT_DIR/apk/TheCelestialCel-2612.23.1.apk"
cp -f "$ROOT_DIR/android/app/build/outputs/apk/release/app-release.apk" "$ROOT_DIR/apk/TheCelestialCel-2612.23.1-offline.apk"
ls -lh "$ROOT_DIR/apk/TheCelestialCel-2612.23.1.apk"
