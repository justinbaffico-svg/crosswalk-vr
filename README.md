# Crosswalk VR (Web Rebuild)

A faithful browser rebuild of **Crosswalk VR** — originally built in Unity (2017) for Android / Google Cardboard — reconstructed from the original APK (`com.JustinBaffico.CrosswalkVR`) using **Three.js**, **TypeScript**, and **Vite** so visitors can play it directly on a resume/portfolio site with or without a VR headset.

## Features

- **All 28 Original Scenes & 25 Gameplay Scenarios** extracted directly from the 2017 Unity build (98 meshes, 36 textures, 78 materials, 7 audio clips, 6 fonts, and voxel cloud prefabs):
  - **Level 1 — Find the Crosswalks** (5 variants): Aim your view at the crosswalk and click/tap to cross.
  - **Level 2 — Press Cross Button** (5 variants): Locate and activate the crosswalk push-button.
  - **Level 3 — "Ok to Cross" Light** (5 variants): Watch the pedestrian crossing signal toggle every 5 seconds and cross on WALK.
  - **Level 4 — Look Left, Right, Left** (5 variants): Pure head-tracking check — scan Left → Right → Left within 3 seconds.
  - **Level 5 — Avoid Traffic** (5 variants): Watch five animated vehicles with spatialized engine audio, wait for a safe gap, and avoid stepping into traffic (complete with slow-motion alert & retry).
- **Modes**: **Safety Training** (5-skill selector with yellow/green ≥80% mastery cards), **Arcade Mode** (shuffled 25-scenario run), and **Full Exam** (sequential 25-scenario challenge), with scores persisted in `localStorage`.
- **Head Tracking Without a Headset**:
  - **Mobile**: Native `DeviceOrientation` **gyroscope** look (including iOS 13+ permission prompt & recenter).
  - **Desktop**: Click-and-drag look, optional **Pointer Lock** (`L`), and Arrow/WASD keys.
- **Optional Google Cardboard VR Toggle**: Switch between default fullscreen 3D view and classic side-by-side stereoscopic Cardboard VR (`V` key or HUD toggle).

## Development & Build

```bash
npm install
npm run dev      # Start local dev server (http://localhost:5178)
npm run build    # Type-check & build static bundle to dist/
npm run preview  # Preview production build locally
```

## Embedding on a Resume Site

`vite.config.ts` uses `base: './'`, so the contents of `dist/` are completely self-contained and portable:
- Deploy `dist/` to any static host or subpath (e.g. `/games/crosswalk-vr/`), or
- Embed it inside an `<iframe>` with `allow="gyroscope; accelerometer; fullscreen"` for mobile gyroscope support.

## Re-running the Unity Asset Compiler

The extracted APK backup is archived in `archive/apk/CrosswalkVR-2017.apk` (gitignored), reference captures from the original Pixel 2 build live in `archive/captures/`, and the technical breakdown is in `docs/apk_analysis.md`.
