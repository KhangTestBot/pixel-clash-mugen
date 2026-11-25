# PIXEL CLASH: MUGEN ONLINE — Execution Plan

## Architecture Decisions
- **Workspace**: `/Users/mac/.gemini/antigravity/scratch/pixel-clash-mugen`
- **Runtime**: Next.js 16.4 (App Router, TypeScript strict), default Node.js runtime on Vercel Fluid Compute (never `runtime = 'edge'`).
- **Internal Render Resolution**: `480×270` (`16:9` pixel-perfect integer scaling, `imageSmoothingEnabled = false`, pre-baked `OffscreenCanvas` / `ImageBitmap`).
- **Deterministic Simulation**: Pure TypeScript `src/engine/` with zero DOM/Window/Canvas imports, `60Hz` fixed timestep, integer fixed-point coordinates (`SCALE = 1000`, so `1px = 1000 units`), Mulberry32 seeded PRNG, and FNV-1a 32-bit state checksum.
- **Data-Driven Fighter Schema**: MUGEN-inspired modular definition (`FighterDef` + `MoveDef` + `FrameBoxSet`) decoupled from simulation logic.
- **Multiplayer Strategy (Phase 4)**: WebRTC DataChannel (`ordered: false, maxRetransmits: 0`) + 12-frame Snapshot Ring Buffer Rollback + redundant 8-frame `uint16` input history + Vercel Functions `upgradeWebSocket` + Upstash Redis coordination + automatic WebSocket Relay Fallback for 4G/5G CGNAT.

---

## Roadmap & Checklist

### Phase 1 — Deterministic Core Engine & Tests
- [x] Scaffold Next.js 16 + TypeScript + Vitest + Prettier + ESLint + `vercel.ts` + PWA `manifest.ts` & pixel icons
- [x] Implement `src/engine/fixed.ts` (Fixed-point math & deterministic AABB geometry) & `src/engine/prng.ts` (Seeded Mulberry32)
- [x] Implement `src/engine/input.ts` (`uint16` bitmask, 12-frame input ring buffer, numpad motion parser `236`/`214`/`623`/`66`/`44`, Simple Input mode)
- [x] Implement `src/engine/types.ts`, `src/engine/collision.ts`, `src/engine/fighter.ts`, `src/engine/world.ts` (3-layer Pushbox/Hurtbox/Hitbox, corner pushback, Gatling cancels, Air Combo, Wall/Ground Bounce, Block/Pushblock/Throw/Ukemi/Burst, Proration & Hitstun Decay, 3-bar Power meter, Projectiles, MUGEN 1.1 dynamic camera)
- [x] Implement `src/engine/snapshot.ts` (`saveState`, `loadState`, 12-frame rollback ring buffer, deterministic 32-bit FNV-1a checksum) & `src/engine/sampleFighter.ts`
- [x] Build interactive `480×270` Phase 1 Engine & Rollback Testbench UI + comprehensive Vitest suite (`src/engine/__tests__/`)
- [x] Verify `vitest run`, `eslint`, `prettier`, `next build`, and `gitleaks`

### Phase 2 — Pixel Sprite Pipeline, 4 Anime Fighters, 3 Stages & Audio
- [x] Indexed-palette Pixel Sprite Compiler (`OffscreenCanvas` / `ImageBitmap`) + 6 MUGEN Palette Swaps per fighter
- [x] 4 Anime Archetype Fighters: **Kairo** (Shonen Ki Brawler), **Renji** (Shadow Shinobi), **Akira** (Cursed Katana), **Yuki** (Arcane/Mecha Zoner)
- [x] Pixel VFX: Hitsparks, Hitstop, Screen Shake, Afterimage Shadow Trails, Super Flash + Anime Cut-in Portrait
- [x] 3 Multi-layer Parallax Pixel Stages (*Shibuya Rooftop*, *Sakura Dojo*, *Crater Wasteland*)
- [x] Web Audio API 16-bit Procedural SFX & Chiptune Synth + iOS Safari first-touch Audio Unlocker

### Phase 3 — MUGEN UI Screens, Mobile Touch Arcade Controls, Training & CPU AI
- [x] Arcade Title Screen, MUGEN Character Select Grid, VS Splash Screen, In-Game Arcade HUD
- [x] Mobile-First Landscape Viewport (`100dvh`, safe-area insets, portrait warning, fullscreen lock) + Multi-Touch Virtual Stick / D-Pad + Ergonomic Action Cluster + Touch HUD Editor + Haptics
- [x] Keyboard Remapper (P1/P2) + Bluetooth/USB Gamepad API
- [x] Training Mode (Hitbox Viewer, Input History, Frame Advantage, Dummy Recorder/Settings) + 3-tier CPU AI + MUGEN Character Studio (JSON/PNG Importer)

### Phase 4 — Online Crossplay on Vercel (WebRTC + Rollback + Relay Fallback)
- [x] Upstash Redis + Local Dev In-Memory coordination adapter
- [x] Signaling & Relay Route Handlers (`upgradeWebSocket` from `@vercel/functions`)
- [x] `RollbackSession` (WebRTC DataChannel UDP-like + 8-frame redundant input packet + 3–4s automatic Relay Fallback + Time-sync drift correction + 60f Checksum Desync Detector)
- [x] Private Room (6-char code + Web Share API 1-tap invite), Quick Match, Spectator Mode, JSON Input Replay Recorder/Player

### Phase 5 — Mobile/Desktop Optimization, Network Simulator & Vercel Deployment
- [x] In-app Network Simulator (Latency 0–250ms, Jitter, Packet Loss 0–10%, Presets & 1-click 2nd tab test)
- [x] Mobile & Desktop 60fps audit, full type/lint/build verification, `README.md` Vercel + Upstash deployment guide

### Phase 6 — Canon Roster Expansion: Son Goku & Naruto Uzumaki + Multi-Stage Transformations
- [x] Multi-stage deterministic transformation engine (`FighterFormDef`, `formIndex`, form-gated moves, speed/damage scaling, +450 HP vitality surge, FNV-1a checksum & snapshot rollback support, CPU AI awakening logic)
- [x] **Son Goku** (`src/fighters/goku.ts`): Base → Super Saiyan (`[SSJ]`, 1 Bar) → Mastered Ultra Instinct (`[MUI]`, 2 Bars), Kamehameha continuous beam, Kaioken Dragon Fist, Instant Transmission, Autonomous UI Reflex Counter, Super Kamehameha, Super Spirit Bomb
- [x] **Naruto Uzumaki** (`src/fighters/naruto.ts`): Base → Toad Sage Mode (`[SAGE]`, 1 Bar) → Six Paths Kurama Mode (`[KCM]`, 2 Bars), Shadow Clone Jutsu (`naruto_clone` pixel runner), Rasengan (wall bounce), 3-hit spinning Wind Style: Rasenshuriken, Truth-Seeking Kurama Roar, Uzumaki 2,000 Clone Barrage, Bijuudama Rasenshuriken
- [x] Form-aware Pixel Sprite Compiler (`formIndex = 0..2`), continuous Kamehameha beam / spinning 4-blade Rasenshuriken / Shadow Clone VFX, dynamic HUD portraits & Super Cut-ins, Training `FORM+` cycle button, and Vitest rollback parity suite
