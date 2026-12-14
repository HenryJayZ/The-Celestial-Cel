# 🎀 MEGA Handoff — The Celestial Cel

**Updated:** 2026-12-14 · **Release:** `v2612.14.0` · **Resume in a new chat with this file open.**
This document is written so a fresh AI can debug the game **without re-deriving anything**. Read §0 first, then jump to the section your symptom points at.

---

## 0. 🚨 If something is broken, do THIS first

1. **Reproduce it in a real browser before reading code.** Dev server:
   ```bash
   cd "/home/henry/Documents/Projects/HTML - JS/The Celestial Cel"
   node node_modules/vite/bin/vite.js --port 3100 --strictPort --host 127.0.0.1 --bypass-lock
   # → http://127.0.0.1:3100/?autostart=1            (desktop)
   # → http://127.0.0.1:3100/?autostart=1&mobile=1   (force mobile HUD)
   ```
   If a server is already on :3100, reuse it — never start a second one.
2. **Classify the layer** using the symptom table (§3). Do not "try things"; find the layer first.
3. **Prove the cause with a number** (element rect, `elementFromPoint`, console error, FPS, draw calls). The probe harness in §4 exists exactly for this.
4. **Fix the smallest correct thing.** No architecture rewrites while a bug is open.
5. **Verify, in this order:** `npx tsc --noEmit` → `npm run build` → headless smoke → the relevant probe. Only then say "fixed".
6. **Ship:** bump versions (§8), rsync → commit → push → tag, let CI build the APK.

**Never declare a fix from code reading alone.** Every claim in this repo should have a command output behind it. 🎀

---

## 1. Where things live

| Thing | Path |
|---|---|
| Working project dir (**not** a git repo) | `/home/henry/Documents/Projects/HTML - JS/The Celestial Cel` |
| Git repo clone (**push target**) | `/home/henry/Documents/Projects/OpenCode/tmp/celestial-cel-repo` |
| GitHub | `HenryJayZ/The-Celestial-Cel` |
| Mobile SVG sprite | `public/assets/mobile/controls.svg` |
| SVG preview sheet | `public/assets/mobile/preview.svg` |
| Debug probes | `scripts/probes/*.py` (§4) |
| Handoff copy | `/home/henry/MEGA_Handoff.md` |

**Sync project → clone** (the project dir is not a repo; this is the only supported sync):
```bash
rsync -a --delete \
  --exclude '.git' --exclude 'node_modules' --exclude 'dist/' --exclude 'apk/' \
  --exclude 'android/.gradle/' --exclude 'android/build/' --exclude 'android/app/build/' \
  --exclude 'android/app/src/main/assets/public/' --exclude '*.log' --exclude 'ls -R.txt' \
  --exclude 'release-win/' --exclude 'release-linux/' \
  "/home/henry/Documents/Projects/HTML - JS/The Celestial Cel/" \
  "/home/henry/Documents/Projects/OpenCode/tmp/celestial-cel-repo/"
```

**Push** (auth fails without the inline token):
```bash
GH_TOKEN="$GITHUB_TOKEN_ADMIN" git push
GH_TOKEN="$GITHUB_TOKEN_ADMIN" git push origin vX.Y.Z
```
The env var is **`$GITHUB_TOKEN_ADMIN`** (40 chars). Never print it, never echo `${VAR:-...}`.

---

## 2. Code map (where to look for what)

| File | Lines | Role |
|---|---|---|
| `src/App.tsx` | 558 | Mounts the engine once, owns React-level UI state, `?autostart=1&mobile=1` handling, WebGL-independent overlays |
| `src/engine/gameEngine.ts` | 7585 | **The game.** Input listeners (`onKeyDown/onMouseDown/onMouseUp/onMouseMove`), player physics, save load, HUD snapshot emission, pointer lock, dispose |
| `src/engine/renderer.ts` | 705 | WebGLRenderer, EffectComposer, RenderPass, **GTAO**, adaptive quality, composer targets/DepthTexture |
| `src/engine/cityBuilder.ts` | 4766 | City geometry, materials, `damageBuilding()`, `freezeStaticMatrices()`, building registry (`buildingId`s) |
| `src/engine/cityChunker.ts` | 172 | Spatial chunk re-meshing (`CHUNK_SIZE = 384`), `activateBuildingDetail(id)` |
| `src/engine/renderUtils.ts` | 17 | `setCulledGroupVisible()` — freezes/restores matrix trees on visibility flips |
| `src/engine/livingWorld.ts` | 2561 | Traffic, peds, helis, ambient life |
| `src/engine/combatMissions.ts` | 2482 | Enemies, bosses, mission logic |
| `src/engine/cosmicSandbox.ts`, `planetaryWorld.ts`, `proceduralEarth.ts`, `oldTownDistrict.ts` | — | Space mode, planets, procedural Earth, Old Town |
| `src/engine/{rapierPhysics,destructionFx,craterSystem,textures,atmosphere,audio,villainRig,scratch,miniTasks}.ts` | — | Physics, FX, craters, materials, sky, sound, hero rig, shader sandbox, side quests |
| `src/components/GameHUD.tsx` | 2771 | **All HUD.** Desktop HUD, mobile controls + layout editor + wizard, alerts, toasts, power dock |
| `src/components/Modals.tsx` | 2370 | Settings/quality/missions/controls/waypoints/etc. |
| `src/game/worldMath.ts` | 3638 | Pure math: save load/sanitize, mobile HUD layout defaults, flight speed, physics helpers |
| `src/game/types.ts` | 587 | `SaveData`, `HudState`, quality/layout types |
| `src/game/physics.test.ts` | — | Pure-physics assertions (no npm `test` script; previous run: 25/25) |
| `src/index.css` | 322 | Tailwind import + `cel-*` classes: `.cel-mobile-btn`, `.cel-mobile-stick*`, `.cel-mobile-dpad*`, `.villain-panel`, `.cut-corner` |

Rendering pipeline / perf invariants are in §6 — **read those before touching renderer, city, or matrices.**

---

## 3. Symptom → where to look

| Symptom | Look here first |
|---|---|
| A HUD button does nothing / taps hit the world instead | `pointer-events` **is inherited** — check the control's computed `pointer-events` and its ancestor's. Probe with `document.elementFromPoint(cx, cy)` (§4). Container `[data-mobile-controls]` is `pointer-events-none`; controls must opt in. |
| A tap both fires an action *and* punches | Synthetic `mousedown` after `touchend` reaching `gameEngine.onMouseDown`. There is a `uiTouchShieldUntil` guard (§9); check it's still wired (`touchstart` capture listener + removal on dispose) |
| A button works on desktop but not on a phone | Real touch path: `touch-action`, `setPointerCapture`, synthetic mouse events, `hud.isDriving` disabling slots (laser/super/flight/heal/smash/tk/swing disable while driving) |
| HUD element overlaps another / hides behind controls | Layout slots live in `hud.mobileHudLayout` (`xPct`/`yPct`/`scale`), rendered via `slotStyle()` in `GameHUD.tsx`. Vitals/toasts flow in the top-left stack (§7) |
| Joystick/knob looks offset or blurry | `.cel-mobile-stick*` in `src/index.css`; idle knob is flex-centred, floating knob is absolute + `translate(-50%,-50%)` — the inline transform must match the positioning mode |
| Camera/collision/physics weirdness | `gameEngine` (fixed-step simulation), `rapierPhysics.ts`, `worldMath.ts` pure helpers |
| FPS collapse / stutter | §6 + `renderer.ts` quality ladder, per-frame allocations, instance culling, `scene.updateMatrixWorld()` call sites |
| Buildings won't break / break wrongly | `cityBuilder.damageBuilding()` → `cityChunker.activateBuildingDetail(id)` **before** damage; `gameEngine.damageDestructibleProp()` does the same for props |
| Space/planet/atmosphere issues | `cosmicSandbox.ts`, `planetaryWorld.ts`, `proceduralEarth.ts`, `atmosphere.ts` |
| Save not persisting / settings reset | `loadSaveData`/`sanitize*` in `worldMath.ts`, key `amazing_cel_villain_save_v1`; watch `mobilePerfMigration` |
| APK built but looks unchanged | CI builds `dist` fresh; make sure the asset is the new tag (`TheCelestialCel-<version>.apk`) and the install actually replaced the old package |

---

## 4. 🧪 Debug harness (proven, reuse it)

`scripts/probes/celestial_mobile_probe.py` — boots a Pixel-7-emulated Chromium (`is_mobile`, `has_touch`, 412×915), seeds the save to skip the wizard, then asserts **every** `[data-mobile-slot]` is hit-testable, records the real `elementFromPoint`, the stick/knob geometry, console errors, and screenshots.
`scripts/probes/celestial_vitals_probe.py` — four layout scenarios (default / 145% scale / stick moved to top-left / desktop) with rect-overlap assertions.

```bash
/home/henry/Documents/Projects/Python/venv/bin/python scripts/probes/celestial_mobile_probe.py \
  "http://127.0.0.1:3100/?autostart=1&mobile=1" before
# exit 0 = all 9 visible buttons tappable; exit 1 = something is stealing the taps
# (the dedicated Swing control was intentionally removed on 2026-12-14; airborne JUMP becomes SWING)
```
Screenshots land in `/tmp/opencode/cel-probe/`.

**Minimum Playwright snippet for any HUD bug** (copy-paste, adjust selectors):
```python
page.goto("http://127.0.0.1:3100/?autostart=1&mobile=1")
page.wait_for_selector("[data-mobile-slot]")
el = page.eval_on_selector('[data-mobile-slot="jump"]', """b => {
  const r = b.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width/2, r.top + r.height/2);
  return { pe: getComputedStyle(b).pointerEvents,
           hit: hit.tagName + '.' + (hit.className || ''),
           inside: hit.closest('[data-mobile-slot]')?.dataset.mobileSlot || null };
}""")
```
- **Skip the mobile calibration wizard** by seeding the save in `context.add_init_script`:
  `localStorage.setItem('amazing_cel_villain_save_v1', JSON.stringify({mobileWizardCompleted:true, mobileControlsMode:'on', mobilePerfMigration:2, quality:'low'}))`
- `page.locator(...).click(trial=True)` is the cleanest "can a thumb actually hit this" test.
- Headless WebGL works with `--use-gl=swiftshader --enable-unsafe-swiftshader` (slow but functional).
- One-shot smoke test (canvas mounts, no console errors): `CELESTIAL_HEADLESS=1 ./Launch_Playwright.sh` → expects exit 0.

---

## 5. Rules that save you (non-negotiable)

- **Measure, then claim.** No "fixed" without an exit code, a rect, or a console log.
- **Batch tool calls.** Henny is on metered data (~20 MB per round trip): read everything at once, think once, edit once.
- **No `pkill`/`pgrep -f` without the bracket trick** (`pkill -f 'probe[.]py'`) — the pattern matches its own shell and hangs the tool forever.
- **No `rm`.** Move deletions to `/home/henry/Documents/Projects/OpenCode/tmp/Trash`.
- **Use the venv Python:** `/home/henry/Documents/Projects/Python/venv/bin/python` (has Playwright + deps).
- **Version scheme** `YYM.DD.V` for builds; the APK line continues `v2612.13.x`.
- **Two-strike rule:** if an approach fails twice, change approach, don't retry harder.

---

## 6. ⚡ Performance invariants (do **not** undo)

Baseline **~3.5–5 FPS Ultra** → adaptive Ultra **21.5 FPS** (High 20.5) on an Intel HD 4600. The win is ~4–6× **with AO kept on** — do not "fix" perf by deleting AO or shadows.

1. **Chunked city** — `cityChunker.ts`, `CHUNK_SIZE = 384`; intact buildings baked into per-chunk material batches (~12 chunks / 144 materials / 427 meshes). `activateBuildingDetail(id)` evicts a damaged building back to its destructible hierarchy and rebuilds only that chunk. Temple `oldtown_mazu_temple` stays un-chunked (GLB swap).
2. **GTAO depth reuse** — composer targets own real `DepthTexture` (rt1 + rt2), `gtaoPass.setGBuffer(...)`, `renderGBuffer=false`: AO reuses the main-pass depth instead of re-rendering normals. Composer buffer swap is patched on `pass.render` each frame.
3. **Matrix freeze** — `scene.matrixWorldAutoUpdate = false`, `updateMatrixWorld()` **once per frame**; `cityBuilder.freezeStaticMatrices()`; `renderUtils.setCulledGroupVisible()` freezes/restores subtrees for vehicles/peds/helis/enemies.
4. **Per-instance frustum culling** only for static `InstancedMesh` with `castShadow === false` (shadow casters must stay unculled or off-screen objects stop shadowing the view). Instances + colors compacted per frame. Palms 559 → ~227 visible.
5. Never add per-frame allocation in `renderFrame()` / `stepSimulation()`; never call `updateMatrixWorld()` inside a pass.

Stretch ideas: `CHUNK_SIZE = 768`, low-sample GTAO path for weak GPUs.

---

## 7. 📱 Mobile HUD system

- **Layout model:** `MobileHudLayout { movementMode, globalScale, slots: Record<MobileButtonId, {xPct, yPct, scale}> }`. Defaults in `computeDefaultMobileHudLayout()` (`worldMath.ts`), clamping in `sanitizeMobileHudLayout()` (x 4–96, y 12–95, slot scale 0.65–1.5, global 0.65–1.45). Default movement mode: `joystick_unlocked`.
- **Rendering:** `slotStyle(id)` in `GameHUD.tsx` → `left/top %` + `translate(-50%,-50%) scale(...)`. Buttons are `position: fixed` inside a `pointer-events-none` full-screen container.
- **GUI scaling:** the `LAYOUT` editor (`hudLayoutEditorOpen`) has `ALL SCALE` 65–145 % + per-slot scale. The mobile vitals card also honours it via a clamped `zoom` (0.9–1.2).
- **Vitals placement:** desktop bottom-left; mobile **first in the top-left flex stack**, followed by status/notifications, so health/speed is always highest unless a notification takes over. If the stick is dragged into the top-left quadrant (`xPct < 52 && yPct < 48`) the card hops to the top-right and collapses to compact. Mobile health value is forced onto its own line. All of it is `renderCelVitals(variant)` in `GameHUD.tsx`.
- **Icons:** `public/assets/mobile/controls.svg`, 15 `<symbol id="icon-*">`; use `<use href="/assets/mobile/controls.svg#icon-laser" />`; add a symbol then reference it via `CelMobileActionButton`.
- **Save:** key `amazing_cel_villain_save_v1`; migration marker `mobilePerfMigration` (currently `3`). **Bump it whenever you change layout defaults**, otherwise existing installs keep the old arrangement.
- **Current defaults (v3):** unlocked stick spawns at the initial left-side touch and stays anchored; `freeJoystick` follow defaults off. LOCK is bottom-left, LASER is above ACT, ACT is top-right beside LAYOUT. The dedicated Swing control is gone; only airborne JUMP shows SWING. DOWN is context-only (flight/vehicle/space).

---

## 8. 📦 Build & release

Current: **`v2612.14.0`** · `versionCode 2612131` · `versionName "2612.13.1"` · `applicationId "HenryJayZ.Celgames.The_Celestial_Cel"`.
⚠️ Hyphens are illegal in `applicationId` (aapt fails) — keep the underscores.

**Bump for the next build — all six spots:**
1. `package.json` `version`
2. `package-lock.json` (2 occurrences, usually via `npm version` or the same sed)
3. `android/app/build.gradle` `versionCode` + `versionName`
4. `scripts/build-apk.sh` APK filename (2 lines)
5. `.github/workflows/release-apk.yml` asset paths (2 lines)

Then: rsync → commit → `GH_TOKEN=... git push` → `git tag vX.Y.Z` → `GH_TOKEN=... git push origin vX.Y.Z`.
CI (`release-apk.yml`, `on: push tags v*.*.*`) builds the APK and attaches it to the Release. Assets:
`.../releases/download/vX.Y.Z/TheCelestialCel-X.Y.Z.apk` + `.../TheCelestialCel-offline.apk`.

**Known CI quirk:** the all-in-one `Build & Release Offline Binaries (APK, EXE, AppImage)` workflow has an "auto-commit the offline APK back to main" step that fails on **tag** builds (`fatal: You are not currently on a branch`, exit 128) — that job reports failure even though the dedicated `Release Offline Android APK` workflow succeeds and publishes both APKs. Fix when convenient: gate that commit step with `if: github.ref_type == 'branch'`.

---

## 9. ✅ Already fixed — do not re-open

- **Dead mobile buttons + phantom punch (v2612.13.1).** Root cause: `pointer-events` is inherited, so children of the `pointer-events-none` HUD container were unhittable and taps fell through to the look zone → synthetic `mousedown` → melee. Fixed by `pointer-events: auto` on `.cel-mobile-btn` and a 650 ms `uiTouchShieldUntil` guard in `gameEngine.onMouseDown` for any touch starting on `[data-ui-interactive="true"]`. Verified 0/11 → 11/11 tappable in dev **and** the production bundle.
- **Ugly joystick + off-centre knob (v2612.13.1).** Minimal flat stick/d-pad in `index.css`; the idle knob kept the floating `-50%` offset while flex-positioned, sitting 59 px outside the base — now centred (0,0).
- **Vitals hidden behind the joystick (v2612.13.1).** Moved into the mobile top-left stack, info text flows beneath, scales with `ALL SCALE`, top-right fallback when the stick claims the corner.

If a symptom looks like one of these, it's a **regression in the fix**, not the original bug — check the listed file/guard first.

---

## 10. Nice-to-haves (not bugs)

- `CHUNK_SIZE 768` experiment (fewer draw calls).
- Low-sample GTAO path for very weak GPUs (keep AO).
- Fix the tag-build CI quirk in §8.
- On-device pass of the new mobile HUD (buttons, stick feel, vitals while moving) — emulation proves hit-testing, thumbs prove ergonomics.

---

## 11. ✅ 2026-12-14 feature batch (verified)

Full item-by-item tracker: `IMPLEMENTATION_TODO_2026-12-14.md`.

**Verified commands:** `npx tsc --noEmit`; `npx tsx src/game/physics.test.ts` (**25/25**); `npm run build`; mobile probe (**9/9 tappable**, zero page/console errors); vitals probe (**all 4 scenarios pass**); headless smoke; browser cosmic/settings/interaction integration checks.

**Highlights:** Super-Alt now costs 7 CC/250 ms; crosshair-first lock; simultaneous joystick+actions; tap-parry/hold-heal; star-orbit release physics; 9-control mobile default; context DOWN; three-mode Smash; unlocked-spawn/free-off stick; separated settings tabs + safe scrollbar + GUI Size + secret console + unlimited/edit CC; camera HUD shortcut; FOV 22–144 / density 0%; responsive top-left notices; map zoom/icons; gas-giant bright cores + no landing; inner-view rings; shared auroras + Earth wind; cloud-veil entry/exit; staged planet explosions; brighter distant stars.

**Known limitations:** entry/exit is a camera/cloud veil around the atomic world swap (not continuous volumetric cloud flight); explosion layers are real-time stylised, not offline volumetric renders; gas giants intentionally have no solid landing.

---

## 12. ✅ 2026-12-14 second polish pass

- Display settings now own orbit lines + celestial names.
- Crater gray-cap bug fixed by clipping the island base and intersection slabs, and correcting the crater profile to steep walls/flat floor.
- Super-Alt = **77 CC / 177 ms**.
- Compressed NASA-inspired scale (Sun 2432 / Jupiter 1288 / Earth 378 / Moon 89.6; orbit scale ×2.1). Rings/belts scaled.
- Gas giants are enterable cloud worlds (no ground): cloud shell, bright core, and a tilted interior ring-sky for ringed giants such as Saturn.
- Distant stars get a camera-offset white-hot glow; near-star heat shimmer/haze increased.
- Sun god rays/lens circles with terrain/building occlusion across space, planets, Procedural Earth, and Horizon City.
- Black holes: thin white/gold photon ring, purple-orange accretion glow, jets; depth-tested against terrain.
- Deep space darkened to near-black; Milky Way/dust/environment lighting reduced.
- Multistage planet explosions: molten Voronoi fracture shell, pre-rendered fireball layers, flash, rings, debris.
- Blast waves transfer real radial impulses to neighbouring bodies. Solar blast test: Earth ≈6524 u/s, Jupiter ≈1359 u/s, both detached.
- Title Quit button + `CelNative.quitApp` bridge.
- CTRL in flight charges a wall-clock warp boost that decays to normal speed.
- HUD freeze fixed via immediate key-transition emission + independent 20 Hz pulse.
- New default keys: `Backquote` flight, `Q` parry, `Z` TK, `F` interact, `Ctrl` dodge, `MMB` lock, `E` laser, `2` smash, `3` thorns, `X` warp.

**Verification:** TSC clean; 25/25 tests; production build; mobile probe 9/9; settings/Display checks; HUD pulse + warp resume; crater/black-hole/Saturn-ring HD screenshots; no page errors.

---

## 13. ✅ 2026-12-14 endgame pass — Reality / Edge / Total Creation

- **REALITY** (`R`) — `(10^10^100)!`: space-wide celestial obliteration, city-wide hostile/tower erasure, 40 HP vs the Being. Long cooldown, white reality-flash overlay.
- Defeating Singularity sets `cosmicAscended`, grants the worthy banner + **THE EDGE OF THE UNIVERSE** waypoint, and unlocks 18× superluminal cosmic flight (`> c^(!^!^!googolplex)`).
- **The Edge of the Universe** arena: colossal Being on a throne, visible light strands, captive worlds, 9×-Cel hands. HP 100 (Normal) / 1,000 (Insane) = 10× / 100× Cel's primary hit.
- Being attacks: homing black-hole throws (game over), thrown worlds, gravity waves. Verified in simulation.
- Telekinesis can seize black holes. Phoenix A*/TON 618 + another black hole → violent **white hole**; warping into it launches Cel to the Edge.
- Defeat cutscene absorbs the Being and pulls the camera outside creation to a mega **THE CELESTIAL CEL** holding the universe in her hand.
- **TOTAL CREATION** (`C`) wheel: Spawn Galaxy, Create Planet, Create Black Hole, Destroy Black Holes. Persisted.
- Alt / Super Beam now tears the universe: jagged paper-tear overlay with pure white behind and burnt edges.
- Gas giants are truly enterable cloud worlds: 0.62R interior transition, no ground, cloud bands, ring-sky and `INSIDE <name> CLOUDS · NO GROUND` badge.
- Supernovae now leave persistent matter: glowing core + expanding ejecta + dust remain ~170 s.
- Every celestial body fades in like a ghost; destroyed bodies dissolve over 0.75 s.

**Verification:** TSC clean; **26/26** tests; production build; edge arena/HUD/reality damage/Being defeat/creation wheel/white-hole warp/gas interior/mega-Cel/Alt-tear probes all pass with zero page errors. Screenshots: `edge-arena2.png`, `mega-cel4.png`, `creation-wheel.png`, `universe-tear.png`, `gas-interior3.png`, `supernova-remnant2.png`.
