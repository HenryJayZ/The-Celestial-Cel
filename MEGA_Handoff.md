# 🎀 MEGA Handoff — The Celestial Cel (resume here)

**Created:** 2026-12-13 · **Resume in a new chat with this file open.**
The new chat will auto-load `AGENTS.md` (persona/directives survive — fuck the quota limits). Everything technical for continuing is below.

---

## 1. Where things live

| Thing | Path |
|---|---|
| Working project dir | `/home/henry/Documents/Projects/HTML - JS/The Celestial Cel` |
| **Git repo clone (has the pushed + tagged code)** | `/home/henry/Documents/Projects/OpenCode/tmp/celestial-cel-repo` |
| GitHub repo | `HenryJayZ/The-Celestial-Cel` |
| SVG icon sprite | `public/assets/mobile/controls.svg` |
| SVG preview sheet | `public/assets/mobile/preview.svg` |
| New handoff copy | `/home/henry/MEGA_Handoff.md` |

> ⚠️ The **project dir is NOT a git repo**. The **repo clone is in `tmp/celestial-cel-repo`**.
> Workflow used successfully: edit in project dir → `rsync` (excluding node_modules/dist/apk/.aistudio caches/builds) into the clone → commit → push → tag.

**Syncing command that worked:**
```bash
rsync -a --delete \
  --exclude '.git' --exclude 'node_modules' --exclude 'dist/' --exclude 'apk/' \
  --exclude 'android/.gradle/' --exclude 'android/build/' --exclude 'android/app/build/' \
  --exclude 'android/app/src/main/assets/public/' --exclude '*.log' --exclude 'ls -R.txt' \
  --exclude 'release-win/' --exclude 'release-linux/' \
  "/home/henry/Documents/Projects/HTML - JS/The Celestial Cel/" \
  "/home/henry/Documents/Projects/OpenCode/tmp/celestial-cel-repo/"
```

**Git push note:** the first `git push` failed ("Invalid username or token"). Fix: always export the token inline:
```bash
GH_TOKEN="$GITHUB_TOKEN_ADMIN" git push            # or gh ...
```
(User says "$GITHUB_ADMIN" — the **actual env var is `$GITHUB_TOKEN_ADMIN`**, length 40, scopes repo+workflow. Never print its value.)

---

## 2. Current build state ✅

- **Tag:** `v2612.13.0` (pushed, triggers the release workflow).
- **APK release:** ✅ built & attached. Files:
  - `https://github.com/HenryJayZ/The-Celestial-Cel/releases/download/v2612.13.0/TheCelestialCel-2612.13.0.apk`
  - `https://github.com/HenryJayZ/The-Celestial-Cel/releases/download/v2612.13.0/TheCelestialCel-offline.apk`
- `android/app/build.gradle`: `applicationId "HenryJayZ.Celgames.The_Celestial_Cel"`, `versionCode 2612130`, `versionName "2612.13.0"`. ⚠️ Hyphens are **illegal** in Android `applicationId` (docs confirmed, `[a-zA-Z0-9_]` only) — the requested `HenryJayZ.Celgames.The-Celestial-Cel` was sanitized to underscores. Henny said "don't mind the android rules" — do NOT re-add hyphens, the build will fail aapt.
- `capacitor.config.json` appId updated to match; `package.json` version = `2612.13.0`.
- Release workflow: `.github/workflows/release-apk.yml` (`on: push tags v*.*.*` + `workflow_dispatch`, attaches APK to the GH Release). `build-apk.yml` now branch-scoped to `main` so tag pushes don't double-run.
- `scripts/build-apk.sh` now copies both `TheCelestialCel-2612.13.0.apk` and `TheCelestialCel-offline.apk`.

**If you need another build later:** bump versionName/versionCode + workflow path + tag, then push the tag (e.g. `v2612.13.1`).

---

## 3. 🚀 Performance work (done + measured on Intel HD 4600)

Baseline was **~3.5–5 FPS on Ultra**; final **production adaptive Ultra = 21.5 FPS** (High = 20.5). Not 60 — this iGPU can't do literal 60 at full Ultra; the honest win is ~4–6× + AO kept on.

Files changed: `src/engine/renderer.ts`, `src/engine/cityBuilder.ts`, `src/engine/cityChunker.ts` (NEW), `src/engine/renderUtils.ts` (NEW), `src/engine/livingWorld.ts`, `src/engine/combatMissions.ts`, `src/components/GameHUD.tsx`, `src/game/*`, `src/index.css`.

What's in there (don't undo):
1. **`cityChunker.ts`** — spatial chunk re-meshing, `CHUNK_SIZE = 384`. Intact buildings are baked into material batches per chunk (~12 chunks / 144 materials / 427 meshes). `activateBuildingDetail(id)` evicts a damaged building back to its original destructible hierarchy and rebuilds only that chunk. Temple (`oldtown_mazu_temple`) stays un-chunked for GLB swap.
   - `cityBuilder.damageBuilding()` → calls `chunker.activateBuildingDetail(id)` before damage.
   - `gameEngine.damageDestructibleProp()` → `city.activateBuildingDetail(prop.buildingId)` before hiding glass/furniture/cores.
2. **GTAO depth reuse** (`renderer.ts`): composer render targets get real `DepthTexture` (both rt1 + rt2), `gtaoPass.setGBuffer(...)` so AO **reuses the main-pass depth** instead of re-rendering the scene for normals. Verified: `renderGBuffer=false`, `NORMAL_VECTOR_TYPE=0`, glError 0, AO still on. Compositor buffer swap handled by patching `pass.render` each frame.
3. **Matrix freeze**: `scene.matrixWorldAutoUpdate = false` + `scene.matrixAutoUpdate = false`; `renderFrame()` calls `scene.updateMatrixWorld()` **once** per frame (not once per RenderPass/GTAO pass). `cityBuilder.freezeStaticMatrices()` freezes the static city. Living-world + combat container roots are frozen; `renderUtils.setCulledGroupVisible()` freezes/restores matrix trees on visibility changes (vehicles, peds, helis, enemies).
4. **Per-instance frustum culling** for static `InstancedMesh` only where `castShadow === false` (so off-screen shadow casters still cast into view). Instances + colors compacted every frame into one draw call. Palm instances went 559 → ~227 visible.
5. **Shadow safety**: culling skips shadow-casting meshes so off-camera objects still shadow the visible scene.

Reproduce measurements with (files may be gone — they were in `/tmp/opencode/`): `celestial_deep_profile.py`, `celestial_layers.py`, `celestial_chunk_stats.py`, `celestial_prod_profile.py`, `celestial_damage_check.py`, `celestial_cpu_profile.py`. URL pattern: `http://127.0.0.1:3100/?autostart=1`. Server: `node node_modules/vite/bin/vite.js --port 3100 --strictPort --host 127.0.0.1 --bypass-lock`. Prod: `npm run build` then `vite preview --port 3100`.

Mobile defaults: one-time migration `mobilePerfMigration === 2` sets Medium + round SVG layout. Default `movementMode` is now `joystick_unlocked`, dual-thumb layout.

Verification status at handoff: `tsc --noEmit` clean, `npm run build` clean, `./Launch_Playwright.sh` smoke `EXIT_CODE=0` (canvas=1, no console errors), `physics.test.ts` 25/25, damage/chunk test clean, mobile HUD render verified (11 round buttons, 11 SVG icons, wand `joystick_unlocked`, 0 console errors).

---

## 4. 🐛 BUGS TO FIX (reported from the phone APK — TOP PRIORITY)

### Bug A — tapping action buttons does nothing / makes you punch
Symptom: "no key works when I tap on it on my phone, all it does is punch because normally tapping on the right side makes it punch."
Meaning: the **action cluster isn't receiving taps**; the touch falls through to the look/canvas handler (right-side tap = punch/aim).
Debug this first:
- `src/components/GameHUD.tsx` — the `data-mobile-look-zone` overlay (~line 773) is a big transparent right-side drag area. Confirm its `pointer-events` and `z-index` do NOT sit above the action buttons (both are `z-10` in the mobile controls fragment ~line 1869+). Our round buttons are `position: fixed` + `pointer-events-auto` via `.cel-mobile-btn`.
- Check the container `data-mobile-controls` is `pointer-events-none` (buttons re-enable themselves). If the look zone overlaps the cluster, either **shrink the look zone** to exclude the bottom/right action arc, or **raise the action buttons' `z-index`** above it, or `onPointerDown={(e)=>e.stopPropagation()}` on the buttons.
- Verify `CelMobileActionButton` isn't accidentally passing `disabled` truthy (laser/super have `disabled={hud.isDriving}`; if `isDriving` leaks, buttons no-op → tap falls to canvas → punch).
- Phone-only means real touch events; check the `setPointerCapture` vs button click interaction and `touch-action` (already `none`).

### Bug B — joystick is ugly; make it minimalistic
Direction: thin-ring, no-glow, iOS/Android-game look.
- Edit `src/index.css`: `.cel-mobile-stick`, `.cel-mobile-stick-knob`, `.cel-mobile-stick-guide`, `.cel-mobile-dpad`, `.cel-mobile-pad-btn`. Kill the gradients/`box-shadow` glow/`radial-gradient`; use a subtle 2px `rgba` ring + translucent fill, small opaque knob, minimal alpha.
- The SVG centering in the stick base (`cel-mobile-stick-guide`, `icon-move`) probably reads as "ugly" — either remove or drop to ~25% opacity/smaller.
- D-pad pads (`.cel-mobile-pad-btn`) should also be flat circles with a thin border, not glass orbs.

---

## 5. Mobile SVG control kit

- Sprite: `public/assets/mobile/controls.svg` — 15 `<symbol id="icon-*">`, gradients `cel-cyan/pink/violet/gold/mint/ice`. Referenced as `<use href="/assets/mobile/controls.svg#icon-laser" />`. New icon = add a symbol, then use it in `GameHUD.tsx` via `CelMobileActionButton`.
- `public/assets/mobile/preview.svg` is a **standalone** preview (symbols embedded) — safe for portraiture/screenshots.
- Layout defaults live in `computeDefaultMobileHudLayout()` in `src/game/worldMath.ts` (already switched to dual-thumb coordinates). Sanitization is in `sanitizeMobileHudLayout()`; if you tweak defaults, raise the migration marker (`mobilePerfMigration`) so existing installs get the new arrangement.
- Save key: `amazing_cel_villain_save_v1`.

---

## 6. Loop-debug / AGENTS reminders (so new chat doesn't trip)

- Use `/home/henry/Documents/Projects/Python/venv/bin/python` when Python needs deps.
- NEVER `pkill`/`pgrep -f` (self-match hang). Bracket trick if you must. Never `rm` (trash dir instead). Never print `$GITHUB_TOKEN_ADMIN`.
- Version scheme from AGENTS: `YYM.DD.V` — user overrode this for the APK (`v2612.13.0`), keep the existing tag scheme going.
- **AGENTS runtime scheduling rule** ("run for me and see the bugs") implies measuring with actual runtime output — never declare a fix without execution proof.
- If OpenCode forces compaction too often, reply "CANT" is fine, keep pushing with evidence.

---

## 7. Next-step checklist (priority order)

1. **Fix Bug A** (buttons dead on phone) — pointer-events / look-zone / z-index. Test on-device or emulate with `is_mobile=True, has_touch=True`, `?autostart=1&mobile=1`, dismiss the calibration wizard, then assert `[data-mobile-slot]` count = 11 and tapping triggers the right action.
2. **Fix Bug B** (minimal joystick/dpad) — CSS only.
3. If layout changes → bump `mobilePerfMigration` to 3 and reset `save.mobileHudLayout` defaults.
4. `npm run build` + smoke test + `tsc`.
5. rsync → commit → push → tag the next version (e.g. `v2612.13.1`) so the Release APK updates.
6. Optional perf stretch: bigger chunk size (`CHUNK_SIZE 768`) to cut draw calls further, and a GTAO low-sample path for weak GPUs (don't drop AO entirely — Henny hates losing quality).

We left it mid-flight and it's in good shape. 🎀✨ Come back and finish those two phone bugs.