# MEGA_HANDOFF.md — The Amazing Cel (AAA Overhaul Blueprint for Gemini Neon)

> **HANDOFF BRIEF FOR GEMINI NEON (MAX THINKING / DEEP EXECUTION):**
> The user (**Henny**) wants **The Amazing Cel** elevated from a rough early prototype into a **genuinely alive, juicy, bug-free, hyper-fun open-world superhero sandbox** inspired by:
> 1. **GTA 6 (Vice City / Leonida)** — bustling street life, diverse autonomous NPCs, realistic props, smooth wet reflections, multi-district map with real homes & nightlife, circular minimap radar, and living ambient city soundscape.
> 2. **Marvel's Spider-Man 2 (PS5)** — buttery traversal (Web Wings, Skyline Wind Tunnels, Slingshot Launch, Corner Tether, Parry vs Dodge, Symbiote/Violet Surge, mid-air style).
> 3. **Prototype 2 (Activision / Radical Entertainment)** — effortless parkour vaulting, vertical wall-runs & wall-jumps, charged super-jumps, Double Air-Dash, Whipfist & Tendril Blackhole, Ground-Spike Devastator, Bio-Armor, Lock-On Targeting, Consume, Vehicle & **Helicopter Hijacking**, and physics-based city destruction.
>
> **CRITICAL INSTRUCTION:** Take your time, execute cleanly module-by-module, and verify every visual, animation, audio, shader, and physics fix thoroughly. Do **not** cut corners, use placeholder mannequins, or leave stiff snaps.

---

## 1. Current Workspace State & File Inventory

Project folder: `C:\Users\Henry\Documents\Projects\The Amazing Cel`
Runtime stack: **Single standalone `index.html`** built from `src/*.js` + `template.html` + `styles.css` via `node build.mjs` (`Three.js r170.0` via pinned jsDelivr import map, WebGL2, custom GLSL, pure Web Audio API, `localStorage` saving).

### Active Build Pipeline (`build.mjs` -> `index.html`)
- `template.html` — HUD shell, pinned `three@0.170.0` import map, modals, mobile controls
- `styles.css` — Glassmorphic obsidian/purple/white UI styling
- `src/00_boot.js` — Config, `SaveSystem`, `Scratch` Zero-GC pool, math/error diagnostics
- `src/01_renderer.js` — WebGL2 renderer, PMREM IBL, `EffectComposer` (`SSAOPass`, `UnrealBloomPass`, `OutputPass`), 1st/3rd-person camera + Pointer Lock
- `src/02_pbr_textures.js` — Procedural canvas textures + 3x3 Sobel height-to-normal maps
- `src/03_atmosphere_ocean.js` — GLSL sky dome, ocean shader, rain shader, Dusk / Rain Night / Day presets
- `src/04_city_landmarks.js` — `SpatialHashGrid`, enterable/destructible furnished buildings, rigid-body building collapse, Harbor Bridge
- `src/05_living_world.js` — Vehicles, street/indoor NPCs, helicopters, particle pool, thrown cars
- `src/06_hero_rig.js` — Cel female heroine rig, Verlet cape, 1st-person gauntlets, pose state machine
- `src/07_physics_director.js` — 240Hz sub-stepped XPBD pendulum, swept wall collision, flight, parkour
- `src/08_combat_missions.js` — Melee, Tether, Bio-Slam, Devastator, 3 Missions & 3 Bosses
- `src/09_audio.js` — Web Audio synthesizer
- `src/10_hud_main.js` — Input bindings, HUD telemetry, Photo mode, RAF loop
- **Legacy Unused Files to Delete/Ignore:** `src/08_audio.js`, `src/09_hud_main.js` (leftovers from v1; not in `build.mjs`).

---

## 2. Exact Visual & Gameplay Bug Post-Mortem (Verified From User Screenshots)

Before writing new features, fix **every defect directly observed in live testing**:

1. **Noisy TV-Static Wet Asphalt (`src/02_pbr_textures.js`):**
   - *Cause:* `24,000` tiny `2x2` random high-contrast pixels in `buildAsphaltMaterial` paired with `normalScale(1.1, 1.1)` and Rain Night `roughness = 0.18` created intense specular micro-aliasing ("white confetti snow").
   - *Fix:* Replace high-frequency pixel noise with **multi-scale soft mipmapped Perlin/value gradients**, gentle normal strength (`0.25` in rain, `0.45` dry), smooth blurred puddle masks (`roughness 0.06` inside puddles, `0.78` on surrounding damp tarmac), and subtle anisotropic/world-space puddle shader reflections.
2. **Broken Pedestrian Legs & Ground-Sinking Knockdowns (`src/05_living_world.js`):**
   - *Cause:* `pedLegLMesh`/`pedLegRMesh` dark pants blended into dark pavement or disappeared/clipped when `stumbleTimer > 0` placed all 5 meshes at `p.pos.y + 0.28` with legs extending `-0.84` downward (`-0.56` underground!), leaving shoes poking through tiles and upper torsos floating.
   - *Fix:* Pivot full multi-joint NPC skeletons from `Y = 0` upwards (feet at `0.0`), separate torso/hips/thighs/calves/arms with lighter readable clothing palettes, and during Euphoria knockdowns rotate around hip/center at `Y >= 0.35` with strict ground floor clamp (`minY >= 0.04`).
3. **Disconnected Bridge Ramp & Flying Cars (`src/04_city_landmarks.js`, `src/05_living_world.js`):**
   - *Cause:* `rampN` / `rampS` had inverted/misaligned `rotation.x` relative to the bridge deck (`deckY = 30`), leaving a gap under the deck edge, and vehicles climbed `v.pos.y` while keeping `rotation.x = 0` (hovering horizontally in mid-air above the ramp!).
   - *Fix:* Construct exact continuous multi-segment ramp geometry (`ExtrudeGeometry` or exact trig endpoints connecting `(z = -230, y = 0)` seamlessly flush to `(z = -315, y = 30)` with solid concrete retaining walls, guardrails, and expansion joints), and compute exact vehicle **pitch (`rotation.x`)** from slope derivative `dy/dz`!
4. **Cape Clipping Through Cel's Body During Flight (`src/06_hero_rig.js`):**
   - *Cause:* During `fly_cruise`, Cel's torso rotates horizontal (`pitch ~ 1.38`), while the Verlet cape still pulls horizontally along `headingDir` and drops through her chest/pelvis.
   - *Fix:* Enforce a **3-sphere/capsule body collider constraint** (chest, pelvis, thighs) inside `_updatePhysicsCape()` every relaxation pass so cape vertices ALWAYS wrap smoothly OVER Cel's back and NEVER penetrate her torso/legs at any angle!
5. **HUD Overlap (`styles.css` + `template.html`):**
   - *Cause:* `#boss-hud` (`top: 62px`) overlapped `#hud-top`'s second row of buttons (`Dusk / Rain Night / Day`, `LOW / HIGH / ULTRA`).
   - *Fix:* Move `#boss-hud` cleanly to `top: 108px` (or auto-offset below `#hud-top.getBoundingClientRect().bottom + 8`), keep `#hud-top` single-row compact on desktop, and place the new **Circular GTA Minimap Radar** cleanly in the **top-right corner** (shifting score/controls cleanly so zero UI elements ever collide!).
6. **"Zero Audio" & Silent Dead World (`src/09_audio.js`, `src/10_hud_main.js`):**
   - *Cause:* No continuous ambient soundscape (no city traffic drone, no rain patter, no crowd ambience, no footsteps, no synth music pulse, no sonic boom, no cape/flight whoosh), AND audio stayed silent until first click without a clear interactive audio prompt.
   - *Fix:* Show a crisp non-blocking `"Click anywhere / Press any key to activate Full 3D Web Audio"` pulse pill until unlocked, and immediately start layered **ambient city traffic + wind + rain/thunder + footsteps + heroic synth bassline + combat/sonic boom SFX**!
7. **Stiff Animations, Missing Start/Middle/Stop & No Flashy Flight/Warp VFX (`src/06_hero_rig.js`, `src/07_physics_director.js`):**
   - *Fix:* Rebuild Cel's skeletal rig with **clavicles, upper/lower arms, wrists, pelvis, thighs, shins/knees, ankles/boots, spine, chest, neck, head**, proper curve easing (ease-in-out cubic/spring dampers instead of raw linear `damp`), **distinct animations for every transition**, plus **Prandtl-Glauert Sonic Boom Mach Cones**, **Teleport Warp Portals**, and **Bio-Energy Trails**!
8. **376 Draw Calls / 22 FPS (`src/01_renderer.js`, `src/04_city_landmarks.js`):**
   - *Fix:* Merge building structural columns/spandrels intelligently, limit `castShadow` to nearby corridors/hero/vehicles, optimize `UnrealBloomPass` & `SSAOPass` resolution, and lock to `< 110` draw calls at `55–60+ FPS`.

---

## 3. Research Synthesis: Target AAA Pillar Mechanics

### Pillar A: GTA 6 (World Life, Props, Radar, Multiple Cities)
- **4 Connected Cities/Districts** instead of 1 lonely grid:
  1. **Midtown Core (Central):** Skyscrapers, Obsidian Plaza, Amethyst Tech Hub, subway entrances, digital billboards.
  2. **Vice Neon Strip & Ocean Beach (East):** Art Deco pastel neon hotels, palm trees, boardwalk, beach umbrellas, sunbathers/crowds, glowing clubs reflecting in water.
  3. **Suburban Homes District (West):** Real enterable **2-story residential houses** with pitched roofs, front porches, driveways, garages, living rooms, sofas, TVs, kitchens, beds, backyards, fences!
  4. **Harbor Industrial Docks (South):** Suspension bridge, shipping cranes, stacked cargo containers, warehouses, Harbor Terminal Tower.
- **Dense Environmental Storytelling Props:** Bus shelters with waiting riders, taco/hot-dog carts with umbrellas, outdoor cafe tables with seated NPCs, newsstands, trash bags/dumpsters in alleys, traffic cones/construction barriers, digital glowing billboards, mailboxes, fire escapes, overhead festoon street lights.
- **Living Autonomous Crowds:** Couples walking side by side, people holding phones filming Cel, pedestrians carrying umbrellas during `Rain Night`, joggers, seated park/cafe patrons, window shoppers, and responsive panic/cheering crowds.

### Pillar B: Spider-Man 2 (PS5) (Cel Traversal & Suit Flair)
- **Web Wings:** Deploy sleek violet-translucent under-arm holographic wings during glide (`Hold Space` in air) with glowing wingtip vortices!
- **Skyline Wind Tunnels:** Visible swirling translucent air-stream tubes weaving between skyscrapers & over bridges that rocket Cel at `140+ MPH` when gliding through them!
- **Slingshot Launch:** Dedicated rooftop launch pads / dual-tether slingshot pulling Cel back with camera pull and catapulting her skyward!
- **Corner Tether (`Right-Click` near building edge):** Whip tightly 90 degrees around skyscraper corners without losing speed!
- **Blue Parry vs Red Dodge Combat Cues:** Enemies telegraph attacks with crisp colored flashes — timed `Block/Parry` (`Q` or `RMB` on ground) deflects & staggers; red flashes require Shadow-Step Warp Dodge!

### Pillar C: Prototype 2 (Raw Power, Targeting, Hijacking, Destruction)
- **Double-Jump Flight (`Double-Tap Space` OR `R`):** Minecraft-style instant double-jump into **Superman Flight**, plus `R` toggle anytime!
- **Prototype 2 Lock-On Targeting (`Tab` or `Middle Mouse` + Soft Auto-Reticle):** Crisp 3D diamond lock-on reticle on enemies, drones, helicopters, or vehicles — ALL attacks (`Melee`, `Tendrils`, `Astral Bolts`, `Vehicle Hurl`) obey **exact camera crosshair aim OR locked target**!
- **Auto-Parkour Vaulting:** Sprinting into parked cars, benches, hydrants, or low barriers smoothly vaults over them with a one-hand vault animation without losing speed!
- **Helicopter Riding & Hijacking (`G`):** Web-Zip / fly up to patrolling NYPD/News Helicopters and press `G` to grab on, rip open the door, **pilot the helicopter across all 4 cities** firing searchlights & twin plasma cannons, or leap off into a supersonic dive!

---

## 4. THE 125-STEP MASTER EXECUTION PLAN

Execute these 10 phases strictly in order. Test and run `node build.mjs` after every phase.

### Phase 1: Rendering, Smooth Wet Tarmac, HUD De-Overlap & Minimap Radar (Steps 1–14)
1. Delete legacy unused `src/08_audio.js` and `src/09_hud_main.js` so `src/` matches `build.mjs` cleanly.
2. Rewrite `buildAsphaltMaterial()` in `src/02_pbr_textures.js`: remove 24,000 raw `2x2` random dots; generate smooth blurred asphalt grain + subtle aggregate cracks + clean low-frequency puddle roughness masks (`0.08` inside puddles, `0.82` outside).
3. Lower asphalt `normalScale` dynamically by atmosphere (`0.22` in `Rain Night`, `0.55` in `Dusk/Day`) to completely eliminate grainy white specular confetti.
4. Add world-space puddle shimmer & neon reflection bounce onto `asphalt` material via `onBeforeCompile` shader tweak in `02_pbr_textures.js`.
5. Tune `UnrealBloomPass` (`threshold: 0.94`, `strength: 0.22` Dusk / `0.42` Rain Night) and `ACESFilmicToneMapping` exposure (`1.04`) for crisp contrast without washed-out buildings.
6. Optimize shadow casting: keep crisp `2048x2048` tight frustum `[-80..80]` on Cel + vehicles + nearby buildings, disable redundant `castShadow` on tiny interior furniture/props to drop draw calls `< 120` and hit `55–60 FPS`.
7. Fix `#boss-hud` positioning in `styles.css`: anchor cleanly at `top: 96px` below `#hud-top` (with `max-width: 420px`) so it never covers atmosphere or quality toggles.
8. Compact `#hud-top` layout into a clean single top-left + top-center strip, reserving the **top-right corner** exclusively for the **GTA-Style Circular Radar Minimap**.
9. Add `<canvas id="minimap-canvas" width="164" height="164">` inside `#hud-top` / top-right HUD in `template.html` with rotating dark-violet radar bezel + `N` north compass tick.
10. Implement `MinimapRenderer` in `src/10_hud_main.js` that rotates cleanly with `re.lookYaw`, rendering roads, 4 city district zones, green/blue/yellow dots for vehicles/cops, red dots for enemies/bosses, cyan triangles for helicopters, and gold objective waypoint arrows clamped cleanly to the radar rim!
11. Add an active **Crosshair Aim Dot + Lock-On Reticle (`#lock-reticle`)** in center/projected screen space so player always sees exact 3D attack aim direction.
12. Add a clean `"Click Viewport to Lock Cursor & Unlock Full 3D Audio"` dismissible status badge when audio or pointer lock isn't active yet.
13. Verify Photo Mode (`P`) hides minimap, crosshair, lock-on reticle, and all HUD layers cleanly.
14. Run `node build.mjs` and verify zero HUD overlaps and smooth asphalt look.

### Phase 2: 4 Connected Cities, Enterable Homes, Real Bridges & Skyline Wind Tunnels (Steps 15–30)
15. Expand `CITY_CFG` in `src/00_boot.js` into a **4-City Open World (`~1600m x 1400m` grid)**:
    - **Central:** Midtown Manhattan Skyscrapers (`X: -220..+220, Z: -260..+280`)
    - **East:** Vice Neon Strip & Ocean Beach Boardwalk (`X: +320..+640, Z: -260..+280`) connected by **East Causeway Bridge**
    - **West:** Oakwood Suburban Neighborhood (`X: -640..-320, Z: -260..+280`) connected by **West Arch Bridge**
    - **South:** Harbor Industrial Docks & Reactor Terminal (`X: -180..+180, Z: -540..-740`) connected by **South Suspension Bridge**
16. Fix **ALL Bridge Ramps (`South`, `East`, `West`)**: build true closed multi-segment prism/ramp meshes with exact endpoint math (`rampStartY = 0` -> `rampEndY = bridgeDeckY`), concrete support piers underneath, side guardrails, and zero gap between ramp top and bridge deck!
17. Store bridge slope descriptors in `city.roadSlopes[]` and expose `city.getRoadSurface(x, z)` returning `{ y, pitchX, pitchZ }` so cars, Cel, and pedestrians hug every ramp smoothly without floating!
18. Build **Suburban Homes Generator** in West City (`Oakwood`): 18 distinct **2-story enterable houses** with pitched shingle roofs, front porches, open front doors, furnished living rooms (sofas, rugs, TV stands), dining rooms, kitchens, upstairs bedrooms/beds, driveways, yards, and white picket fences!
19. Build **Vice Neon Strip & Ocean Beach** in East City: Art Deco pastel buildings (`coral`, `teal`, `violet`, `cream`) with glowing neon marquee frames, palm trees (`trunk + swaying palm frond crown`), sandy beach strip bordering shimmering ocean, beach umbrellas, lounge chairs, and boardwalk shops!
20. Build **Harbor Industrial Docks** in South City: cargo cranes, stacked colorful shipping containers (`InstancedMesh`), warehouses with open bay doors, and Harbor Terminal Tower.
21. Ensure **100% of buildings AND suburban homes across all 4 cities** have open doorways, destructible glass windows, stairs, full interior furniture, and indoor NPCs!
22. Upgrade building collapse physics (`damageBuilding`): add tumbling **3D rigid-body debris blocks (`InstancedMesh` pool of 200 concrete chunks)** that bounce & roll across streets during building collapses instead of only fading into a static dome!
23. Build **12 Skyline Wind Tunnels** (glowing translucent swirling violet/cyan ring streams curving above avenues and across all 3 bridges between the 4 cities) for Spider-Man 2 high-speed gliding!
24. Add **10 Rooftop Slingshot Launch Pads** (dual neon web pylons on iconic roofs) where pressing `Shift` anchors, pulls back, and rockets Cel across cities!
25. Add rich **GTA 6 Street Props (`InstancedMesh` batches):** bus stops with glass shelters, hot-dog/taco carts with umbrellas, sidewalk cafe tables + chairs, trash cans, newspaper boxes, glowing digital billboards, alleyway dumpsters, traffic cones, and streetlights casting warm ground pools!
26. Register glass bus shelters, cafe umbrellas, fences, hydrants, and crates as smashable destructibles!
27. Ensure `SpatialHashGrid` spans all 4 cities (`-750..+750`) with `$O(1)$` query speed.
28. Ensure outer perimeter has natural ocean & distant twinkling bridge/island lights so the 4-city archipelago feels huge.
29. Add fast **Zone Banner Popup** when crossing into Midtown, Vice Strip, Oakwood Suburbs, or Harbor Docks.
30. Run `node build.mjs` and verify all 4 cities, bridges, and wind tunnels compile cleanly.

### Phase 3: Detailed Sculpted Cars, Helicopter Riding & Realistic Multi-Joint Animated Humans (Steps 31–44)
31. Replace boxy 4-rectangle vehicles with **Smooth Sculpted Multi-Part Vehicles** (`ExtrudeGeometry` aerodynamic side-profile chassis for Sedans, Yellow Taxis, Sports Coupes, SUVs, NYPD Cruisers, City Buses, and Delivery Vans) with sloped windshields, wheel-well arches, bumpers, side mirrors, license plates, spinning 4-wheel rims/tires, glowing headlight cones, and brake lights!
32. Update vehicle physics so every car driving up/down the East, West, or South bridge ramps sets `rotation.x` / `rotation.z` from `city.getRoadSurface(x, z)` — **zero hovering cars**!
33. Make **NYPD Cruisers** respond dynamically with sirens & headlights when street chaos (`panicTimer > 0`) occurs nearby.
34. Add **Helicopter Hijacking & Piloting (`G` near any circling Helicopter)**: Cel latches onto helicopter skids, climbs into pilot seat, and controls full 3D helicopter flight (`WASD` pitch/roll/yaw, `Space` ascend, `Ctrl` descend, `LMB` twin cannon bolts, `G` jump out into skydiving/flight)!
35. Rebuild **Pedestrians & Indoor NPCs** from static 5-shape mannequins into **Articulated 9-Part Animated Humans** (`head`, `hair/hat`, `torso`, `upperArmL/R`, `forearmL/R`, `legL`, `legR`, `prop: phone/umbrella/bag`):
    - **Separate `InstancedMesh` pools** for readable light/varied denim/khaki/slack leg colors (never invisible against asphalt!), distinct jackets/dresses/shirts, skin tones, hair styles, and carried umbrellas during `Rain Night`!
36. Pivot NPC legs at hip (`Y = 0.86`) and forearms at shoulders/elbows so **walking strides, arm swings, phone holding, umbrella holding, bench sitting, and conversation gestures look genuinely human**!
37. Fix Euphoria Knockdown Physics (`stumbleTimer > 0`): elevate body pivot cleanly above `floorY + 0.35`, clamp every limb matrix `Y >= floorY + 0.05`, add realistic roll-on-ground & push-up recovery animation (`recovering` phase) before standing back up to flee!
38. Add **GTA 6 Crowd Behaviors:** paired friends walking & facing each other talking, crowds gathering in a circle filming Cel's boss fights on phones (`camera flashes!`), cafe patrons sitting at sidewalk tables, and indoor homeowners/workers reacting when Cel enters their house/office!
39. Populate all 4 cities (`240+` street/beach/suburb NPCs + `140+` indoor occupants + `160+` active vehicles + `90+` parked cars) with `15 Hz` distance LOD throttling (`> 200m`) for 60 FPS.
40. Ensure hitting/knocking over street props or brawling near crowds triggers realistic vocal gasps & fleeing waves.
41. Add **Interactive Street Vendors & Props:** bumping taco carts scatters umbrellas/boxes; smashing bus shelters shatters glass.
42. Verify zero floating cars on bridge ramps and zero legless/underground pedestrians visually.
43. Optimize human/vehicle `InstancedMesh` updates to single pre-allocated matrix write per frame (Zero-GC).
44. Run `node build.mjs` and test city life density.

### Phase 4: Badass Cel Suit Overhaul + Bug-Free Collision-Proof Cloth Cape (Steps 45–56)
45. Upgrade Cel's PBR textures (`buildCelSuitMaterials` in `src/02_pbr_textures.js`): rich obsidian-carbon tactical weave (`#130924`), electric royal-amethyst armor panels (`#7c3aed`), glowing plasma piping veins (`emissiveMap`), and sleek pearl-white titanium trim (`#f8f7ff`)!
46. Upgrade Cel's **3D Anatomy & Silhouette** (`src/06_hero_rig.js`):
    - Add sculpted **clavicle/shoulder pauldrons** (pearl-white w/ purple trim),
    - Add sculpted **armored corset ribs + glowing holographic diamond chest core**,
    - Add **sleek cowl hood OR flowing animated multi-segment ponytail** with smooth hair ribbons,
    - Upgrade **knee-high boots** with sculpted shin armor plates, ankle boosters, heel blades, and glowing magenta-violet sole thrusters!
47. Add **Spider-Man 2 Web Wings Mesh**: sleek translucent holographic violet-white wings attached between `chest` and `armL`/`armR` that unfold smoothly (`scale`/`opacity`) ONLY during `glide` and tuck cleanly away in all other states!
48. Add **Prototype 2 Bio-Armor Toggle / Surge Form**: when `Cel Surge` activates or during Devastator/Slam, glowing crystalline dark-purple armor accents flare across her gauntlets & shoulders!
49. **Fix Cape Body-Clipping Permanently:** Inside `_updatePhysicsCape()`, define 3 world-space repulsion spheres along Cel's spine, pelvis, and thighs (`radius = 0.28..0.34`); after every Verlet constraint pass, push any cape vertex inside a sphere cleanly outward along `(v - center).normalize() * radius`, AND align cape wind/back vector to Cel's **local body `-Z` axis** (`root.quaternion`) so during horizontal Superman flight, upside-down flips, and dives, the cape streams strictly BEHIND her back!
50. Double cape mesh resolution (`7 cols x 8 rows`) with metallic purple inner-trim shader glow for ultra-smooth cloth folds!
51. Upgrade **1st-Person Viewmodel Rig**: match her new detailed pearl-white/obsidian/purple armored gauntlets, glowing knuckle emitters, and visible boot tips if looking straight down (`lookPitch < -1.0`)!
52. Sync `fpGroup` animations cleanly with melee jabs, web shots, Tendril whips, Web-Wing spread, and Superman Flight forward fist!
53. Ensure switching `V` (`1st <-> 3rd Person`) toggles smoothly with zero camera pop or cape artifact.
54. Add **Dynamic Footstep Dust & Heel-Spark Emitters** attached to `legL.sole` / `legR.sole` world positions.
55. Verify zero self-clipping across idle, walk, sprint, climb, flip, glide, and flight.
56. Run `node build.mjs`.

### Phase 5: True Start-Middle-Stop Hierarchical Animation Engine (Steps 57–74)
57. Refactor `src/06_hero_rig.js` to use a **Full Multi-Joint Pose Keyframe Interpolator** with spring-damped smoothstep curves (`cubicEaseOut` / critically-damped springs) across ALL joints (`pelvis`, `spine`, `chest`, `neck`, `head`, `shoulderL/R`, `elbowL/R`, `wristL/R`, `hipL/R`, `kneeL/R`, `ankleL/R`).
58. Add **Ground Foot-Locking / Heel-to-Toe Ankle Roll** so walking never looks like moonwalking or stiff peg movement.
59. Implement **Idle Sub-States (`idle`, `idle_look_around`, `idle_weight_shift`)**: calm breathing, shifting weight between hips, subtle arm/head relax, turning head smoothly toward camera aim or passing cars!
60. Implement **`walk_start` (`0.22s`) -> `walk` (calm rhythmic loop) -> `walk_stop` (`0.24s`)**: smooth push-off lean, natural calm stride, and planted-foot deceleration settle!
61. Implement **`run_start` (`0.18s`) -> `run` (aggressive Prototype 2 sprint) -> `run_stop` (`0.32s` brake skid)**: explosive crouch launch -> high-knee sprint -> leaning-back heel-skid brake with boot dust!
62. Implement **`parkour_vault` (`0.28s`)**: automatic one-hand vault over parked cars, benches, hydrants, and fences when sprinting (`Shift`)!
63. Implement **`jump_crouch` (charge anticipation) -> `jump_launch` (`0.20s`) -> `air_rise` -> `air_apex` -> `fall` -> `fall_fast` -> `land_soft` / `land_heavy` / `roll`**:
    - Clear distinct falling animation (arms balancing overhead, staggered bent knees, rhythmic wind flutter, head looking down toward landing zone!).
    - Smooth landing absorption compression (`pelvis` dips + rebounds, arms catch balance).
64. Implement **`swing_shoot` (`0.16s`) -> `swing_down` -> `swing_up` -> `swing_release` -> `midair_trick`**: shooting arm tracks exact world-space anchor direction!
65. Implement **`wall_attach` (`0.14s`) -> `wall_run` (facing `-wallNormal` with crisp stride) -> `wall_jump` (`0.24s` kick-off)**!
66. Implement **`fly_takeoff` (`0.30s`) -> `fly_hover` -> `fly_cruise` (Superman pose) -> `fly_boost` (Mach supersonic streamlined!) -> `fly_land` (`0.26s`)**: smooth takeoff knee-tuck, upright float, horizontal fist-forward flight with banking turns, and vertical superhero touchdown!
67. Implement **`attack_1` (fast jab), `attack_2` (cross hook), `attack_3` (spinning roundhouse kick), `air_kick` (homing lunge), `parry_guard`, `tether_whip`, `slam_dive` -> `slam_impact`, `devastator_charge` -> `devastator_burst`, `consume_grab`**!
68. Implement **`dodge_warp` (`0.20s`)** sleek dash silhouette.
69. Add **Micro-Head/Spine Aim Blending**: in 3rd-person, Cel's head and upper chest subtly orient toward where the crosshair is aiming (`aimDir`) so she looks genuinely alive and self-aware!
70. Add **Velocity Turn Banking**: turning sharply while walking/sprinting/flying tilts Cel's pelvis & shoulders naturally into the turn.
71. Verify every single `start -> middle -> stop` transition plays without abrupt pops (`rate` tuned per transition).
72. Add debug state badge displaying clean readable transition names (`WALKING`, `BRAKING`, `FALLING`, `SUPERSONIC FLIGHT`, `GLIDING`, etc.).
73. Stress-test rapid input switching (`Walk -> Jump -> Fall -> Fly -> Slam -> Walk`) for zero gimbal lock / NaN angles.
74. Run `node build.mjs`.

### Phase 6: Double-Jump Minecraft Flight, Spider-Man 2 Traversal & Realistic Physics (Steps 75–88)
75. Add **Double-Tap `Space` Flight Toggle** in `src/10_hud_main.js` & `src/07_physics_director.js`: pressing `Space` twice within `280ms` seamlessly activates **Flight (`hero.flying = true`)** AND pressing `Space` twice again (or pressing `R` / landing hard) toggles it off — matching Minecraft creative flight while keeping `R` as an instant 1-key toggle too!
76. Keep **240Hz Sub-Stepped Physics (`FIXED_DT = 1/60`, `SUB_STEPS = 4`)** with real gravity (`20.6 m/s²`), quadratic aerodynamic drag (`-k * |v| * v`), ground friction/traction curves, and slope projection on ramps.
77. Enforce **Continuous Swept Minkowski Collision (`raycastHeroSweep`)** on every sub-step + rope wrap/line-of-sight clamping so **it is impossible to clip through walls while swinging, flying, or dashing**.
78. Add **Spider-Man 2 Web Wings (`Hold Space` while descending)** + boost integration when entering any **Skyline Wind Tunnel** (`+48 m/s` smooth tube acceleration!).
79. Add **Spider-Man 2 Corner Tether (`Right Click` near building corner)** swinging Cel smoothly 90° around tight skyscraper edges.
80. Add **Spider-Man 2 Slingshot Launch Pads** on signature rooftops (`Hold Shift` on pad to tension-pull backward and fire forward at `62 m/s`!).
81. Add **Prototype 2 Auto-Parkour Vault**: raycast waist-high obstacle (`< 1.6m` tall, e.g. car, bench, wall) while sprinting (`Shift`) to auto-vault cleanly over it!
82. Add **True Momentum Conservation**: landing from high speed into a `roll` or `sprint` carries horizontal speed smoothly instead of hard-resetting velocity to zero!
83. Ensure **Charged Super-Jump (`Hold Space` on ground)** renders an expanding glowing violet shockwave ring under Cel's boots proportional to charge level (`0..100%`) and cracks dust on launch!
84. Add **Double Air-Dash (`Shift` in air)** with directional aim along exact camera crosshair!
85. Add **Helicopter Ride / Skid-Grab Physics**: approaching a flying helicopter & pressing `G` transitions seamlessly into Helicopter Pilot state (`hero.drivingHeli`) with smooth rotor tilt physics & banking!
86. Ensure **Road Vehicle Driving Physics** supports smooth drift turning, ramp climbing, boosting (`Shift`), and slamming into street props/enemies!
87. Verify zero falling through floors, roofs, stairs, or bridges across all 4 cities.
88. Run `node build.mjs`.

### Phase 7: Flashy AAA VFX — Sonic Boom Mach Cone, Teleport Warp Rifts & Power Spectacles (Steps 89–100)
89. Build **Prandtl-Glauert Sonic Boom Vapor Cone (`Mach Cone`)** attached to Cel's shoulders/torso (`ConeGeometry` with custom Fresnel translucent animated GLSL shock-vapor shader) that **dramatically flares visible (`scale` pulses & ripples!) whenever breaking the sound barrier (`speed > 85 MPH` in Flight, Boost, or Dive!)**, accompanied by a crisp concentric **Mach Shockwave Ring** expanding backward into space!
90. Build **Shadow-Step Teleport / Blink Warp VFX**: pressing `B`/`Ctrl` (or `Shift` Air-Dash) spawns **two rotating glowing violet space-time warp rift portals** (one at origin, one at destination), **3 semi-transparent violet holographic afterimage silhouettes** trailing behind Cel, and a brief chromatic camera FOV kick!
91. Build **Wingtip & Boot Plasma Ribbon Trails** (dynamic `BufferGeometry` ribbon strips following both boots & both hands during Superman Flight, Web-Wing Gliding, and Air-Dashing)!
92. Upgrade **Tendril Blackhole (`1/E`)**: render **6–8 animated writhing 3D bezier/sine purple tendril tubes** whipping outward from Cel's chest/hands, wrapping enemies/props, and yanking them violently into a swirling purple singularity sphere!
93. Upgrade **Bio-Slam / Ground Slam (`2/Q`)**: layered expanding triple shockwave rings + vertical violet plasma pillar + radial pavement debris slabs flying outward!
94. Upgrade **Bio-Spike Devastator (`3/X` at 65+ Surge)**: temporary `0.5s` dramatic camera zoom-out + **24 jagged glowing dark-purple/white crystalline ground spikes** erupting cleanly along the street & shattering everything around!
95. Upgrade **Supersonic Building Smash**: hitting any building at Mach speed blasts a glowing **shockwave flash dome** at impact + sparks + concrete blocks!
96. Add **Parry Flash VFX**: timing a Parry triggers a crisp cyan-white shield dome burst & `0.25s` slow-mo counter window!
97. Add **Speed-Warp Vignette & Radial Mach Lines** on `#speedlines-canvas` scaling dynamically at supersonic speeds.
98. Add **Vehicle Exhaust Flames & Helicopter Rotor Downwash Dust** when hovering low over streets!
99. Pool ALL VFX meshes cleanly (Zero per-frame GPU geometry allocations) to keep frame times `< 16ms`.
100. Verify VFX visibility in both 3rd-Person and 1st-Person modes.

### Phase 8: Aim-Obeying Powers, Prototype 2 Lock-On Targeting & Bosses Across 4 Cities (Steps 101–112)
101. Implement **Prototype 2 Lock-On Targeting System** (`Tab` or `Middle Mouse` toggles hard lock; soft reticle tracks target closest to center crosshair inside `45m`):
     - Display `#lock-reticle` (animated spinning purple/gold diamond) around the locked enemy, drone, helicopter, vehicle, or boss weakspot!
102. Ensure **100% of Attacks & Powers Obey Camera Crosshair Aim OR Hard Lock-On Target**:
     - `Melee / Air Kick (LMB/F)`: lunges strictly along `aimDir` (or toward locked target).
     - `Astral Bolts (3/X)`: fires bolts strictly along `aimDir` ray toward where the crosshair is pointing, homing smoothly onto locked/aimed targets!
     - `Tendril Tether (1/E)`: shoots directly along `aimDir` ray (grabbing the enemy/car/drone/helicopter under your crosshair — or yanking a car/crate if aimed at one!).
     - `Vehicle Hurl (LMB/F while driving/holding)`: throws along exact 3D `aimDir` (into helicopters, bosses, or skyscrapers!).
103. Add **Spider-Man 2 Parry (`Right-Click` / `C` on ground)** vs **Dodge (`B`/`Ctrl`)**: enemies flash **Blue** (parryable -> staggers & grants Surge!) or **Red** (unblockable -> blink dodge!).
104. Expand Missions across the **4 Cities**:
     - **Mission 1 (Midtown):** Obsidian Plaza Breach -> **BOSS: TITAN BREAKER** (Shielded Mech).
     - **Mission 2 (Vice Strip):** Beach Boardwalk Drone & Sniper Ambush -> **BOSS: VALKYRIE HARPY** (Aerial Gunship).
     - **Mission 3 (Oakwood Suburbs):** Suburban Home Invasion & Convoy Siege -> **BOSS: APEX BEHEMOTH** (Bio-Armored Brute throwing cars — crack armor with Parry/Bio-Slam!).
     - **Mission 4 (Harbor Docks):** Harbor Terminal Reactor -> **BOSS: ECLIPSE VORTEX** (Gravity Shield Pylons!).
105. Add **Dynamic Random Events** across all 4 cities: armored truck chases, rooftop drone patrols, street gang ambushes, and crashing helicopters!
106. Verify **Consume (`G`)** animates Cel latching onto weakened enemies with glowing tendrils and restoring HP/Surge.
107. Verify **1st-Person Combat (`V`)** targets accurately from the center crosshair (`#fp-crosshair`).
108. Make mission objective beams & radar icons update seamlessly as player crosses bridges between the 4 cities.
109. Test all 4 bosses' unique mechanics end-to-end.
110. Verify mission victory rewards XP, Score, Skill Upgrades, and triggers auto-save.
111. Ensure Photo Mode freezes bosses/VFX cleanly for cinematic shots.
112. Run `node build.mjs`.

### Phase 9: Complete AAA Web Audio Engine & Living Soundscape (Steps 113–122)
113. Upgrade `src/09_audio.js` with guaranteed browser audio unlock on ANY first click, pointer, or keypress (`pointerdown`, `keydown`, `touchstart`), updating a visible HUD `"AUDIO ON"` / `"CLICK FOR AUDIO"` indicator so the user ALWAYS knows audio is active!
114. Synthesize **Continuous Ambient City Soundscape**: low distant urban traffic hum + occasional distant NYC police siren wail + crowd murmur that softens when indoors and fades to ocean waves near beaches/bridges!
115. Synthesize **Dynamic Weather Audio**: soft soothing rain patter & occasional distant low thunder rumbles when `Rain Night` is active!
116. Synthesize **Dynamic Footstep Foley**: crisp heel-toe taps synced accurately to `walk`, heavier rhythmic thuds on `run`, rapid wall taps on `wall_run`, and glass/marble/wood tonal variation depending on whether Cel is outdoors or inside a building/house!
117. Synthesize **Flight, Cape & Sonic Boom Audio**: smooth rushing turbine/wind whoosh during Superman Flight, rhythmic cloth cape snap at high speeds, and an **explosive supersonic Mach Boom double-crack + sub-bass shockwave** when crossing `85 MPH`!
118. Synthesize **Teleport Warp Rift SFX**: sci-fi phase-shift sweep + stereo crystalline chime when Blink Warping (`B`/`Ctrl`)!
119. Synthesize **Combat, Tendril, Slam, Parry & Shatter SFX**: punchy bass impact + bone crack on hits, slithering wet-crystalline whip crack on Tendrils, metallic bell ping on Parry, deep seismic bass drop on Devastator & Building Collapse!
120. Synthesize **Vehicle & Helicopter Audio**: smooth engine RPM hum pitch-shifted by car speed + authentic rhythmic helicopter blade chop-chop (`LFO`-modulated lowpass noise) when piloting a chopper!
121. Add an **Adaptive Background Heroic Synth Pulse** (subtle non-intrusive dark-violet cyberpunk bassline/pad that swells gently during Boss Battles & Supersonic Flight, toggleable via mute or dedicated Music slider in Settings!).
122. Verify Web Audio nodes reuse buffers cleanly with zero clipping (`DynamicsCompressorNode` on master output!).

### Phase 10: Custom Controls Remapper UI, Save Polish & Final QA Verification (Steps 123–128)
123. Create a **Keybinds & Settings Store (`Keybinds`)** saved in `localStorage` alongside Save Data (`walkFwd`, `walkBack`, `walkLeft`, `walkRight`, `sprint`, `jumpGlide`, `flyToggle`, `swing`, `attack`, `tether`, `nova`, `bolts`, `dodge`, `consumeHijack`, `firstPerson`, `lockOn`, `parry`, `photoMode`, `missions`, `saveGame`) + `Reset Defaults` button!
124. Add a **Controls Remapper Tab** inside the Help/Settings modal (`H` or gear icon): clicking any action button listens for the next key press or mouse button (`LMB/RMB/MMB`) and updates bindings & HUD hints live!
125. Verify `SaveSystem` (`localStorage`) persists: Keybinds, Hero Position across all 4 cities, Active Mission, Completed Bosses, Score/XP/Level, Skill Upgrades, Quality, Atmosphere, Audio/Music preferences.
126. Verify **Zero Dead Ends & Full Accessibility**: add clean Respawn-to-Nearest-City button, Mobile Touch layout adapted for custom powers & flight, and non-blocking error overlay.
127. Run `node build.mjs` to bundle all modules into standalone `index.html`, verify zero syntax errors and 100% matched DOM IDs.
128. Perform **Full Live Visual & Functional QA** (with `agent-tab-1` cleanly tested): verify `55–60 FPS`, zero console errors, smooth tarmac puddles (no confetti noise!), walking/falling/landing/Superman flight animations, Mach sonic boom cone, warp portals, lock-on aim, vehicle/helicopter hijacking, 4 cities + connected bridges + homes, audio playback, custom keybinds, and clean HUD radar without overlaps!

---

## 5. Non-Negotiable Quality Gates for Gemini Neon

Before finishing:
- [ ] **No TV-static roads** under Rain Night or Dusk.
- [ ] **No floating / legless pedestrians** and **no limbs clipping underground** during idle, walk, knockdown, crouch, or roll.
- [ ] **No disconnected bridge ramps** and **no horizontal floating cars** on sloped roads.
- [ ] **Cape never clips Cel's back/chest** in Superman Flight, Glide, or flips.
- [ ] **Top HUD & Boss Bar never overlap**; **Top-Right GTA Radar Minimap** works live.
- [ ] **Audio is rich, audible, and layered** (city ambience, footsteps, Mach boom, warp rift, combat, cars, helicopters, subtle music).
- [ ] **100% standalone `index.html`** built via `node build.mjs` with zero external assets.
