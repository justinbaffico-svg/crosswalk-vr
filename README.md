# Crosswalk VR

**[Play Live](https://crosswalk.baffico.me/)** · **[Project Page on baffico.me](https://baffico.me/projects/crosswalk/)** · **[MIT License](./LICENSE)**

A faithful browser rebuild of **Crosswalk VR** — originally built in Unity (2017) for Android & Google Cardboard as an M.S. Instructional Science & Technology capstone — unpacked from the original APK (`com.JustinBaffico.CrosswalkVR`) and reconstructed across **28 Three.js WebGL & mobile VR scenes** so anyone can play on desktop or mobile, with or without a headset.

![Crosswalk VR 3D street scene](public/previews/hero.webp)

| Cardboard Stereo VR | Creeper Escape Mode | Timed Head-Tracking Scan |
| :---: | :---: | :---: |
| ![Side-by-side Google Cardboard stereo VR view](public/previews/cardboard.webp) | ![Creeper Escape mode chasing down the city sidewalk](public/previews/creeper.webp) | ![Timed Left-Right-Left head scan HUD](public/previews/headtrack.webp) |

## 2017 CSUMB M.S. Capstone Research

Crosswalk VR began in Fall 2016 at **California State University, Monterey Bay** (M.S. Instructional Science & Technology) to evaluate whether self-directed mobile VR can measurably teach elementary students (ages 6–12) safe street-crossing habits.

| Metric | Outcome | Notes |
| --- | --- | --- |
| **Sample Size** | `n = 20` | Oakley, CA classroom & Maker Lab (ages 6–12) |
| **Mean Score Gain** | `19.2 → 21.65` (/25) | Paired two-sample *t*-test (`t = −4.85`, `df = 19`) |
| **Significance** | `p < 0.0001` | One-tail `p = 0.000056` learning improvement |
| **VR Comfort Rating** | `4.6 / 5` | Interest in crosswalk safety rose `2.0 → 3.6 / 5` |

Read the full 30-page paper: **[Crosswalk VR Capstone Report (PDF)](https://crosswalk.baffico.me/research/Crosswalk-VR-Capstone-Report.pdf)** (also stored in [`public/research/Crosswalk-VR-Capstone-Report.pdf`](./public/research/Crosswalk-VR-Capstone-Report.pdf)).

## Features & Game Modes

- **All 28 Original Scenes & 25 Gameplay Scenarios** extracted directly from the 2017 Unity APK (98 meshes, 36 textures, 78 materials, 7 audio clips, 6 fonts, and voxel cloud prefabs):
  - **Level 1 — Find the Crosswalks** (5 variants): Scan the intersection, aim the reticle at the zebra crosswalk, and click/tap to cross.
  - **Level 2 — Press Cross Button** (5 variants): Locate and activate the yellow crosswalk push-button.
  - **Level 3 — "Ok to Cross" Light** (5 variants): Watch the pedestrian crossing signal cycle between *Don't Walk* and *Walk* and cross on WALK.
  - **Level 4 — Look Left, Right, Left** (5 variants): Pure head-tracking check — scan Left → Right → Left within 3 seconds before stepping off the curb.
  - **Level 5 — Avoid Traffic** (5 variants): Track animated vehicles with spatialized engine audio, wait for a safe gap, and avoid stepping into oncoming traffic (complete with slow-motion alert & retry).
- **4 Playable Modes** (with best scores persisted in `localStorage`):
  - **Safety Training**: 5-skill selector with yellow/green ≥80% mastery cards.
  - **Arcade Mode**: Shuffled 25-scenario challenge (fixing the 2017 build's completion bug after puzzle 25).
  - **Full Exam**: Sequential 25-scenario summative assessment.
  - **Creeper Escape** *(Web Rebuild Exclusive)*: Auto-walk between progressively busier intersections while slow-moving blocky Creepers close in behind you — press the signal, wait for WALK, and check Left–Right–Left, or a **Creeper Car** ambushes you.
- **Headset-Free Head Tracking & Controls**:
  - **Mobile**: Native `DeviceOrientation` **gyroscope** look (including iOS 13+ permission prompt, recenter, and Hide-HUD immersive mode).
  - **Desktop**: Click-and-drag look, optional **Pointer Lock** (`L`), and Arrow/WASD keys.
- **Optional Google Cardboard VR Toggle**: Plays fullscreen in crisp single-eye 3D by default; tap **VR: Cardboard** (or press `V`) anytime to switch to synchronized side-by-side stereoscopic Cardboard rendering with dual reticles and split-view HUD.
- **Installable Mobile PWA**: Includes [`public/manifest.webmanifest`](./public/manifest.webmanifest) and service worker ([`public/sw.js`](./public/sw.js)) for fullscreen Add-to-Home-Screen installation on iOS Safari and Android Chrome with HTTPS gyroscope access.

## Architecture & Deployment

- **Stack**: Three.js (`^0.180`), TypeScript (`^5.9`), Vite (`^8.3`), Cloudflare Workers Static Assets (`wrangler.jsonc`).
- **Dual Entry Points**: [`vite.config.ts`](./vite.config.ts) uses `base: '/'` with two Vite entry points:
  - `index.html` — Showcase landing page, app previews, embedded Capstone Research PDF, and PWA install guide (`https://crosswalk.baffico.me/`).
  - `game/index.html` — Standalone Three.js WebGL & Cardboard VR game experience (`https://crosswalk.baffico.me/game/`).
- **Cloudflare Workers CI**: [`.github/workflows/deploy.yml`](./.github/workflows/deploy.yml) automatically type-checks, builds `dist/`, and deploys to `crosswalk.baffico.me` via `cloudflare/wrangler-action` on every push to `main`.

## Local Development

```bash
npm install
npm run dev      # Start local dev server (http://localhost:5178)
npm run check    # TypeScript type-check (tsc --noEmit)
npm run build    # Type-check & build production bundle to dist/
npm run preview  # Preview production build locally
```

## Unity APK Extraction & Archival Notes

The technical breakdown of the 2017 Unity build lives in [`docs/apk_analysis.md`](./docs/apk_analysis.md), reference screenshots from the original Pixel 2 build live in [`archive/captures/`](./archive/captures/), and the original APK backup path (`archive/apk/*.apk`) is gitignored.

## License & Third-Party Assets

The TypeScript/WebGL rebuild, landing page, build scripts, and original capstone work in this repository are licensed under the **[MIT License](./LICENSE)** (`Copyright (c) 2017–2026 Justin Baffico`).

> **Note on extracted 2017 assets:** Third-party Unity Asset Store models, textures, fonts, and audio clips extracted from the original 2017 Android APK remain the property of their respective authors and are governed by their original Unity Asset Store asset licenses.

---

Built by **Justin Baffico** · [baffico.me/projects/crosswalk](https://baffico.me/projects/crosswalk/) · [coin.baffico.me](https://coin.baffico.me/) · [@Justin_Baffico](https://x.com/Justin_Baffico)
