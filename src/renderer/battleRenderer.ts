import {
  getFighterActiveHitboxes,
  getFighterHurtboxes,
  getFighterPushbox,
} from "@/engine/collision";
import {
  GROUND_SCREEN_Y,
  INTERNAL_HEIGHT,
  INTERNAL_WIDTH,
  toPx,
  toWorldBox,
  type Facing,
  type WorldBox,
} from "@/engine/fixed";
import type { FighterRegistry } from "@/engine/world";
import type { FighterState, MatchState, PlayerSlot } from "@/engine/types";
import {
  CUTIN_H,
  CUTIN_W,
  drawFighterSprite,
  getPrebakedFighterAtlas,
  selectFighterPoseKey,
  type PoseKey,
} from "@/fighters/spriteCompiler";
import { renderParallaxStage } from "@/stages/stages";

export interface GhostTrailEntry {
  frame: number;
  slot: PlayerSlot;
  fighterId: string;
  paletteIndex: number;
  formIndex: number;
  x: number;
  y: number;
  facing: Facing;
  pose: PoseKey;
}

export class AfterimageTracker {
  private trails: GhostTrailEntry[] = [];

  record(state: MatchState, registry: FighterRegistry): void {
    // Prune any future frames (in case of rollback) or entries older than 12 frames
    this.trails = this.trails.filter((t) => t.frame < state.frame && state.frame - t.frame <= 12);

    if (state.frame % 3 !== 0) return;

    for (let s = 0; s < 2; s++) {
      const f = state.fighters[s];
      const def = registry[f.fighterId];
      if (!def) continue;
      const move = f.currentMoveId ? def.moves[f.currentMoveId] : undefined;
      const movingFastInMaxForm =
        f.formIndex >= 2 && (f.status === "walk_f" || f.status === "airborne");
      const shouldTrail =
        f.status === "dash_f" ||
        f.status === "dash_b" ||
        f.status === "air_dash" ||
        f.installFramesRemaining > 0 ||
        movingFastInMaxForm ||
        Boolean(move?.afterimage);

      if (shouldTrail) {
        this.trails.push({
          frame: state.frame,
          slot: f.slot,
          fighterId: f.fighterId,
          paletteIndex: f.paletteIndex,
          formIndex: f.formIndex,
          x: f.x,
          y: f.y,
          facing: f.facing,
          pose: selectFighterPoseKey(f, def),
        });
      }
    }
  }

  getActiveTrails(currentFrame: number): readonly GhostTrailEntry[] {
    return this.trails.filter((t) => currentFrame > t.frame && currentFrame - t.frame <= 12);
  }

  clear(): void {
    this.trails = [];
  }
}

export interface BattleRenderOptions {
  readonly showBoxes?: boolean;
  readonly hideHud?: boolean;
  readonly p1Label?: string;
  readonly p2Label?: string;
}

export function renderBattleScene(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  registry: FighterRegistry,
  afterimages: AfterimageTracker,
  options: BattleRenderOptions = {},
): void {
  ctx.imageSmoothingEnabled = false;

  const zoom = state.camera.zoomPermille / 1000;
  const shakeX =
    state.camera.shakeFrames > 0
      ? ((state.frame % 2 === 0 ? 1 : -1) * Math.ceil(toPx(state.camera.shakeIntensity))) | 0
      : 0;
  const shakeY =
    state.camera.shakeFrames > 0
      ? ((state.frame % 3 === 0 ? 1 : -1) * Math.ceil(toPx(state.camera.shakeIntensity) * 0.6)) | 0
      : 0;

  // 1. Multi-layer Parallax Pixel Stage
  renderParallaxStage(ctx, state.stageId, state.camera, state.frame, shakeX, shakeY);

  const worldToScreenX = (wx: number) =>
    Math.round(toPx(wx - state.camera.x) * zoom + INTERNAL_WIDTH / 2 + shakeX);
  const worldToScreenY = (wy: number) =>
    Math.round(GROUND_SCREEN_Y - toPx(wy - state.camera.y) * zoom + shakeY);

  // 2. Super Flash Cinematic Backdrop + Energy Focus Lines
  if (state.superFlashFrames > 0) {
    ctx.fillStyle = "rgba(5, 7, 15, 0.82)";
    ctx.fillRect(0, 0, INTERNAL_WIDTH, INTERNAL_HEIGHT);

    if (state.superFlashOwner !== null) {
      const owner = state.fighters[state.superFlashOwner];
      const fx = worldToScreenX(owner.x);
      const fy = worldToScreenY(owner.y) - Math.round(30 * zoom);
      const ringR = (state.superFlashFrames * 4) % 68;
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2;
      ctx.strokeRect(fx - ringR, fy - ringR, ringR * 2, ringR * 2);
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 1;
      ctx.strokeRect(fx - ringR - 8, fy - ringR - 8, (ringR + 8) * 2, (ringR + 8) * 2);
    }
  }

  // 3. Afterimage Shadow Trails
  afterimages.record(state, registry);
  const ghosts = afterimages.getActiveTrails(state.frame);
  for (const g of ghosts) {
    const def = registry[g.fighterId];
    if (!def) continue;
    const atlas = getPrebakedFighterAtlas(def, g.paletteIndex, g.formIndex);
    const age = state.frame - g.frame;
    ctx.save();
    ctx.globalAlpha = Math.max(0.18, 0.62 - age * 0.04);
    drawFighterSprite(
      ctx,
      atlas,
      g.pose,
      g.facing,
      worldToScreenX(g.x),
      worldToScreenY(g.y),
      zoom,
      true,
    );
    ctx.restore();
  }

  // 4. Fighters (Draw non-attacking fighter first so active attacker layers cleanly on top!)
  const drawOrder: [number, number] =
    state.fighters[0].status === "attack" && state.fighters[1].status !== "attack"
      ? [1, 0]
      : [0, 1];

  const drawWorldBox = (box: WorldBox, stroke: string, fill: string) => {
    const x1 = worldToScreenX(box.minX);
    const x2 = worldToScreenX(box.maxX);
    const y1 = worldToScreenY(box.maxY);
    const y2 = worldToScreenY(box.minY);
    const w = Math.max(1, x2 - x1);
    const h = Math.max(1, y2 - y1);
    ctx.fillStyle = fill;
    ctx.fillRect(x1, y1, w, h);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 1;
    ctx.strokeRect(x1 + 0.5, y1 + 0.5, Math.max(1, w - 1), Math.max(1, h - 1));
  };

  for (const slot of drawOrder) {
    const f: FighterState = state.fighters[slot];
    const def = registry[f.fighterId];
    if (!def) continue;

    const pal = def.palettes[f.paletteIndex % def.palettes.length];
    const activeForm = def.forms?.[f.formIndex];
    const atlas = getPrebakedFighterAtlas(def, f.paletteIndex, f.formIndex);
    const pose = selectFighterPoseKey(f, def);
    const sx = worldToScreenX(f.x);
    const sy = worldToScreenY(f.y);
    const groundY = worldToScreenY(0);

    // Crisp Pixel Elliptical Ground Shadow (shrinks slightly as altitude increases)
    const shadowHalfW = Math.max(7, Math.round((16 - Math.min(10, toPx(f.y) * 0.07)) * zoom));
    ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
    ctx.fillRect(sx - shadowHalfW, groundY, shadowHalfW * 2, 3);

    // Rising Pixel Aura Flames during Transformations (SSJ/MUI, Sage/KCM, G4/G5, Bankai/Hollow, MS/Rinnegan, Six Eyes), Install Buff, or Ki Charge!
    if (f.formIndex > 0 || f.installFramesRemaining > 0 || f.status === "ki_charge") {
      const auraColor =
        activeForm?.auraColor ?? (f.installFramesRemaining > 0 ? "#fde047" : pal.aura);
      const count = f.formIndex >= 2 || (f.fighterId === "gojo" && f.formIndex >= 1) ? 8 : 5;
      ctx.fillStyle = auraColor;
      for (let k = 0; k < count; k++) {
        const ox = ((k * 11 + state.frame * 3) % 30) - 15;
        const oy = (state.frame * 4 + k * 13) % 58;
        ctx.fillRect(sx + ox, sy - oy - 4, f.formIndex >= 2 ? 2 : 3, 6);
      }
      if (f.fighterId === "gojo" && f.formIndex >= 1) {
        // Crystalline Limitless Infinity Distortion Ring around Gojo!
        const r = 18 + (state.frame % 6);
        ctx.strokeStyle = "rgba(34, 211, 238, 0.55)";
        ctx.lineWidth = 1;
        ctx.strokeRect(sx - r, sy - 30 - r, r * 2, r * 2);
      }
      if (
        (f.formIndex >= 2 || (f.fighterId === "gojo" && f.formIndex >= 1)) &&
        state.frame % 4 < 2
      ) {
        // Electric / Divine sparks (MUI, KCM, Gear 5 lightning, Hollow, Rinnegan, Six Eyes)!
        ctx.fillStyle = f.fighterId === "luffy" ? "#c084fc" : "#ffffff";
        ctx.fillRect(sx - 12 + ((state.frame * 7) % 24), sy - 22 - ((state.frame * 5) % 28), 2, 2);
      }
    }

    drawFighterSprite(ctx, atlas, pose, f.facing, sx, sy, zoom, false);

    // Optional Training Mode Collision Boxes (Pushbox / Hurtbox / Hitbox)
    if (options.showBoxes) {
      drawWorldBox(
        getFighterPushbox(f, def),
        "rgba(250, 204, 21, 0.92)",
        "rgba(250, 204, 21, 0.10)",
      );
      for (const hb of getFighterHurtboxes(f, def)) {
        drawWorldBox(hb, "rgba(56, 189, 248, 0.95)", "rgba(56, 189, 248, 0.14)");
      }
      for (const grp of getFighterActiveHitboxes(f, def)) {
        for (const atkBox of grp.boxes) {
          drawWorldBox(atkBox, "rgba(239, 68, 68, 1)", "rgba(239, 68, 68, 0.34)");
        }
      }
    }
  }

  // 5. Pixel Projectiles
  for (const p of state.projectiles) {
    const box = toWorldBox(p.x, p.y, p.facing, p.hitbox);
    const x1 = worldToScreenX(box.minX);
    const x2 = worldToScreenX(box.maxX);
    const y1 = worldToScreenY(box.maxY);
    const y2 = worldToScreenY(box.minY);
    const cx = (x1 + x2) >> 1;
    const cy = (y1 + y2) >> 1;
    const w = Math.max(6, x2 - x1);
    const h = Math.max(6, y2 - y1);

    if (p.visualId === "kame_beam") {
      // Continuous Goku Kamehameha Wave (Blue in Base, Gold in SSJ, Silver-Cyan in MUI!)
      const ownerF = state.fighters[p.owner];
      const originX = worldToScreenX(ownerF.x + p.facing * 20000);
      const beamOuter =
        ownerF.formIndex === 1 ? "#f59e0b" : ownerF.formIndex >= 2 ? "#bae6fd" : "#0284c7";
      const beamMid =
        ownerF.formIndex === 1 ? "#fde047" : ownerF.formIndex >= 2 ? "#e0f2fe" : "#38bdf8";
      const startX = Math.min(originX, cx);
      const spanW = Math.max(18, Math.abs(cx - originX));

      ctx.fillStyle = beamOuter;
      ctx.fillRect(startX, cy - 8, spanW, 16);
      ctx.fillStyle = beamMid;
      ctx.fillRect(startX, cy - 5, spanW, 10);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(startX, cy - 2, spanW, 4);
      // Flared Kamehameha head sphere
      ctx.fillStyle = beamMid;
      ctx.fillRect(cx - 11, cy - 11, 22, 22);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx - 7, cy - 7, 14, 14);
    } else if (p.visualId === "rasenshuriken") {
      // Spinning 4-Bladed Wind Style: Rasenshuriken!
      const spin = (state.frame % 4) * (Math.PI / 8);
      ctx.strokeStyle = "#bae6fd";
      ctx.lineWidth = 3;
      for (let b = 0; b < 4; b++) {
        const ang = spin + (b * Math.PI) / 2;
        ctx.beginPath();
        ctx.moveTo(cx, cy);
        ctx.lineTo(cx + Math.cos(ang) * 18, cy + Math.sin(ang) * 11);
        ctx.stroke();
      }
      ctx.fillStyle = "#0284c7";
      ctx.fillRect(cx - 7, cy - 7, 14, 14);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
    } else if (p.visualId === "naruto_clone") {
      // Real Sprinting Pixel Naruto Shadow Clone!
      const ownerF = state.fighters[p.owner];
      const ownerDef = registry[ownerF.fighterId];
      if (ownerDef) {
        const cloneAtlas = getPrebakedFighterAtlas(ownerDef, ownerF.paletteIndex, ownerF.formIndex);
        const clonePose: PoseKey = state.frame % 8 < 4 ? "dash_f" : "light";
        drawFighterSprite(
          ctx,
          cloneAtlas,
          clonePose,
          p.facing,
          cx,
          worldToScreenY(p.y),
          zoom,
          false,
        );
        // Ninja smoke trail puff behind clone
        ctx.fillStyle = "rgba(241, 245, 249, 0.72)";
        ctx.fillRect(cx - p.facing * 16, cy, 8, 6);
      }
    } else if (p.visualId === "gomu_fist") {
      // Luffy Stretched Rubber Arm + Spinning Haki / Sun God Fist!
      const ownerF = state.fighters[p.owner];
      const originX = worldToScreenX(ownerF.x + p.facing * 12000);
      const startX = Math.min(originX, cx);
      const spanW = Math.max(10, Math.abs(cx - originX));
      ctx.fillStyle = ownerF.formIndex === 2 ? "#f8fafc" : "#f3c6a5";
      ctx.fillRect(startX, cy - 3, spanW, 6);
      ctx.fillStyle =
        ownerF.formIndex === 1 ? "#18181b" : ownerF.formIndex === 2 ? "#c084fc" : "#dc2626";
      ctx.fillRect(cx - 10, cy - 9, 20, 18);
      ctx.fillStyle = ownerF.formIndex === 2 ? "#ffffff" : "#f59e0b";
      ctx.fillRect(cx - 5, cy - 5, 10, 10);
    } else if (p.visualId === "getsuga_wave") {
      // Ichigo Tall Crescent Getsuga Tensho (Cyan Shikai -> Black/Crimson Bankai & Hollow!)
      const ownerF = state.fighters[p.owner];
      const outerCol = ownerF.formIndex >= 1 ? "#dc2626" : "#0284c7";
      const coreCol = ownerF.formIndex >= 1 ? "#09090b" : "#e0f2fe";
      ctx.fillStyle = outerCol;
      ctx.fillRect(cx - 7, y1, 14, h);
      ctx.fillRect(cx + p.facing * 5, y1 + 4, 5, h - 8);
      ctx.fillStyle = coreCol;
      ctx.fillRect(cx - 3, y1 + 3, 6, h - 6);
      ctx.fillStyle = ownerF.formIndex >= 1 ? "#ef4444" : "#ffffff";
      ctx.fillRect(cx + p.facing * 4, y1 + 6, 3, h - 12);
    } else if (p.visualId === "hollow_cero") {
      // Vasto Lorde Gran Rey Cero Crimson-Black Laser Beam!
      const ownerF = state.fighters[p.owner];
      const originX = worldToScreenX(ownerF.x + p.facing * 18000);
      const startX = Math.min(originX, cx);
      const spanW = Math.max(20, Math.abs(cx - originX));
      ctx.fillStyle = "#991b1b";
      ctx.fillRect(startX, cy - 11, spanW, 22);
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(startX, cy - 7, spanW, 14);
      ctx.fillStyle = "#09090b";
      ctx.fillRect(startX, cy - 3, spanW, 6);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx - 8, cy - 8, 16, 16);
    } else if (p.visualId === "amaterasu_flame") {
      // Sasuke Fireball (Base) -> Black Amaterasu Flames (Mangekyo / Rinnegan)!
      const ownerF = state.fighters[p.owner];
      const flicker = (state.frame % 4) - 2;
      if (ownerF.formIndex >= 1) {
        ctx.fillStyle = "#9333ea";
        ctx.fillRect(cx - 12, cy - 11 + flicker, 24, 22);
        ctx.fillStyle = "#09090b";
        ctx.fillRect(cx - 9, cy - 8, 18, 16);
        ctx.fillStyle = "#ef4444";
        ctx.fillRect(cx - p.facing * 14, cy - 4, 10, 8);
      } else {
        ctx.fillStyle = "#dc2626";
        ctx.fillRect(cx - 12, cy - 10 + flicker, 24, 20);
        ctx.fillStyle = "#f97316";
        ctx.fillRect(cx - 9, cy - 7, 18, 14);
        ctx.fillStyle = "#fde047";
        ctx.fillRect(cx - 5, cy - 4, 10, 8);
      }
    } else if (p.visualId === "susanoo_arrow") {
      // Sasuke Susanoo Kagutsuchi Lightning Arrow!
      ctx.fillStyle = "#9333ea";
      ctx.fillRect(x1 - 12, cy - 4, w + 24, 8);
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(x1 - 6, cy - 2, w + 14, 4);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx + p.facing * 10, cy - 6, 8, 12);
    } else if (p.visualId === "gojo_blue") {
      // Gojo Cursed Technique Lapse: Blue Gravitational Vortex Orb!
      const r = 11 + (state.frame % 4);
      ctx.strokeStyle = "#38bdf8";
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
      ctx.fillStyle = "#1d4ed8";
      ctx.fillRect(cx - 9, cy - 9, 18, 18);
      ctx.fillStyle = "#60a5fa";
      ctx.fillRect(cx - 6, cy - 6, 12, 12);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
    } else if (p.visualId === "gojo_red") {
      // Gojo Cursed Technique Reversal: Red Crimson Repulsion Blast!
      ctx.fillStyle = "#991b1b";
      ctx.fillRect(cx - p.facing * 16, cy - 8, 26, 16);
      ctx.fillStyle = "#ef4444";
      ctx.fillRect(cx - 10, cy - 10, 20, 20);
      ctx.fillStyle = "#fecaca";
      ctx.fillRect(cx - 6, cy - 6, 12, 12);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx - 3, cy - 3, 6, 6);
    } else if (p.visualId === "hollow_purple") {
      // Gojo Hollow Technique: Purple Annihilation Sphere!
      const pulse = (state.frame % 6) - 3;
      const r = 17 + Math.abs(pulse);
      ctx.fillStyle = "#6b21a8";
      ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
      ctx.fillStyle = "#c084fc";
      ctx.fillRect(cx - 12, cy - 12, 24, 24);
      ctx.fillStyle = "#f5d0fe";
      ctx.fillRect(cx - 7, cy - 7, 14, 14);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
    } else if (p.visualId === "slash_kunai") {
      ctx.fillStyle = "#090a10";
      ctx.fillRect(cx - 8, cy - 3, 16, 6);
      ctx.fillStyle = "#e2e8f0";
      ctx.fillRect(cx - 6, cy - 2, 12, 4);
      ctx.fillStyle = "#38bdf8";
      ctx.fillRect(cx - p.facing * 10, cy - 1, 6, 2);
    } else if (p.visualId === "slash_crescent") {
      ctx.fillStyle = "#f43f5e";
      ctx.fillRect(cx - 5, y1, 10, h);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx + p.facing * 2, y1 + 3, 4, h - 6);
    } else if (p.visualId === "arcane_laser") {
      ctx.fillStyle = "#0284c7";
      ctx.fillRect(x1 - 8, cy - 4, w + 16, 8);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(x1 - 4, cy - 2, w + 8, 4);
    } else if (p.visualId === "arcane_orb") {
      const pulse = (state.frame % 8) - 4;
      const r = Math.max(8, (w >> 1) + Math.abs(pulse));
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 2;
      ctx.strokeRect(cx - r, cy - r, r * 2, r * 2);
      ctx.fillStyle = "#a5f3fc";
      ctx.fillRect(cx - 4, cy - 4, 8, 8);
    } else {
      // Blazing Ki Fireball + Trailing Comet
      ctx.fillStyle = "#ea580c";
      ctx.fillRect(cx - p.facing * 14, cy - 7, 22, 14);
      ctx.fillStyle = "#fde047";
      ctx.fillRect(cx - 8, cy - 8, 16, 16);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(cx - 4, cy - 4, 9, 8);
    }

    if (options.showBoxes) {
      drawWorldBox(box, "#fde047", "rgba(250, 204, 21, 0.18)");
    }
  }

  // 6. Combat VFX (Hitsparks, Slashsparks, Blocksparks, Dust, Bounces, Callouts)
  for (const ev of state.events) {
    const age = state.frame - ev.frame;
    if (age < 0 || age > 26) continue;
    const sx = worldToScreenX(ev.x);
    const sy = worldToScreenY(ev.y);

    if (ev.kind === "hitspark" && age <= 10) {
      const span = 5 + age * 2;
      ctx.fillStyle = age < 4 ? "#ffffff" : "#f59e0b";
      ctx.fillRect(sx - span, sy - 2, span * 2, 4);
      ctx.fillRect(sx - 2, sy - span, 4, span * 2);
      ctx.fillStyle = "#fde047";
      ctx.fillRect(sx - 4, sy - 4, 8, 8);
    } else if (ev.kind === "slashspark" && age <= 11) {
      const len = 14 + age * 2;
      ctx.strokeStyle = age < 4 ? "#ffffff" : "#f43f5e";
      ctx.lineWidth = Math.max(1, 4 - Math.floor(age / 3));
      ctx.beginPath();
      ctx.moveTo(sx - len, sy + len * 0.65);
      ctx.lineTo(sx + len, sy - len * 0.65);
      ctx.stroke();
    } else if (ev.kind === "blockspark" && age <= 10) {
      const r = 6 + age * 1.5;
      ctx.strokeStyle = age < 3 ? "#ffffff" : "#38bdf8";
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - r, sy - r, r * 2, r * 2);
    } else if (ev.kind === "dust" && age <= 12) {
      ctx.fillStyle = "rgba(203, 213, 225, 0.65)";
      ctx.fillRect(sx - 8 - age, sy - 4 - (age >> 1), 6, 4);
      ctx.fillRect(sx + 3 + age, sy - 3 - (age >> 1), 5, 3);
    } else if ((ev.kind === "wall_bounce" || ev.kind === "ground_bounce") && age <= 14) {
      const r = 8 + age * 2;
      ctx.strokeStyle = "#fde047";
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - r, sy - r, r * 2, r * 2);
    } else if (ev.kind === "burst_wave" && age <= 18) {
      const r = 12 + age * 5;
      ctx.strokeStyle = "#22d3ee";
      ctx.lineWidth = 2;
      ctx.strokeRect(sx - r, sy - r, r * 2, r * 2);
    } else if (ev.kind === "ko_flash" && age <= 14) {
      if (age % 2 === 0) {
        ctx.fillStyle = "rgba(239, 68, 68, 0.28)";
        ctx.fillRect(0, 0, INTERNAL_WIDTH, INTERNAL_HEIGHT);
      }
    }

    if (ev.callout && age <= 26) {
      const textX = Math.max(8, Math.min(INTERNAL_WIDTH - 78, sx - 28));
      const textY = Math.max(46, sy - age);
      ctx.fillStyle = "#090a10";
      ctx.fillRect(textX - 2, textY - 8, ev.callout.length * 6 + 6, 10);
      ctx.fillStyle = ev.callout === "BURST" || ev.callout === "THROW_TECH" ? "#22d3ee" : "#fde047";
      ctx.font = "bold 8px monospace";
      ctx.fillText(ev.callout.replace("_", " "), textX, textY);
    }
  }

  // 7. Anime Super Cut-In Portrait Strip
  if (state.superFlashFrames > 0 && state.superFlashOwner !== null) {
    const owner = state.fighters[state.superFlashOwner];
    const def = registry[owner.fighterId];
    if (def) {
      const atlas = getPrebakedFighterAtlas(def, owner.paletteIndex, owner.formIndex);
      const cutX = state.superFlashOwner === 0 ? 0 : INTERNAL_WIDTH - CUTIN_W;
      const cutY = 82;
      ctx.fillStyle = "rgba(9, 10, 16, 0.92)";
      ctx.fillRect(0, cutY, INTERNAL_WIDTH, CUTIN_H);
      ctx.drawImage(atlas.cutIn, cutX, cutY);

      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 11px monospace";
      const titleX = state.superFlashOwner === 0 ? CUTIN_W - 96 : 16;
      ctx.fillText(state.superFlashTitle, titleX, cutY + 28);
    }
  }

  // 8. MUGEN Arcade HUD + Round Banners
  if (!options.hideHud) {
    renderMugenHud(ctx, state, registry, options);
  }
}

function renderMugenHud(
  ctx: CanvasRenderingContext2D,
  state: MatchState,
  registry: FighterRegistry,
  options: BattleRenderOptions,
): void {
  const [f0, f1] = state.fighters;
  const def0 = registry[f0.fighterId];
  const def1 = registry[f1.fighterId];

  // P1 & P2 28x28 Pixel Portraits (dynamically reflects current Super Saiyan / MUI / Sage / Kurama form!)
  if (def0) {
    const a0 = getPrebakedFighterAtlas(def0, f0.paletteIndex, f0.formIndex);
    ctx.fillStyle = "#090a10";
    ctx.fillRect(7, 7, 30, 30);
    ctx.drawImage(a0.portrait, 8, 8, 28, 28);
  }
  if (def1) {
    const a1 = getPrebakedFighterAtlas(def1, f1.paletteIndex, f1.formIndex);
    ctx.fillStyle = "#090a10";
    ctx.fillRect(INTERNAL_WIDTH - 37, 7, 30, 30);
    ctx.drawImage(a1.portrait, INTERNAL_WIDTH - 36, 8, 28, 28);
  }

  const barW = 174;
  const barH = 10;
  const topY = 11;
  const p1BarX = 40;
  const p2BarX = INTERNAL_WIDTH - 40 - barW;

  // Health Bar Frames
  ctx.fillStyle = "#090a10";
  ctx.fillRect(p1BarX - 1, topY - 1, barW + 2, barH + 2);
  ctx.fillRect(p2BarX - 1, topY - 1, barW + 2, barH + 2);
  ctx.fillStyle = "#1f2430";
  ctx.fillRect(p1BarX, topY, barW, barH);
  ctx.fillRect(p2BarX, topY, barW, barH);

  // P1 Health (drains toward center timer)
  const p1RecW = Math.round((f0.recoverableHp / f0.maxHp) * barW);
  const p1HpW = Math.round((f0.hp / f0.maxHp) * barW);
  ctx.fillStyle = "#b91c1c";
  ctx.fillRect(p1BarX + (barW - p1RecW), topY, p1RecW, barH);
  ctx.fillStyle = f0.hp < f0.maxHp * 0.25 ? "#f59e0b" : "#22c55e";
  ctx.fillRect(p1BarX + (barW - p1HpW), topY, p1HpW, barH);

  // P2 Health
  const p2RecW = Math.round((f1.recoverableHp / f1.maxHp) * barW);
  const p2HpW = Math.round((f1.hp / f1.maxHp) * barW);
  ctx.fillStyle = "#b91c1c";
  ctx.fillRect(p2BarX, topY, p2RecW, barH);
  ctx.fillStyle = f1.hp < f1.maxHp * 0.25 ? "#f59e0b" : "#22c55e";
  ctx.fillRect(p2BarX, topY, p2HpW, barH);

  // Fighter Names + Active Form Tag ([SSJ] / [MUI] / [SAGE] / [KCM]) + Burst Bars + Round Pips
  ctx.font = "bold 8px monospace";
  const p1FormTag =
    f0.formIndex > 0 && def0?.forms?.[f0.formIndex]
      ? ` [${def0.forms[f0.formIndex].shortTag}]`
      : "";
  const p2FormTag =
    f1.formIndex > 0 && def1?.forms?.[f1.formIndex]
      ? ` [${def1.forms[f1.formIndex].shortTag}]`
      : "";
  const p1Title = `${options.p1Label ?? def0?.name ?? "P1"}${p1FormTag}`;
  const p2Title = `${options.p2Label ?? def1?.name ?? "P2"}${p2FormTag}`;
  ctx.fillStyle = f0.formIndex > 0 ? "#fde047" : "#f4f4f0";
  ctx.fillText(p1Title, p1BarX, topY + 19);
  ctx.fillStyle = f1.formIndex > 0 ? "#fde047" : "#f4f4f0";
  ctx.fillText(p2Title, p2BarX + barW - p2Title.length * 5, topY + 19);

  // Burst Gauge
  ctx.fillStyle = "#090a10";
  ctx.fillRect(p1BarX + 54, topY + 14, 42, 5);
  ctx.fillRect(p2BarX + barW - 96, topY + 14, 42, 5);
  ctx.fillStyle = f0.burstAvailable && f0.burstMeter >= 1000 ? "#22d3ee" : "#475569";
  ctx.fillRect(p1BarX + 55, topY + 15, Math.round((f0.burstMeter / 1000) * 40), 3);
  ctx.fillStyle = f1.burstAvailable && f1.burstMeter >= 1000 ? "#22d3ee" : "#475569";
  ctx.fillRect(p2BarX + barW - 95, topY + 15, Math.round((f1.burstMeter / 1000) * 40), 3);

  // Round Win Pips
  for (let r = 0; r < state.roundsToWin; r++) {
    ctx.fillStyle = r < state.wins[0] ? "#fde047" : "#27272a";
    ctx.fillRect(206 - r * 8, topY + 14, 6, 5);
    ctx.fillStyle = r < state.wins[1] ? "#fde047" : "#27272a";
    ctx.fillRect(268 + r * 8, topY + 14, 6, 5);
  }

  // Center Timer Box
  const secs = Math.ceil(state.timerFrames / 60);
  ctx.fillStyle = "#090a10";
  ctx.fillRect(221, 7, 38, 22);
  ctx.strokeStyle = "#f59e0b";
  ctx.lineWidth = 1;
  ctx.strokeRect(221.5, 7.5, 37, 21);
  ctx.fillStyle = secs <= 15 ? "#ef4444" : "#f4f4f0";
  ctx.font = "bold 12px monospace";
  ctx.fillText(String(secs).padStart(2, "0"), 232, 22);

  // Active Combo Counters
  if (f1.comboCounter >= 2) {
    ctx.fillStyle = "#fde047";
    ctx.font = "bold 12px monospace";
    ctx.fillText(`${f1.comboCounter} HITS!`, 14, 56);
    ctx.fillStyle = "#f4f4f0";
    ctx.font = "8px monospace";
    ctx.fillText(`${f1.comboDamage} DMG`, 14, 66);
  }
  if (f0.comboCounter >= 2) {
    ctx.fillStyle = "#fde047";
    ctx.font = "bold 12px monospace";
    ctx.fillText(`${f0.comboCounter} HITS!`, INTERNAL_WIDTH - 78, 56);
    ctx.fillStyle = "#f4f4f0";
    ctx.font = "8px monospace";
    ctx.fillText(`${f0.comboDamage} DMG`, INTERNAL_WIDTH - 78, 66);
  }

  // Bottom 3-Level Super Power Gauges
  const meterY = INTERNAL_HEIGHT - 13;
  const meterW = 150;
  ctx.fillStyle = "#090a10";
  ctx.fillRect(12, meterY - 1, meterW + 2, 8);
  ctx.fillRect(INTERNAL_WIDTH - 14 - meterW, meterY - 1, meterW + 2, 8);

  const p1MeterW = Math.round((f0.meter / 3000) * meterW);
  const p2MeterW = Math.round((f1.meter / 3000) * meterW);
  ctx.fillStyle = f0.meter >= 3000 ? "#fde047" : f0.meter >= 1000 ? "#38bdf8" : "#2563eb";
  ctx.fillRect(13, meterY, p1MeterW, 6);
  ctx.fillStyle = f1.meter >= 3000 ? "#fde047" : f1.meter >= 1000 ? "#38bdf8" : "#2563eb";
  ctx.fillRect(INTERNAL_WIDTH - 13 - p2MeterW, meterY, p2MeterW, 6);

  ctx.fillStyle = "#090a10";
  ctx.fillRect(13 + 50, meterY, 1, 6);
  ctx.fillRect(13 + 100, meterY, 1, 6);
  ctx.fillRect(INTERNAL_WIDTH - 13 - 50, meterY, 1, 6);
  ctx.fillRect(INTERNAL_WIDTH - 13 - 100, meterY, 1, 6);

  ctx.fillStyle = f0.meter >= 3000 ? "#fde047" : "#f4f4f0";
  ctx.font = "bold 8px monospace";
  ctx.fillText(f0.meter >= 3000 ? "MAX" : `LV${Math.floor(f0.meter / 1000)}`, 168, meterY + 6);
  ctx.fillStyle = f1.meter >= 3000 ? "#fde047" : "#f4f4f0";
  ctx.fillText(
    f1.meter >= 3000 ? "MAX" : `LV${Math.floor(f1.meter / 1000)}`,
    INTERNAL_WIDTH - 190,
    meterY + 6,
  );

  // Arcade Center Announcements (ROUND X / FIGHT! / K.O.! / WINNER)
  if (state.roundPhase === "intro") {
    const banner = state.phaseTimerFrames > 26 ? `ROUND ${state.roundNumber}` : "FIGHT!";
    drawCenterBanner(ctx, banner, state.phaseTimerFrames > 26 ? "#f4f4f0" : "#fde047");
  } else if (state.roundPhase === "round_over") {
    const text = state.timerFrames <= 0 ? "TIME OVER" : "K.O.!";
    drawCenterBanner(ctx, text, "#ef4444");
  } else if (state.roundPhase === "match_over") {
    const winner =
      state.wins[0] > state.wins[1]
        ? `${def0?.name ?? "P1"} WINS!`
        : state.wins[1] > state.wins[0]
          ? `${def1?.name ?? "P2"} WINS!`
          : "DRAW GAME";
    drawCenterBanner(ctx, winner, "#fde047");
  }
}

function drawCenterBanner(ctx: CanvasRenderingContext2D, label: string, color: string): void {
  ctx.fillStyle = "rgba(9, 10, 16, 0.86)";
  ctx.fillRect(0, 112, INTERNAL_WIDTH, 34);
  ctx.fillStyle = color;
  ctx.fillRect(0, 112, INTERNAL_WIDTH, 2);
  ctx.fillRect(0, 144, INTERNAL_WIDTH, 2);
  ctx.font = "bold 16px monospace";
  const approxW = label.length * 9.6;
  ctx.fillText(label, Math.round((INTERNAL_WIDTH - approxW) / 2), 134);
}
