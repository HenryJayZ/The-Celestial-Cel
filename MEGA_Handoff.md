# 🎀 MEGA Handoff — The Celestial Cel (resume here)

**Updated:** 2026-12-13 (late) · **Resume in a new chat with this file open.**
The new chat auto-loads `AGENTS.md` (persona/directives survive). Everything technical for continuing is below.

---

## 1. Where things live

| Thing | Path |
|---|---|
| Working project dir | `/home/henry/Documents/Projects/HTML - JS/The Celestial Cel` |
| **Git repo clone (push target)** | `/home/henry/Documents/Projects/OpenCode/tmp/celestial-cel-repo` |
| GitHub repo | `HenryJayZ/The-Celestial-Cel` |
| SVG icon sprite | `public/assets/mobile/controls.svg` |
| SVG preview sheet | `public/assets/mobile/preview.svg` |
| New handoff copy | `/home/henry/MEGA_Handoff.md` |
| Probe scripts (mobile HUD / vitals) | `/tmp/opencode/celestial_mobile_probe.py`, `/tmp/opencode/celestial_vitals_probe.py` |

> ⚠️ The **project dir is NOT a git repo**. The **repo clone is in `tmp/celestial-cel-repo`**.
> Workflow: edit in project dir → `rsync` into the clone → commit → push → tag.

**Syncing command that works:**
```bash
rsync -a --delete \
  --exclude '.git' --exclude 'node_modules' --exclude 'dist/' --exclude 'apk/' \
  --exclude 'android/.gradle/' --exclude 'android/build/' --exclude 'android/app/build/' \
  --exclude 'android/app/src/main/assets/public/' --exclude '*.log' --exclude 'ls -R.txt' \
  --exclude 'release-win/' --exclude 'release-linux/' \
  "/home/henry/Documents/Projects/HTML - JS/The Celestial Cel/" \
  "/home/henry/Documents/Projects/OpenCode/tmp/celestial-cel-repo/"
```

**Git push:** token must be supplied inline or auth fails:
```bash
GH_TOKEN="$GITHUB_TOKEN_ADMIN" git push
GH_TOKEN="$GITHUB_TOKEN_ADMIN" git push origin v2612.13.1
```
(The env var is `$GITHUB_TOKEN_ADMIN`, length 40. Never print it.)

---

## 2. Current build state ✅

- **Tag:** `v2612.13.1` (this session's release).
- APK release URLs follow:
  - `.../releases/download/v2612.13.1/TheCelestialCel-2612.13.1.apk`
  - `.../releases/download/v2612.13.1/TheCelestialCel-offline.apk`
- `android/app/build.gradle`: `applicationId "HenryJayZ.Celgames.The_Celestial_Cel"`, `versionCode 2612131`, `versionName "2612.13.1"`.
  ⚠️ Hyphens are **illegal** in Android `applicationId` — keep underscores.
- `package.json` version = `2612.13.1`; `scripts/build-apk.sh` + `.github/workflows/release-apk.yml` APK filenames updated to match.
- Release workflow: `.github/workflows/release-apk.yml` (`on: push tags v*.*.*` + `workflow_dispatch`). `build-apk.yml` is branch-scoped to `main` so tag pushes don't double-run.

**If you need another build later:** bump the 4 version spots (package.json, build.gradle versionCode+versionName, build-apk.sh x2 paths, release-apk.yml x2 paths), push tag `v2612.13.2`, CI does the rest.

---

## 3. ✅ Bugs fixed this session (with runtime evidence)

### Bug A — phone action buttons were dead (tap = punch)
**Root cause:** `pointer-events` is an **inherited** property. `[data-mobile-controls]` is `pointer-events-none`, and `.cel-mobile-btn` never opted back in — so all 11 round buttons computed to `pointer-events: none`, every tap fell through to the full-screen `[data-mobile-look-zone]`, and Android's synthetic `mousedown` hit the melee branch (`gameEngine.onMouseDown`) → punch.

**Fixes:**
1. `src/index.css` → `.cel-mobile-btn { pointer-events: auto; user-select: none; }` (plus `pointer-events-auto` class on the component for belt-and-braces).
2. `src/engine/gameEngine.ts` → `uiTouchShieldUntil` guard: a `touchstart` whose target is inside `[data-ui-interactive="true"]` arms a 650 ms shield, and `onMouseDown` early-returns while armed. Even if a control is overlapped by another layer, the tap can never become a punch. Listener is `{ passive: true, capture: true }`, removed on dispose.

**Measured (Playwright, Pixel 7 emulation 412×915, `has_touch`, `?autostart=1&mobile=1`):**

| | before | after (dev) | after (prod bundle) |
|---|---|---|---|
| `pointer-events` on all 11 buttons | `none` | `auto` | `auto` |
| buttons Playwright can tap | **0 / 11** | **11 / 11** | **11 / 11** |
| where a tap lands | look-zone `div`, not interactive | the button's `<use>` | the button's `<use>` |
| console / page errors | 0 | 0 | 0 |

Functional tap test: tapping FLY toggles the button to `.is-active` (i.e. `hud.isFlying` actually flipped), all 11 slots are the topmost element at their own centre, no page errors.

### Bug B — joystick/d-pad were ugly → now minimal
`src/index.css` rewritten for the whole movement cluster:
- Stick base: `rgba(6,8,14,0.2)` fill, single `1.5px rgba(255,255,255,0.2)` ring, **no gradients, no glow**.
- Knob: flat `rgba(242,244,252,0.84)` disc, `0 2px 10px` shadow only.
- Guide icon: 26 % size at `0.2` opacity (was 62 % at `0.66` with a drop-shadow), so it no longer reads as a giant cloudy glyph.
- D-pad + pad buttons: hairline circles, no glass orbs; sprint keeps a soft crimson accent.
- **Real layout bug fixed:** the idle knob was positioned `relative` but still had `translate(-50%,-50%)`, parking it half outside the base's top-left corner (measured centre error **−59, −59 px**). The base is now a centring flex box and the inline transform only applies the drag delta; the floating (unlocked) knob still uses the `-50%` offset. Measured centre error now **0, 0**.

### New — Cel vitals moved to the top-left on mobile
- The vitals card (HP + MPH/ALT + vehicle armor) was extracted into `renderCelVitals(variant)` in `GameHUD.tsx` so desktop and mobile share one definition.
- Desktop unchanged: bottom-left (`left-3`, `bottom-4`).
- Mobile: lives inside the existing top-left flex stack, so it sits under the heat/mission cards and **can never be covered by the movement stick**.
- The banner toast (`hud.bannerText`) now flows directly **below** the vitals in the same stack (desktop keeps its old fixed position).
- **GUI scaling:** yes — the `LAYOUT` editor has an `ALL SCALE` slider (65 %–145 %) plus per-slot scale. The mobile vitals honours it via a clamped `zoom` (0.9–1.2) so the card grows/shrinks with the controls and the info text re-flows automatically.
- **Smart fallback:** if the movement stick is dragged into the top-left quadrant (`xPct < 52 && yPct < 48`), the horizontal space is contested — the vitals card hops to the top-right and collapses to the compact variant (no vehicle/heli rows, no ALT column).

**Measured (`celestial_vitals_probe.py`, all PASS):**

| scenario | result |
|---|---|
| default mobile | vitals `12,79 → 166,165`; stick `11,563 → 129,681`; overlap **0 px²**; toast top 169 ≥ vitals bottom 165 |
| `ALL SCALE 145 %` | vitals 185×101, overlap 0, fully on-screen |
| stick dragged to 22 %/22 % | vitals hops to `250..400`, compact (no `ALT M`), overlap 0 |
| desktop 1440×900 | vitals stays bottom-left, no mobile variant, no mobile controls |

---

## 4. 🚀 Performance work already in the tree (do NOT undo)

Baseline **~3.5–5 FPS on Ultra** → production adaptive Ultra **21.5 FPS** (High 20.5) on the Intel HD 4600. The honest win is ~4–6× with AO kept on.

1. **`cityChunker.ts`** — spatial chunk re-meshing, `CHUNK_SIZE = 384`; intact buildings baked into per-chunk material batches (~12 chunks / 144 materials / 427 meshes). `activateBuildingDetail(id)` evicts a damaged building back to its destructible hierarchy and rebuilds only that chunk. Temple (`oldtown_mazu_temple`) stays un-chunked for the GLB swap. `cityBuilder.damageBuilding()` and `gameEngine.damageDestructibleProp()` both call it first.
2. **GTAO depth reuse** — composer targets own real `DepthTexture` (rt1 + rt2), `gtaoPass.setGBuffer(...)`, AO reuses main-pass depth (`renderGBuffer=false`).
3. **Matrix freeze** — `scene.matrixWorldAutoUpdate = false`, `updateMatrixWorld()` once per frame; `cityBuilder.freezeStaticMatrices()`; `renderUtils.setCulledGroupVisible()` freezes/restores subtrees.
4. **Per-instance frustum culling** for static `InstancedMesh` where `castShadow === false` only (shadow casters stay unculled → off-screen objects still shadow the view).
5. Palm instances 559 → ~227 visible.

Repro scripts were in `/tmp/opencode/` (`celestial_deep_profile.py`, `celestial_layers.py`, `celestial_chunk_stats.py`, `celestial_prod_profile.py`, `celestial_damage_check.py`, `celestial_cpu_profile.py`) — may be gone; recreate if needed.
Dev server: `node node_modules/vite/bin/vite.js --port 3100 --strictPort --host 127.0.0.1 --bypass-lock` → `http://127.0.0.1:3100/?autostart=1`.

Mobile defaults: `mobilePerfMigration === 2` sets Medium + round SVG layout; `movementMode` default `joystick_unlocked`. **No migration bump was needed this session** (no layout defaults changed).

---

## 5. Mobile SVG control kit

- Sprite: `public/assets/mobile/controls.svg` — 15 `<symbol id="icon-*">`, gradients `cel-cyan/pink/violet/gold/mint/ice`. Use `<use href="/assets/mobile/controls.svg#icon-laser" />`; add a symbol then use it via `CelMobileActionButton`.
- `public/assets/mobile/preview.svg` is standalone (symbols embedded) — safe for screenshots.
- Layout defaults: `computeDefaultMobileHudLayout()` in `src/game/worldMath.ts`; sanitisation in `sanitizeMobileHudLayout()` (clamps x 4–96, y 12–95, scale 0.65–1.5, global 0.65–1.45). If you change defaults, bump `mobilePerfMigration`.
- Save key: `amazing_cel_villain_save_v1`.

---

## 6. Loop-debug / AGENTS reminders

- Use `/home/henry/Documents/Projects/Python/venv/bin/python` (has playwright + deps).
- NEVER `pkill`/`pgrep -f` without the bracket trick (`pkill -f 'name[.]py'`). Never `rm` — move to `/home/henry/Documents/Projects/OpenCode/tmp/Trash`.
- Never print `$GITHUB_TOKEN_ADMIN`.
- Version scheme `YYM.DD.V`; the APK keeps its own `v2612.13.x` tag line.
- **Measure before declaring** — every claim above has a probe/exit code behind it.

---

## 7. Next steps

1. Confirm the `v2612.13.1` GitHub Actions run attached both APKs (CI builds `npm run build` + capacitor sync).
2. Install on the phone and verify **with a thumb, not a mouse**: every action button fires, no phantom PUNCH, stick is minimal, vitals sits top-left while moving.
3. If a button still misbehaves, check `hud.isDriving` (laser/super/flight/heal/smash/tk/swing are disabled while driving) before touching hit-testing — the CSS root cause is gone.
4. Optional perf stretch: `CHUNK_SIZE = 768`, and a GTAO low-sample path for weak GPUs (do not drop AO entirely).
