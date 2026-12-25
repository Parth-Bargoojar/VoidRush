# ⚡ TURBINE RUSH — Endless Flight

> **High-speed, desktop browser-based first-person 3D obstacle runner built with React, Three.js, and Web Audio API.**

![TURBINE RUSH Flight Screenshot](artifacts/browser-qa/02-mid-flight.png)

---

## 🚀 Overview

**TURBINE RUSH** is an arcade-style, first-person 3D endless flight game. Carried continuously forward through an infinite, procedurally generated armoured tunnel, players dodge incoming solid geometry at extreme speeds using responsive **WASD** steering controls.

- **Zero External Assets:** 100% generated in code (procedural geometry, dynamic lighting, Web Audio synthesis).
- **Instant Loading:** Sub-second boot time with offline capability.
- **Fair & Deterministic:** Every obstacle generation is mathematically verified reachable before being committed to the tunnel.

---

## ✨ Features

- 🎮 **Intuitive Arcade Controls:** WASD / Arrow key steering with smooth inertial response, positional camera lag, and dynamic turn roll.
- 📱 **Plays on Phones & Tablets:** Steer with an analog joystick that appears under either thumb, or by tilting the device. Both are tuned to play well with no setup, tilt centres itself on your grip, and sensitivity, dead zone and inversion are adjustable. With vibration feedback, a safe-area-aware HUD, and a fullscreen / installable web-app mode. Plays in landscape.
- 🌀 **Breathing Round Tunnel:** A riveted steel hull with ribs, pipes, light rings and machinery that slowly swells and settles like it is breathing. The wall only ever breathes outward, so it never touches the space you fly in (and it holds still if your device asks for reduced motion).
- 🚧 **12 Distinct Obstacles:**
  - **Static Gate**, **Ring** & **Bullseye:** pick your line and hold it
  - **Fan:** straight spinning blades; time the gap between them
  - **Moving Gate** & **Rotating Ring:** the opening slides or circles, so you track it
  - **Feint Gate:** two identical holes; a shutter closes the decoy early enough to switch
  - **Split Gate:** a safe hole beside a narrow thread slot that pays a **THREADED** bonus
  - **Iris:** four leaves breathe the hole open and shut on independent axes
  - **Pendulum:** a heavy bob swings across a wide window; take the half it has left
  - **Serpent:** a long tube whose bore drifts sideways, so you steer while inside it
  - **Multi-Layer Combination Obstacles**
- 🧪 **Inspect any archetype in development:** run `npm run dev` and open `/?archetype=SERPENT` (any type name) to make every obstacle that archetype. Ignored in production builds.
- ⚡ **Combo & Near-Miss Mechanics:** Precision reward system with proximity-based near-miss detection (+250 to +1,000 pts) and combo multipliers.
- ❤️ **One Revive per Run:** Crash after 10 seconds or more and you can carry on once, keeping your score and speed.
- 🔋 **Energy & Unlocks:** Steer for the green energy cells: they are pulled in, burst and fly to your counter. The big cores sit close to an obstacle's edge, and every fifth catch sets off a surge that pays extra. Spend energy in the Shop on 4 extra tunnel themes and 4 light-streak styles, which can be tried on before buying. Looks only, never an advantage.
- 🛡️ **Power-Ups:** Fly through a round badge to use it. The shield takes one crash and smashes the obstacle, the magnet pulls in all the energy ahead at double value for 10 seconds, and slow motion slows the tunnel but not your steering for 5 seconds.
- 🎯 **Missions:** Three goals a day, and three new ones at midnight, finished or not. Each kind gets harder and pays more every time you complete it.
- 📅 **Daily Challenge:** One course a day, the same for everyone, with a big streak on the start screen that raises the reward for each day in a row.
- 💡 **Realistic Lighting:** Worn paint, bare steel and glowing edges lit by the tunnel's own lamps, with reflections, HDR bloom, filmic tone mapping and real anti-aliasing. Quality steps down by itself if a device's graphics card can't keep up.
- 🎨 **Dynamic Visual Palettes:** Seamless color transitions across 4 difficulty tiers: *Intro* (Deep Navy & Amber), *Build* (Cyan & Crimson), *Intense* (Magenta & Violet), and *Overload* (Red Warning).
- 🔊 **Four-Theme Soundtrack:** Four original electronic themes, a new one every run. The beat gets faster and new instruments join as you speed up. All music and sound effects are synthesised live with the browser's Web Audio API.
- 💾 **Local Progress & Settings:** Best scores, maximum combos, graphics quality, and sensitivity options stored persistently in browser storage.

---

## 🛠️ Tech Stack

- **Language:** [TypeScript](https://www.typescriptlang.org/) (Strict Mode)
- **Frontend Framework:** [React 18](https://react.dev/)
- **3D Graphics Engine:** [Three.js](https://threejs.org/) (WebGL)
- **Build Tooling:** [Vite](https://vitejs.dev/)
- **Audio Engine:** Native Web Audio API
- **Testing Suite:** [Vitest](https://vitest.dev/) (459 unit & integration tests), plus Playwright desktop and mobile browser passes
- **Deployment:** [Vercel](https://vercel.com/) static hosting

---

## 🕹️ Controls

| Key | Action |
| --- | --- |
| `W` / `Up Arrow` | Steer Up |
| `S` / `Down Arrow` | Steer Down |
| `A` / `Left Arrow` | Steer Left |
| `D` / `Right Arrow` | Steer Right |
| `P` | Pause / Resume Game |
| `ESC` | Pause / Resume Game · Close Settings & Credits |

### Tilt (phones & tablets)

| Motion | Action |
| --- | --- |
| Lower the right / left edge | Steer right / left |
| Tip the top edge away / pull it back | Climb / dive (flip with *Invert vertical*) |
| Hold at your normal angle | Fly straight |
| Tap the ❚❚ button (top right) | Pause |

Turn tilt on under **Settings → Controls → Control mode: Tilt**. Before the first tilt run the game asks you to hold your device the way you like to play and takes about a second to measure it; that becomes "straight ahead". After that it centres itself: every start and resume takes your current grip as neutral, and it follows a grip that slowly sags during a run. On iPhone and iPad, Safari asks for motion access when you choose Tilt or tap **Play** — nothing is requested on page load. If access is denied or the device has no motion sensor, the on-screen joystick takes over automatically.

Settings has a live preview dial, so you can feel a change to tilt sensitivity or dead zone before flying with it. You can also invert either axis, and recalibrate by hand (also available from the pause menu). Turning the device between orientations mid-run pauses it; tilt recalibrates when you resume. The neutral position is never saved, because how you hold the device changes between sessions.

### Touch joystick

| Gesture | Action |
| --- | --- |
| Touch & drag anywhere | Steer — the joystick appears under whichever thumb you use. Push further to fly faster. |

On phones and tablets TURBINE RUSH plays in landscape only. Held upright, a *Turn your phone sideways* screen replaces the menu, and a run in progress pauses until the device is turned back. Where the browser allows it (Chrome on Android), a button on that screen switches to landscape in one tap. Tapping **Play** goes fullscreen and locks the screen to landscape where possible, so tilting the phone mid-run cannot flip the view.

The joystick is the default on phones and tablets. It is analog: a half-pushed stick steers at half speed, which makes threading narrow gaps easier on glass. The *dynamic* stick starts centred exactly where your thumb lands, anywhere on the screen, and trails behind a thumb that slides well past its rim so reversing is always quick. The *fixed* stick stays in its corner. Under **Settings → Controls** you can switch between the two, limit steering to the left or right hand, change its sensitivity and size, turn vibration on or off, or force the joystick on or off (it shows automatically once you touch the screen, unless tilt is steering).

---

## 💻 Getting Started Locally

### Prerequisites
- **Node.js**: v18.0.0 or higher
- **npm**: v9.0.0 or higher

### Installation & Run

1. **Clone the repository:**
   ```bash
   git clone https://github.com/Parth-Bargoojar/TurbineRush.git
   cd TurbineRush
   ```

2. **Install dependencies:**
   ```bash
   npm install
   ```

3. **Start the local dev server:**
   ```bash
   npm run dev
   ```
   Open your browser at `http://localhost:5173`.

4. **Run tests:**
   ```bash
   npm run test
   npm run e2e          # desktop browser pass (builds first)
   npm run e2e:mobile   # emulated phone: tilt, permission, calibration, fallbacks
   npm run e2e:crazygames  # the CrazyGames build, embedded in another page
   npm run e2e:progress    # energy, daily missions, the shop and the streak
   ```

5. **Build for production:**
   ```bash
   npm run build
   ```

---

## 🌐 Deploying to Vercel

TURBINE RUSH is pre-configured for one-click Vercel deployment via `vercel.json`:

1. Push your code to GitHub.
2. Import the repository into [Vercel](https://vercel.com).
3. Vercel automatically detects Vite and deploys your live game link.

---

## 🎮 Building for CrazyGames

```bash
npm run build:crazygames
```

Upload the contents of `dist-crazygames/`. It is the same game without the website's extras: no fullscreen buttons (CrazyGames provides its own), no install or update prompts, no service worker, icons or share images. The CrazyGames SDK is not included yet; it is optional for Basic Launch and required for Full Launch.

---

## 📄 License

Distributed under the MIT License. See `LICENSE` for details.
