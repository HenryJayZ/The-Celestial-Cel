# The Celestial Cel — 30-item implementation tracker

**Completed:** 2026-12-14  
**Status:** all items implemented; web/type/test/mobile/cosmic verification passed.

Legend: `[x]` implemented + verified · `[!]` known limitation documented

## Input, targeting, gameplay
- [x] 01. Super-Alt drains exactly 7 Cel Chaos per 250 ms (28/s), with fractional-carry tests.
- [x] 02. Removed the always-visible mobile Swing button; airborne JUMP remains the contextual SWING control.
- [x] 03. Lock prioritises the enemy/helicopter under the crosshair; existing scoring is fallback only.
- [x] 04. Mobile FLY/ACT/LOCK fire on pointer-down and remain usable while another thumb holds the joystick. Dual-touch verified.
- [x] 05. Renamed player-facing Cel Coins to Cel Chaos (internal save field unchanged for compatibility).
- [x] 08. Mobile Parry: short tap always parries, ≥240 ms hold heals. Release-time decision removes frame-timing loss.
- [x] 09. Zero-star officers/interceptors stand down; dying phase now explicitly neutralises non-mission street aggro.
- [x] 14. Partial fixed-stick deflection walks and cannot accidentally trigger gliding.
- [x] 15. Knob travel now allows its midpoint to reach the base rim.
- [x] 17. Mobile Smash is a three-mode control: tap uses current mode; hold cycles Smash → Spikes → Tendrils.
- [x] 18. Unlocked stick spawns wherever the left-side touch begins and stays there; free-follow is optional and defaults off.
- [x] 30. Moving/destroying a star releases direct and nested orbiting children with tangential escape velocity.

## Mobile/desktop HUD and settings
- [x] 06. Mobile vitality is first in the top-left stack and hops to top-right when the stick occupies that corner.
- [x] 07. Large prompts/notifications moved to responsive, word-wrapped top-left notices with separated stacking.
- [x] 16. Sneak renamed DOWN and hidden unless flying, driving, piloting, or in space.
- [x] 19. New defaults: LOCK bottom-left, LASER above ACT, all action buttons +5% right, ACT top-right beside LAYOUT.
- [x] 20. Settings split into Graphics, Display & HUD, World, Mobile & Touch, and Keybinds; visible safe scrollbar added.
- [x] 21. Traffic/citizen density minimum 0%; FOV range 22–144 (save clamp, runtime camera, and speed-expansion cap aligned).
- [x] 22. Mobile VITALITY value is on its own line below the heading.
- [x] 23. Added throttled glassy UI click cue through a central capture listener.
- [x] 24. Added GUI Size control, secret keyword unlock in World, unrestricted CC editor, and Unlimited Cel Chaos toggle.
- [x] 25. Portrait top-centre space navigation becomes a compact left-side menu instead of disappearing.
- [x] 26. Top-right settings shortcut replaced with immediate camera-perspective button; settings remain in pause/title.
- [x] 28. Added independent celestial-name visibility toggle beside orbit lines.
- [x] 29. Map taps cycle four zoom levels; high-resolution cached base map and distinct crisp vector blips/icons.

## Cosmic rendering and immersion
- [x] 10. Ringed planets expose double-sided inner-view rings; shared aurora curtains cover all worlds; Earth gets visible wind streaks.
- [x] 11. Enter/exit uses a cloud-veil camera trick around the atomic world swap, with transition labels and orbit-break/re-entry states.
- [x] 12. Gas giants are centrally non-landable; shell fades inside to reveal a brightly pulsing core, and physics no longer clamps at the shell.
- [x] 13. Shatter now layers a blinding flash, molten wireframe fracture shell, three shock rings, and expanded debris burst.
- [x] 27. Distant-star billboard scale/opacity was raised so far stars remain visibly luminous.

## Second polish pass (2026-12-14)
- [x] Moved orbit-line and celestial-name toggles out of Graphics and into **Display & HUD**.
- [x] Fixed the ground crater lid: the island base slab and junction material were not crater-clipped, leaving a gray non-deforming cap. Both now discard correctly, revealing the dark pit.
- [x] Super-Alt now drains **77 Cel Chaos every 177 ms**, with fractional-carry tests.
- [x] Applied a compressed NASA-inspired visual scale: Sun 2,432, Jupiter 1,288, Earth 378, Moon 89.6, wider orbital spacing and scaled rings/belts. True 1:1 scale would make worlds sub-pixel.
- [x] Enterable gas-giant interiors: massive cloud shell, glowing core, no solid landing, rings visible from the interior sky.
- [x] Saturn interior ring-sky illusion renders broad tilted rings across the cloud ceiling.
- [x] Distant stars now carry a white-hot far-glow billboard offset toward the camera, preventing bare-texture reading; heat shimmer/haze strengthened near stars.
- [x] Screen-space solar god rays + lens circles for space, planets, procedural Earth and Horizon City, with terrain/building occlusion.
- [x] Black-hole event horizons now have a thin white/gold photon ring, purple-orange outer glow and jet; depth-tested so they no longer render through mountains.
- [x] Deep-space sky darkened to near-black; Milky Way/dust/environment lighting heavily reduced so suns and black holes dominate.
- [x] Planet explosions upgraded with a Voronoi molten-fracture shader shell, pre-rendered fireball puffs, blinding flash, shock rings and debris.
- [x] Explosions physically push neighbouring bodies: Earth received ~6,524 units/s and Jupiter ~1,359 from a solar blast, both detached from orbit.
- [x] Added title-screen Quit SVG button with Android `CelNative.quitApp` bridge fallback.
- [x] Added CTRL hold-charge warp boost while flying; charge is wall-clock based, boost decays back to normal speed.
- [x] Fixed two-key HUD freeze with per-key immediate HUD emission plus an independent 20 Hz HUD pulse; verified speed label updates while W+D held.
- [x] New default controls: Backquote flight, Q parry, Z telekinesis, F interact/hijack, L-CTRL dodge, MMB lock-on, E laser, V camera, 2 smash, 3 thorns, X warp.

## Verification evidence
- [x] `npx tsc --noEmit` — exit 0.
- [x] `npx tsx src/game/physics.test.ts` — 25/25 pass.
- [x] `npm run build` — exit 0, production bundle generated.
- [x] `scripts/probes/celestial_mobile_probe.py` — 9/9 actionable controls, zero console/page errors.
- [x] `scripts/probes/celestial_vitals_probe.py` — all four scenarios pass.
- [x] `CELESTIAL_HEADLESS=1 ./Launch_Playwright.sh` — WebGL canvas mounts, smoke exit 0.
- [x] Browser cosmic integration — 8/8 gas giants non-landable with cores; 5/5 rings valid; star release velocity ~177; explosion node created; aurora/wind nodes present.
- [x] Browser settings/controls — 5 tabs, GUI size, FOV 22–144, density 0%, secret unlock, CC/unlimited editor, camera toggle, zero errors.
- [x] Browser interaction — map produced 4 unique zoom frames; Smash hold reached SPIKES; joystick + FLY worked simultaneously; portrait space HUD remained visible at left.
- [x] HUD freeze repro — speed label updated 28→34→40 while W+D were held; emit counter advanced continuously.
- [x] Warp boost — 79.2% CTRL charge produced speed 230 and a 3.19 s decaying boost.
- [x] Crater screenshot — no gray cap; dark excavated pit visible under the player.
- [x] Black-hole screenshot — black shadow, thin white/gold photon ring and glowing accretion structure.
- [x] Saturn interior screenshot — broad ring bands across cloud sky; `[data-gas-ring-sky]` present.
- [x] Quit button — `data-quit-game` present with inline SVG and Quit/Close Game labels.
- [x] Final `npx tsc --noEmit`, 25/25 physics tests, and production `npm run build` pass after this pass.

## Honest limitations
- [!] Planet entry/exit is an immersive cloud-veil transition around an atomic scene swap, not a frame-by-frame continuous cloud-volume fly-through.
- [!] Explosions are stylised real-time effect layers (flash, fracture wireframe, rings, debris), not offline-quality volumetric simulation.
- [!] Gas giants intentionally cannot be landed on; their “surface view” is an interior cloud/core fly-through.

## Endgame pass — Reality, The Edge of the Universe & Total Creation (2026-12-14)
- [x] New **REALITY** power on `R`: `(10^10^100)!` unmake-everything ability. In space it shatters every celestial body and leaves supernova remnants; on Earth it erases hostiles/vehicles/towers in a city-wide radius; against the Being it deals 40 HP (the largest single hit).
- [x] Defeating Singularity now sets `cosmicAscended` + `beingEndUnlocked`, awards a huge HP/power jump, displays **“YOU HAVE BECOME WORTHY OF CHALLENGING THE BEING OF THE END”**, and spawns an **THE EDGE OF THE UNIVERSE** space waypoint.
- [x] Post-ascension flight is 18× normal cosmic speed and the HUD speedometer reads `> c^(!^!^!googolplex)`; the power line reads `googol^googolplex!googolplex`.
- [x] New Edge arena: colossal Being of the End on an enormous throne, visible energy strands connecting it to the throne/rift, captive worlds, crown/halo, 9×-Cel-wide hands.
- [x] Being HP is exactly 10 primary hits on Normal (100) and 100 on Insane (1,000). Verified Reality hit 100 → 60.
- [x] Being attack loop: homing thrown black holes (instant “trapped beyond time” game over), thrown planets, and expanding gravity waves. Browser sim verified a black-hole projectile ends the fight.
- [x] Telekinesis can now grab black holes. Slamming **Phoenix A\*** or **TON 618** into another black hole forges a violent **white hole**; warping (`X`) into it launches Cel to the Edge.
- [x] Defeat cutscene (`being_ending`) absorbs the Being, pulls the camera beyond the last star, and reveals a mega **THE CELESTIAL CEL** holding the entire universe in her hand.
- [x] **TOTAL CREATION** unlocked and persisted: `C` opens a four-action wheel — Spawn Galaxy, Create Planet, Create Black Hole, Destroy Black Holes — all functional in the cosmos.
- [x] Alt / Super Beam now visibly tears the fabric of the universe: jagged paper-tear overlay with pure white light behind it and burnt paper edges.
- [x] Gas giants are genuinely enterable: crossing the outer radius transitions into the cloud deck at 0.62R with **no solid ground**, ring-sky arcs, smaller warm core and cloud bands. HUD badge: `INSIDE <name> CLOUDS · NO GROUND`.
- [x] Destroyed stars no longer delete matter: persistent supernova remnants (core, expanding ejecta, debris cloud) remain for ~170 s.
- [x] All celestial bodies now materialize with a ghost fade-in; destroyed bodies dissolve over 0.75 s instead of popping out.

### Endgame verification
- [x] `npx tsc --noEmit` clean; **26/26** physics tests pass (new endgame test covers HP scaling, hit ordering, white-hole forging, speed label, wheel cycle and save migration).
- [x] `npm run build` exit 0.
- [x] Edge arena probe: `edgeArenaActive=true`, boss `100/100`, edge HUD + boss bar + Reality button present, zero page errors.
- [x] Reality probe: boss HP `100 → 60`; `[data-reality-flash]` present.
- [x] Being defeat probe: cutscene variant `being_ending`, then `totalCreationUnlocked=true`, creation button + Celestial Cel badge present.
- [x] Mega Cel probe: `mega_cel_ascension` visible at scale 0.886 with camera pulled outside the arena; screenshot `/tmp/opencode/mega-cel4.png`.
- [x] White-hole probe: `whiteHoleActive=true`, warp launched into the Edge arena.
- [x] Creation wheel probe: wheel opens, casting closes it; all four creation actions accepted with zero errors.
- [x] Alt tear probe: `[data-universe-tear]` present while Super Beam charges after ascension.
- [x] Gas interior probe: `[data-gas-interior]` present and cloud-deck screenshot captured.
- [x] Reveal probe: new world `reveal 0 → 1` after 12 update steps.
- [x] Being attack probe returned `gameOver=true` with the singularity-trapped message.
