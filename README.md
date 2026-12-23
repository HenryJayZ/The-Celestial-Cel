<div align="center">
  <img src="docs/media/banner.webp" alt="The Celestial Cel — open-world sandbox" width="100%" />
</div>

# The Celestial Cel

**Build. Destroy. Ascend. Own the Cosmos.**

An open-world 3D supervillain & cosmic sandbox — tear through a destructible city, launch into a hand-built solar system, enter planets and gas giants, wield reality-bending powers, or plow snow in a cozy island diorama.

<p align="center">
  <a href="https://github.com/HenryJayZ/The-Celestial-Cel/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/HenryJayZ/The-Celestial-Cel?style=for-the-badge&color=ff244c&labelColor=120c1e" /></a>
  <img alt="Platforms" src="https://img.shields.io/badge/platforms-Web%20%7C%20Android%20%7C%20Windows%20%7C%20Linux-c084fc?style=for-the-badge&labelColor=120c1e" />
  <img alt="Engine" src="https://img.shields.io/badge/Three.js-WebGL2-38bdf8?style=for-the-badge&labelColor=120c1e" />
</p>

<p align="center">
  <a href="https://github.com/HenryJayZ/The-Celestial-Cel/releases/latest"><b>⬇ Download the latest release</b></a>
  · <a href="https://github.com/HenryJayZ/The-Celestial-Cel/releases/latest"><b>Android APK</b></a>
  · <a href="https://github.com/HenryJayZ/The-Celestial-Cel/releases/latest"><b>Windows EXE</b></a>
  · <a href="https://github.com/HenryJayZ/The-Celestial-Cel/releases/latest"><b>Linux AppImage</b></a>
</p>

---

## 📸 Gallery

<table>
  <tr>
    <td width="50%"><img src="docs/media/city.webp" alt="Horizon City gameplay" width="100%" /></td>
    <td width="50%"><img src="docs/media/space.webp" alt="Deep space exploration" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Horizon City</b> — 5 districts, 55 conquests, fully destructible towers</sub></td>
    <td align="center"><sub><b>Deep Space</b> — enterable planets, gas giants, black holes & warp waypoints</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/media/snow.webp" alt="Snowplow Diorama" width="100%" /></td>
    <td width="50%"><img src="docs/media/title.webp" alt="Title screen" width="100%" /></td>
  </tr>
  <tr>
    <td align="center"><sub><b>Snowplow Diorama</b> — cozy mountain town, lighthouse, boats, plowable snow</sub></td>
    <td align="center"><sub><b>Title Screen</b> — live 3D city backdrop, saves, multiplayer & settings</sub></td>
  </tr>
</table>

<div align="center">
  <img src="docs/media/mobile.webp" alt="Mobile landscape gameplay" width="94%" />
  <br/><sub><b>Android-ready touch controls</b> — joystick, 44px+ targets, ghost-effect buttons, 60fps-oriented adaptive rendering</sub>
</div>

---

## ✨ Features

- 🏙️ **Destructible open city** — 5 districts, enterable towers, drivable cars, helicopters, pedestrians, traffic panic, craters and rebuilding chaos.
- 🪐 **Living cosmos** — compressed solar system with sun, planets, moons, rings, asteroid/Kuiper belts, exoplanets, galaxies and black holes.
- 🌍 **Enter planets & gas giants** — land on solid worlds, fly through cloud-deck gas giant interiors, slice planets, shatter them, or restore everything.
- ⚡ **Celestial powers** — laser & charging Super Beam, Smash / Spikes / Tendrils, telekinesis, Reality unmake, Total Creation wheel.
- 🥀 **Four forms** — Cel, Shadow Cel, Dark Cel and The Celestial Cel, each with unique stats, auras and beam colours.
- 🧭 **55 conquests + 45-chapter villain arc** — missions, bosses, daily bounties, side quests, upgrades and Limit Breaks.
- 🌐 **Multiplayer** — LAN and free Online PvP (PeerJS/WebRTC room codes) from one **Multiplayer** button.
- 🚜 **Snowplow Diorama** — isometric cozy mountain-town island with a drivable snowplow and real-time tree, lighthouse and boat reveals.
- 🌲 **Procedural infinite Earth** — biome-continuous terrain, rare instanced settlements, real forests and mountain fog banks outside Horizon City.
- 📱 **Mobile-first** — customizable HUD layout, joystick/D-pad modes, editable ghost button effects, touch-safe 44px targets, adaptive resolution, no forced MSAA on phones.
- 📴 **Offline-ready PWA** — installable web build plus native Android APK, Windows Portable EXE and Linux AppImage.

---

## 🎮 Controls

| Desktop | Action |
|---|---|
| `WASD` | Move |
| Mouse | Look / aim |
| Hold `Space` | Super-jump / fly up |
| Hold `E` | Laser |
| Hold `Alt` | Super Beam (unlock after Shadow Cel) |
| `Backquote` | Toggle flight |
| `RMB` | Swing / melee |
| `F` | Interact / hijack / enter |
| `P` | Toggle deep space map/mode |
| `C` | Cycle Celestial form |
| `R` | Reality |
| `Esc` | Pause / back |

On mobile, controls appear automatically with a floating joystick, look-drag area and action buttons.

---

## 🚀 Run & Build

**Requirements:** Node.js 22+

```bash
npm ci
npm run dev       # local dev server
npm run build     # production PWA bundle in dist/
npm run preview   # preview production build
```

**LAN multiplayer server:**

```bash
npm run lan
```

**Android APK (needs Android SDK + JDK 21):**

```bash
bash scripts/build-apk.sh
```

The APK script builds the offline web bundle, syncs Capacitor, runs R8 + resource shrinking and copies a slim, fullscreen, installable APK to `apk/`.

**Desktop packages:**

```bash
npm run build:win     # Windows Portable EXE
npm run build:linux   # Linux x86_64 AppImage
```

---

## 🧱 Tech Stack

- **Three.js / WebGL2** renderer with adaptive resolution, shadows, bloom/post-processing and instanced city rendering
- **React 19 + TypeScript + Vite 8**
- **Capacitor 7** Android shell (immersive fullscreen)
- **Rapier** physics for buildings/vehicles
- **PeerJS / WebRTC + WebSocket LAN** for multiplayer
- **vite-plugin-pwa** offline service worker

---

## 📦 Releases

Every release ships the same offline-ready game for:

| Platform | Format |
|---|---|
| Android 6.0+ | `.apk` (ARM, fullscreen) |
| Windows | Portable `.exe` |
| Linux x86_64 | `.AppImage` |
| Web | Installable PWA / local dev build |

👉 **[Get the latest release](https://github.com/HenryJayZ/The-Celestial-Cel/releases/latest)**

---

<div align="center">
  <sub>Made for fun with AI · The Celestial Cel · v2612.23.1</sub>
</div>
