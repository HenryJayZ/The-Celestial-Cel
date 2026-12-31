<div align="center">
  <img src="https://raw.githubusercontent.com/HenryJayZ/The-Celestial-Cel/main/docs/media/banner.webp" alt="The Celestial Cel" width="100%" />
  <h1>The Celestial Cel · v__VERSION__</h1>
  <p><b>Build. Destroy. Ascend. Own the Cosmos.</b></p>
</div>

Welcome to the latest offline build of **The Celestial Cel** — an open-world 3D supervillain & cosmic sandbox.

## ⬇ Downloads

| Platform | File | Notes |
|---|---|---|
| 🤖 Android 6.0+ | `TheCelestialCel-__VERSION__-offline.apk` | Fullscreen, offline-ready, installable |
| 🪟 Windows x64 | `TheCelestialCel-__VERSION__-Portable.exe` | No install needed |
| 🐧 Linux x86_64 | `TheCelestialCel-__VERSION__-x86_64.AppImage` | `chmod +x` then run |

Also playable in the browser via the local/installable PWA build.

## 🚀 Highlights

- **Horizon City** — 5 districts, 55 conquests, destructible towers, vehicles, traffic panic and craters
- **Enterable cosmos** — original-size planets, 2× stars/black holes, gas giants, moons, rings, galaxies and black-hole hazards
- **Celestial forms** — Cel, Shadow, Dark and The Celestial Cel with unique auras and beam palettes
- **Powers** — Super Beam, Smash / Spikes / Tendrils, telekinesis, Reality, Total Creation wheel
- **Multiplayer** — LAN and free Online PvP via room codes
- **Snowplow Diorama** — cozy mountain-town island with plowable snow and living reveals
- **Procedural Earth** — rare settlements, instanced forests, coherent biomes and mountain fog
- **Mobile polish** — 44px+ touch targets, landscape-safe notices and the editable ghost button effect

## 📸 From the Game

<table>
  <tr>
    <td width="50%"><img src="https://raw.githubusercontent.com/HenryJayZ/The-Celestial-Cel/main/docs/media/city.webp" alt="Horizon City" width="100%" /></td>
    <td width="50%"><img src="https://raw.githubusercontent.com/HenryJayZ/The-Celestial-Cel/main/docs/media/space.webp" alt="Deep Space" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Horizon City</b></sub></td>
    <td align="center"><sub><b>Deep Space</b></sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="https://raw.githubusercontent.com/HenryJayZ/The-Celestial-Cel/main/docs/media/snow.webp" alt="Snowplow Diorama" width="100%" /></td>
    <td width="50%"><img src="https://raw.githubusercontent.com/HenryJayZ/The-Celestial-Cel/main/docs/media/title.webp" alt="Title Screen" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Snowplow Diorama</b></sub></td>
    <td align="center"><sub><b>Title Screen</b></sub></td>
  </tr>
</table>

<div align="center">
  <img src="https://raw.githubusercontent.com/HenryJayZ/The-Celestial-Cel/main/docs/media/mobile.webp" alt="Mobile gameplay" width="94%" />
  <br/><sub><b>Mobile-ready touch controls</b></sub>
</div>

## 🛠 What Changed in This Release

- **Visibility & occlusion culling overhaul:** screen-space HZB hides chunks, props, vehicles and pedestrians fully behind buildings; off-camera geometry is skipped
- **Ironport optimization:** 256m building chunks packed into Three.js BatchedMesh (one draw call per material), static props/vehicles merged — Ironport ~1,158 → ~512 draw calls and ~504k → ~277k triangles
- Dynamic space near-plane depth precision — far planets and orbit lines no longer shimmer
- Restored original planet sizes (only stars and black holes render 2×)
- Mobile 44px+ touch targets, edge clamping and short-landscape HUD fixes
- Slimmer APK (~10 MB with R8 + resource shrinking, unused archive stripped)
- Online multiplayer, Snowplow Diorama, procedural Earth overhaul, full form/power/UI/audio parity

**Full README & controls:** https://github.com/HenryJayZ/The-Celestial-Cel#readme
