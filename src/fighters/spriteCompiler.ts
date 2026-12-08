import type { Facing } from "@/engine/fixed";
import type { FighterDef, FighterPalette, FighterState } from "@/engine/types";

export const SPRITE_W = 88;
export const SPRITE_H = 84;
/** Foot origin inside the 88x84 frame when facing right (+1) */
export const SPRITE_ORIGIN_X = 36;
export const SPRITE_ORIGIN_Y = 78;

export const PORTRAIT_SIZE = 40;
export const CUTIN_W = 196;
export const CUTIN_H = 48;

export type PoseKey =
  | "idle_0"
  | "idle_1"
  | "idle_2"
  | "idle_3"
  | "walk_f_0"
  | "walk_f_1"
  | "walk_f_2"
  | "walk_f_3"
  | "walk_b_0"
  | "walk_b_1"
  | "crouch"
  | "jump_up"
  | "jump_fall"
  | "dash_f"
  | "dash_b"
  | "air_dash"
  | "light"
  | "medium"
  | "heavy"
  | "katana_m"
  | "katana_h"
  | "special_1"
  | "special_2"
  | "special_3"
  | "super_pose"
  | "block_stand"
  | "block_crouch"
  | "hitstun"
  | "launch"
  | "knockdown"
  | "wakeup"
  | "victory"
  | "ko";

export const ALL_POSE_KEYS: readonly PoseKey[] = [
  "idle_0",
  "idle_1",
  "idle_2",
  "idle_3",
  "walk_f_0",
  "walk_f_1",
  "walk_f_2",
  "walk_f_3",
  "walk_b_0",
  "walk_b_1",
  "crouch",
  "jump_up",
  "jump_fall",
  "dash_f",
  "dash_b",
  "air_dash",
  "light",
  "medium",
  "heavy",
  "katana_m",
  "katana_h",
  "special_1",
  "special_2",
  "special_3",
  "super_pose",
  "block_stand",
  "block_crouch",
  "hitstun",
  "launch",
  "knockdown",
  "wakeup",
  "victory",
  "ko",
] as const;

type RGBA = [number, number, number, number];

function parseHex(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const full =
    clean.length === 3
      ? `${clean[0]}${clean[0]}${clean[1]}${clean[1]}${clean[2]}${clean[2]}`
      : clean;
  const num = parseInt(full, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function shadeColor(rgb: [number, number, number], factor: number): RGBA {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[1] * factor))),
    Math.max(0, Math.min(255, Math.round(rgb[2] * factor))),
    255,
  ];
}

function tintHighlight(rgb: [number, number, number], lift: number): RGBA {
  return [
    Math.max(0, Math.min(255, Math.round(rgb[0] + (255 - rgb[0]) * lift))),
    Math.max(0, Math.min(255, Math.round(rgb[1] + (255 - rgb[1]) * lift))),
    Math.max(0, Math.min(255, Math.round(rgb[2] + (255 - rgb[2]) * lift))),
    255,
  ];
}

/**
 * 16-Color Indexed Cel-Shaded Anime Table derived from FighterPalette
 */
export function buildIndexedColorTable(pal: FighterPalette): RGBA[] {
  const pri = parseHex(pal.primary);
  const sec = parseHex(pal.secondary);
  const acc = parseHex(pal.accent);
  const skn = parseHex(pal.skin);
  const har = parseHex(pal.hair);
  const aur = parseHex(pal.aura);

  return [
    [0, 0, 0, 0], // 0: Transparent
    [9, 11, 18, 255], // 1: 1px Crisp Dark Anime Outline
    [pri[0], pri[1], pri[2], 255], // 2: Primary Mid
    shadeColor(pri, 0.64), // 3: Primary Shadow
    tintHighlight(pri, 0.28), // 4: Primary Highlight
    [sec[0], sec[1], sec[2], 255], // 5: Secondary Mid
    shadeColor(sec, 0.66), // 6: Secondary Shadow
    [acc[0], acc[1], acc[2], 255], // 7: Accent / Belt / Trim
    [skn[0], skn[1], skn[2], 255], // 8: Skin Base
    shadeColor(skn, 0.74), // 9: Skin Shadow
    [har[0], har[1], har[2], 255], // 10: Hair Base
    tintHighlight(har, 0.34), // 11: Hair Highlight
    shadeColor(har, 0.62), // 12: Hair Shadow
    [236, 242, 250, 255], // 13: Steel Blade / Sclera White
    [aur[0], aur[1], aur[2], 255], // 14: Energy Aura / Eye Iris
    [255, 255, 255, 255], // 15: Pure Core Flash (no dark outline forced)
  ];
}

class PixelGrid {
  readonly w: number;
  readonly h: number;
  readonly data: Uint8Array;

  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h);
  }

  set(x: number, y: number, colorIdx: number): void {
    const ix = Math.round(x);
    const iy = Math.round(y);
    if (ix < 0 || ix >= this.w || iy < 0 || iy >= this.h) return;
    this.data[iy * this.w + ix] = colorIdx;
  }

  rect(x: number, y: number, w: number, h: number, colorIdx: number): void {
    const x0 = Math.round(x);
    const y0 = Math.round(y);
    const x1 = x0 + Math.round(w);
    const y1 = y0 + Math.round(h);
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.set(px, py, colorIdx);
      }
    }
  }

  disc(cx: number, cy: number, r: number, colorIdx: number): void {
    const ir = Math.ceil(r);
    const r2 = r * r;
    for (let dy = -ir; dy <= ir; dy++) {
      for (let dx = -ir; dx <= ir; dx++) {
        if (dx * dx + dy * dy <= r2) {
          this.set(cx + dx, cy + dy, colorIdx);
        }
      }
    }
  }

  /** Thick cel-shaded limb segment (darker underside/left, lighter top/right) */
  limb(
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    radius: number,
    mainIdx: number,
    shadowIdx: number,
  ): void {
    const dx = x1 - x0;
    const dy = y1 - y0;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) * 1.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const cx = x0 + dx * t;
      const cy = y0 + dy * t;
      this.disc(cx - 0.5, cy + 0.5, radius, shadowIdx);
      this.disc(cx + 0.3, cy - 0.3, Math.max(0.8, radius - 0.5), mainIdx);
    }
  }

  /** Crisp curved sword slash arc */
  arc(
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    startRad: number,
    endRad: number,
    thickness: number,
    outerIdx: number,
    coreIdx: number,
  ): void {
    const steps = 36;
    for (let i = 0; i <= steps; i++) {
      const a = startRad + ((endRad - startRad) * i) / steps;
      const px = cx + Math.cos(a) * rx;
      const py = cy + Math.sin(a) * ry;
      this.disc(px, py, thickness, outerIdx);
      if (thickness >= 1.5) {
        this.disc(px, py, Math.max(0.7, thickness - 1), coreIdx);
      }
    }
  }

  /** Synthesize 1px dark anime outline around solid character pixels (indices 2..13) */
  applyAutoOutline(): void {
    const copy = new Uint8Array(this.data);
    for (let y = 1; y < this.h - 1; y++) {
      for (let x = 1; x < this.w - 1; x++) {
        const idx = y * this.w + x;
        if (copy[idx] !== 0) continue;
        const n1 = copy[idx - 1];
        const n2 = copy[idx + 1];
        const n3 = copy[idx - this.w];
        const n4 = copy[idx + this.w];
        const solidNeighbor =
          (n1 >= 2 && n1 <= 13) ||
          (n2 >= 2 && n2 <= 13) ||
          (n3 >= 2 && n3 <= 13) ||
          (n4 >= 2 && n4 <= 13);
        if (solidNeighbor) {
          this.data[idx] = 1;
        }
      }
    }
  }

  toRgbaBytes(table: RGBA[], mirrorX: boolean = false, silhouetteTint?: RGBA): Uint8ClampedArray {
    const out = new Uint8ClampedArray(this.w * this.h * 4);
    for (let y = 0; y < this.h; y++) {
      for (let x = 0; x < this.w; x++) {
        const srcX = mirrorX ? this.w - 1 - x : x;
        const idx = this.data[y * this.w + srcX];
        if (idx === 0) continue;
        const outOff = (y * this.w + x) * 4;
        if (silhouetteTint) {
          out[outOff] = silhouetteTint[0];
          out[outOff + 1] = silhouetteTint[1];
          out[outOff + 2] = silhouetteTint[2];
          out[outOff + 3] = idx === 1 ? Math.round(silhouetteTint[3] * 0.55) : silhouetteTint[3];
        } else {
          const [r, g, b, a] = table[idx];
          out[outOff] = r;
          out[outOff + 1] = g;
          out[outOff + 2] = b;
          out[outOff + 3] = a;
        }
      }
    }
    return out;
  }
}

interface RigPose {
  hipX: number;
  hipY: number;
  torsoLeanX: number;
  torsoH: number;
  headOffX: number;
  headOffY: number;
  lFoot: [number, number];
  rFoot: [number, number];
  lHand: [number, number];
  rHand: [number, number];
  swordAngleDeg?: number;
  slashArc?: "mid" | "heavy" | "upper" | "super";
  kiCharge?: "fist" | "beam" | "aura";
  knockedFlat?: boolean;
  scarfWave: number;
}

function getPoseRig(pose: PoseKey): RigPose {
  const ox = SPRITE_ORIGIN_X;
  const oy = SPRITE_ORIGIN_Y;

  switch (pose) {
    case "idle_0":
    case "idle_2":
      return {
        hipX: ox,
        hipY: oy - 22,
        torsoLeanX: 1,
        torsoH: 18,
        headOffX: 1,
        headOffY: -7,
        lFoot: [ox - 9, oy - 2],
        rFoot: [ox + 9, oy - 2],
        lHand: [ox - 8, oy - 30],
        rHand: [ox + 12, oy - 33],
        scarfWave: 0,
      };
    case "idle_1":
      return {
        hipX: ox,
        hipY: oy - 21,
        torsoLeanX: 1,
        torsoH: 17,
        headOffX: 1,
        headOffY: -7,
        lFoot: [ox - 9, oy - 2],
        rFoot: [ox + 9, oy - 2],
        lHand: [ox - 8, oy - 29],
        rHand: [ox + 12, oy - 31],
        scarfWave: 1,
      };
    case "idle_3":
      return {
        hipX: ox,
        hipY: oy - 23,
        torsoLeanX: 1,
        torsoH: 18,
        headOffX: 1,
        headOffY: -7,
        lFoot: [ox - 9, oy - 2],
        rFoot: [ox + 9, oy - 2],
        lHand: [ox - 7, oy - 31],
        rHand: [ox + 13, oy - 34],
        scarfWave: -1,
      };
    case "walk_f_0":
    case "walk_f_2":
      return {
        hipX: ox + 1,
        hipY: oy - 22,
        torsoLeanX: 3,
        torsoH: 18,
        headOffX: 2,
        headOffY: -7,
        lFoot: [ox - 6, oy - 2],
        rFoot: [ox + 8, oy - 4],
        lHand: [ox + 10, oy - 31],
        rHand: [ox - 6, oy - 30],
        scarfWave: 2,
      };
    case "walk_f_1":
      return {
        hipX: ox + 1,
        hipY: oy - 21,
        torsoLeanX: 3,
        torsoH: 18,
        headOffX: 2,
        headOffY: -7,
        lFoot: [ox - 11, oy - 2],
        rFoot: [ox + 12, oy - 2],
        lHand: [ox - 7, oy - 30],
        rHand: [ox + 13, oy - 32],
        scarfWave: 3,
      };
    case "walk_f_3":
      return {
        hipX: ox + 1,
        hipY: oy - 21,
        torsoLeanX: 3,
        torsoH: 18,
        headOffX: 2,
        headOffY: -7,
        lFoot: [ox + 9, oy - 2],
        rFoot: [ox - 9, oy - 2],
        lHand: [ox + 12, oy - 32],
        rHand: [ox - 6, oy - 29],
        scarfWave: 1,
      };
    case "walk_b_0":
      return {
        hipX: ox - 1,
        hipY: oy - 22,
        torsoLeanX: -2,
        torsoH: 18,
        headOffX: 0,
        headOffY: -7,
        lFoot: [ox - 11, oy - 2],
        rFoot: [ox + 6, oy - 3],
        lHand: [ox - 6, oy - 31],
        rHand: [ox + 10, oy - 33],
        scarfWave: -2,
      };
    case "walk_b_1":
      return {
        hipX: ox - 1,
        hipY: oy - 21,
        torsoLeanX: -2,
        torsoH: 18,
        headOffX: 0,
        headOffY: -7,
        lFoot: [ox - 5, oy - 4],
        rFoot: [ox + 10, oy - 2],
        lHand: [ox - 5, oy - 30],
        rHand: [ox + 11, oy - 32],
        scarfWave: -1,
      };
    case "crouch":
      return {
        hipX: ox,
        hipY: oy - 13,
        torsoLeanX: 3,
        torsoH: 13,
        headOffX: 2,
        headOffY: -6,
        lFoot: [ox - 9, oy - 2],
        rFoot: [ox + 11, oy - 2],
        lHand: [ox - 5, oy - 20],
        rHand: [ox + 12, oy - 22],
        scarfWave: 1,
      };
    case "jump_up":
      return {
        hipX: ox,
        hipY: oy - 28,
        torsoLeanX: 2,
        torsoH: 17,
        headOffX: 1,
        headOffY: -7,
        lFoot: [ox - 7, oy - 14],
        rFoot: [ox + 8, oy - 18],
        lHand: [ox - 9, oy - 38],
        rHand: [ox + 11, oy - 40],
        scarfWave: 3,
      };
    case "jump_fall":
      return {
        hipX: ox,
        hipY: oy - 26,
        torsoLeanX: 1,
        torsoH: 17,
        headOffX: 1,
        headOffY: -7,
        lFoot: [ox - 9, oy - 9],
        rFoot: [ox + 9, oy - 12],
        lHand: [ox - 11, oy - 42],
        rHand: [ox + 12, oy - 41],
        scarfWave: -3,
      };
    case "dash_f":
    case "air_dash":
      return {
        hipX: ox + 2,
        hipY: oy - 20,
        torsoLeanX: 8,
        torsoH: 15,
        headOffX: 4,
        headOffY: -5,
        lFoot: [ox - 15, oy - 5],
        rFoot: [ox + 9, oy - 3],
        lHand: [ox - 12, oy - 25],
        rHand: [ox + 15, oy - 28],
        scarfWave: 5,
      };
    case "dash_b":
      return {
        hipX: ox - 3,
        hipY: oy - 22,
        torsoLeanX: -5,
        torsoH: 16,
        headOffX: -1,
        headOffY: -6,
        lFoot: [ox - 12, oy - 4],
        rFoot: [ox + 10, oy - 7],
        lHand: [ox + 8, oy - 31],
        rHand: [ox + 13, oy - 33],
        scarfWave: -4,
      };
    case "light":
      return {
        hipX: ox + 2,
        hipY: oy - 22,
        torsoLeanX: 4,
        torsoH: 17,
        headOffX: 2,
        headOffY: -7,
        lFoot: [ox - 10, oy - 2],
        rFoot: [ox + 11, oy - 2],
        lHand: [ox - 6, oy - 30],
        rHand: [ox + 26, oy - 34],
        kiCharge: "fist",
        scarfWave: 2,
      };
    case "medium":
      return {
        hipX: ox + 4,
        hipY: oy - 21,
        torsoLeanX: 6,
        torsoH: 17,
        headOffX: 3,
        headOffY: -6,
        lFoot: [ox - 11, oy - 2],
        rFoot: [ox + 14, oy - 2],
        lHand: [ox - 7, oy - 28],
        rHand: [ox + 30, oy - 31],
        swordAngleDeg: -8,
        kiCharge: "fist",
        scarfWave: 3,
      };
    case "heavy":
      return {
        hipX: ox + 4,
        hipY: oy - 22,
        torsoLeanX: -2,
        torsoH: 17,
        headOffX: 0,
        headOffY: -7,
        lFoot: [ox - 8, oy - 2],
        rFoot: [ox + 31, oy - 28],
        lHand: [ox - 9, oy - 32],
        rHand: [ox + 14, oy - 35],
        kiCharge: "fist",
        scarfWave: 4,
      };
    case "katana_m":
      return {
        hipX: ox + 4,
        hipY: oy - 21,
        torsoLeanX: 6,
        torsoH: 17,
        headOffX: 3,
        headOffY: -6,
        lFoot: [ox - 11, oy - 2],
        rFoot: [ox + 14, oy - 2],
        lHand: [ox + 6, oy - 29],
        rHand: [ox + 24, oy - 30],
        swordAngleDeg: 4,
        slashArc: "mid",
        scarfWave: 4,
      };
    case "katana_h":
      return {
        hipX: ox + 5,
        hipY: oy - 21,
        torsoLeanX: 7,
        torsoH: 17,
        headOffX: 3,
        headOffY: -6,
        lFoot: [ox - 12, oy - 2],
        rFoot: [ox + 16, oy - 2],
        lHand: [ox + 8, oy - 32],
        rHand: [ox + 25, oy - 28],
        swordAngleDeg: 18,
        slashArc: "heavy",
        scarfWave: 5,
      };
    case "special_1":
      return {
        hipX: ox + 2,
        hipY: oy - 20,
        torsoLeanX: 6,
        torsoH: 17,
        headOffX: 3,
        headOffY: -6,
        lFoot: [ox - 12, oy - 2],
        rFoot: [ox + 13, oy - 2],
        lHand: [ox + 20, oy - 31],
        rHand: [ox + 24, oy - 33],
        swordAngleDeg: 0,
        slashArc: "mid",
        kiCharge: "beam",
        scarfWave: 4,
      };
    case "special_2":
      return {
        hipX: ox + 3,
        hipY: oy - 26,
        torsoLeanX: 3,
        torsoH: 18,
        headOffX: 2,
        headOffY: -7,
        lFoot: [ox - 6, oy - 8],
        rFoot: [ox + 9, oy - 16],
        lHand: [ox - 6, oy - 32],
        rHand: [ox + 16, oy - 54],
        swordAngleDeg: -65,
        slashArc: "upper",
        kiCharge: "fist",
        scarfWave: 5,
      };
    case "special_3":
      return {
        hipX: ox,
        hipY: oy - 19,
        torsoLeanX: -1,
        torsoH: 16,
        headOffX: 1,
        headOffY: -6,
        lFoot: [ox - 11, oy - 2],
        rFoot: [ox + 11, oy - 2],
        lHand: [ox + 6, oy - 28],
        rHand: [ox + 10, oy - 27],
        kiCharge: "aura",
        scarfWave: 2,
      };
    case "super_pose":
      return {
        hipX: ox + 4,
        hipY: oy - 21,
        torsoLeanX: 6,
        torsoH: 18,
        headOffX: 3,
        headOffY: -7,
        lFoot: [ox - 13, oy - 2],
        rFoot: [ox + 15, oy - 2],
        lHand: [ox + 24, oy - 33],
        rHand: [ox + 28, oy - 35],
        swordAngleDeg: -10,
        slashArc: "super",
        kiCharge: "beam",
        scarfWave: 6,
      };
    case "block_stand":
      return {
        hipX: ox - 2,
        hipY: oy - 21,
        torsoLeanX: -2,
        torsoH: 17,
        headOffX: 0,
        headOffY: -6,
        lFoot: [ox - 11, oy - 2],
        rFoot: [ox + 8, oy - 2],
        lHand: [ox + 8, oy - 34],
        rHand: [ox + 11, oy - 36],
        scarfWave: -2,
      };
    case "block_crouch":
      return {
        hipX: ox - 2,
        hipY: oy - 13,
        torsoLeanX: -1,
        torsoH: 13,
        headOffX: 0,
        headOffY: -5,
        lFoot: [ox - 10, oy - 2],
        rFoot: [ox + 9, oy - 2],
        lHand: [ox + 7, oy - 23],
        rHand: [ox + 10, oy - 25],
        scarfWave: -1,
      };
    case "hitstun":
      return {
        hipX: ox - 4,
        hipY: oy - 21,
        torsoLeanX: -6,
        torsoH: 17,
        headOffX: -4,
        headOffY: -6,
        lFoot: [ox - 11, oy - 2],
        rFoot: [ox + 8, oy - 2],
        lHand: [ox - 12, oy - 34],
        rHand: [ox + 8, oy - 38],
        scarfWave: -4,
      };
    case "launch":
      return {
        hipX: ox - 2,
        hipY: oy - 24,
        torsoLeanX: -9,
        torsoH: 15,
        headOffX: -5,
        headOffY: -4,
        lFoot: [ox + 10, oy - 12],
        rFoot: [ox + 15, oy - 18],
        lHand: [ox - 14, oy - 32],
        rHand: [ox + 4, oy - 39],
        scarfWave: -5,
      };
    case "knockdown":
    case "ko":
      return {
        hipX: ox,
        hipY: oy - 5,
        torsoLeanX: -14,
        torsoH: 6,
        headOffX: -6,
        headOffY: -2,
        lFoot: [ox + 16, oy - 3],
        rFoot: [ox + 21, oy - 5],
        lHand: [ox - 10, oy - 3],
        rHand: [ox - 4, oy - 9],
        knockedFlat: true,
        scarfWave: 0,
      };
    case "wakeup":
      return {
        hipX: ox,
        hipY: oy - 15,
        torsoLeanX: 2,
        torsoH: 14,
        headOffX: 1,
        headOffY: -6,
        lFoot: [ox - 8, oy - 2],
        rFoot: [ox + 9, oy - 2],
        lHand: [ox - 9, oy - 12],
        rHand: [ox + 10, oy - 24],
        scarfWave: 1,
      };
    case "victory":
      return {
        hipX: ox,
        hipY: oy - 23,
        torsoLeanX: 0,
        torsoH: 19,
        headOffX: 0,
        headOffY: -7,
        lFoot: [ox - 9, oy - 2],
        rFoot: [ox + 9, oy - 2],
        lHand: [ox - 9, oy - 29],
        rHand: [ox + 8, oy - 52],
        kiCharge: "aura",
        scarfWave: 3,
      };
  }
}

function drawHairAndHead(
  g: PixelGrid,
  fighterId: string,
  hx: number,
  hy: number,
  pose: PoseKey,
  wave: number,
  formIndex: number = 0,
): void {
  // Face / Skull base
  g.disc(hx, hy, 5.2, 8);
  g.disc(hx - 1.2, hy + 1.0, 4.2, 9);
  g.disc(hx + 0.8, hy - 0.5, 4.3, 8);

  // Anime eyes (facing right +1)
  const hurt = pose === "hitstun" || pose === "launch" || pose === "ko" || pose === "knockdown";
  if (hurt) {
    // Tightly winced anime '>' eye
    g.set(hx + 2, hy - 1, 1);
    g.set(hx + 3, hy, 1);
    g.set(hx + 2, hy + 1, 1);
  } else {
    g.rect(hx + 1, hy - 1, 3, 2, 13);
    g.set(hx + 3, hy - 1, formIndex > 0 ? 7 : 14);
    g.set(hx + 3, hy, 1);
    // Determined brow (golden/silver in transformed states for Goku!)
    g.rect(hx + 1, hy - 2, 4, 1, fighterId === "goku" && formIndex > 0 ? 10 : 12);
  }

  if (fighterId === "goku") {
    if (formIndex === 0) {
      // Iconic Base Goku Asymmetric Side-Swept Spiky Hair!
      g.disc(hx - 1, hy - 4, 5.2, 10);
      // 3 distinct wild spikes sweeping left/back
      g.limb(hx - 3, hy - 4, hx - 12, hy - 6, 2.2, 10, 12);
      g.limb(hx - 3, hy - 6, hx - 11, hy - 11, 2.1, 10, 12);
      g.limb(hx - 4, hy - 2, hx - 10, hy - 1, 1.8, 12, 10);
      // 3 signature spikes sweeping right/up + forehead bangs
      g.limb(hx + 1, hy - 6, hx + 8, hy - 11, 2.1, 11, 10);
      g.limb(hx + 2, hy - 4, hx + 10, hy - 6, 2.0, 10, 12);
      g.limb(hx - 1, hy - 7, hx + 2, hy - 13, 2.0, 11, 10);
      g.set(hx + 2, hy - 3, 10);
    } else {
      // SUPER SAIYAN / ULTRA INSTINCT: Blazing Upright Crown Spikes!
      g.disc(hx - 1, hy - 5, 5.4, 10);
      g.limb(hx - 3, hy - 5, hx - 9, hy - 13, 2.3, 10, 12);
      g.limb(hx - 1, hy - 6, hx - 3, hy - 16, 2.5, 11, 10);
      g.limb(hx + 1, hy - 6, hx + 3, hy - 15, 2.4, 11, 10);
      g.limb(hx + 3, hy - 5, hx + 9, hy - 12, 2.1, 11, 12);
      g.limb(hx - 4, hy - 4, hx - 11, hy - 8, 1.9, 10, 12);
    }
  } else if (fighterId === "naruto") {
    // Cheek Whisker Marks
    g.set(hx + 1, hy + 2, 9);
    g.set(hx + 2, hy + 3, 9);
    // Spiky Yellow Uzumaki Hair Crown
    g.disc(hx - 1, hy - 4, 5.1, 10);
    g.limb(hx - 3, hy - 5, hx - 9, hy - 10, 2.1, 10, 12);
    g.limb(hx - 1, hy - 6, hx - 2, hy - 13, 2.2, 11, 10);
    g.limb(hx + 2, hy - 6, hx + 5, hy - 12, 2.1, 11, 10);
    g.limb(hx + 3, hy - 5, hx + 8, hy - 9, 1.8, 10, 12);

    if (formIndex === 2) {
      // Six Paths Kurama Mode: Twin Glowing Chakra Horns!
      g.limb(hx - 2, hy - 7, hx - 5, hy - 16, 1.9, 14, 11);
      g.limb(hx + 2, hy - 7, hx + 6, hy - 16, 1.9, 15, 14);
    } else {
      // Konoha Metal Leaf Forehead Protector + Trailing Headband Ties
      g.rect(hx - 5, hy - 4, 10, 2, 5);
      g.rect(hx, hy - 4, 5, 2, 13);
      g.limb(hx - 6, hy - 3, hx - 13 - wave, hy + (wave % 2), 1.3, 5, 6);
      // Toad Sage Mode orange-red eye pigment!
      if (formIndex === 1 && !hurt) {
        g.set(hx, hy - 1, 2);
        g.set(hx + 4, hy - 1, 2);
      }
    }
  } else if (fighterId === "luffy") {
    // Scar under left eye
    g.set(hx + 2, hy + 2, 1);
    g.set(hx + 3, hy + 2, 9);
    if (formIndex === 2) {
      // GEAR 5 SUN GOD NIKA: Wild Billowing White Cloud Hair + Radiant Eyes!
      g.disc(hx - 1, hy - 5, 5.6, 15);
      g.limb(hx - 3, hy - 5, hx - 10, hy - 13, 2.5, 15, 13);
      g.limb(hx - 1, hy - 6, hx - 2, hy - 16, 2.6, 15, 13);
      g.limb(hx + 2, hy - 6, hx + 7, hy - 14, 2.4, 15, 13);
      g.limb(hx + 3, hy - 4, hx + 10, hy - 9, 2.0, 13, 14);
      if (!hurt) {
        g.set(hx + 3, hy - 1, 7);
      }
    } else {
      // Shaggy Black Hair + Iconic Golden Straw Hat with Red Band!
      g.disc(hx - 1, hy - 4, 5.0, 10);
      g.limb(hx - 3, hy - 3, hx - 8, hy - 5, 1.8, 10, 12);
      g.limb(hx + 2, hy - 4, hx + 6, hy - 6, 1.6, 10, 12);
      if (formIndex === 0) {
        // Straw Hat worn on head (wide brim + dome + red ribbon)
        g.rect(hx - 10, hy - 6, 20, 2, 7);
        g.rect(hx - 6, hy - 8, 12, 2, 2);
        g.disc(hx, hy - 9, 4.4, 7);
        g.rect(hx - 5, hy - 7, 10, 1, 2);
      } else {
        // Gear 4 Bounceman: Intense spiky dark hair + dark Haki eye rim
        g.limb(hx - 2, hy - 5, hx - 7, hy - 12, 2.1, 10, 12);
        g.limb(hx + 1, hy - 6, hx + 5, hy - 12, 2.0, 10, 12);
        if (!hurt) {
          g.set(hx + 1, hy - 2, 1);
          g.set(hx + 4, hy - 1, 2);
        }
      }
    }
  } else if (fighterId === "ichigo") {
    // Iconic Spiky Orange Soul Reaper Hair
    g.disc(hx - 1, hy - 4, 5.2, 10);
    g.limb(hx - 3, hy - 5, hx - 10, hy - 9, 2.2, 10, 12);
    g.limb(hx - 1, hy - 6, hx - 3, hy - 13, 2.2, 11, 10);
    g.limb(hx + 1, hy - 6, hx + 5, hy - 12, 2.1, 11, 10);
    g.limb(hx + 3, hy - 5, hx + 8, hy - 7, 1.9, 10, 12);
    if (formIndex === 2) {
      // VASTO LORDE HOLLOW MASK: White Skull Visor + Twin Curved Horns + Glowing Eyes!
      g.disc(hx + 1, hy, 5.4, 13);
      g.rect(hx - 1, hy - 2, 6, 4, 13);
      // Crimson mask stripes
      g.set(hx, hy - 2, 7);
      g.set(hx + 1, hy + 2, 7);
      // Hollow eyes (black sclera + glowing crimson/yellow iris)
      g.rect(hx + 1, hy - 1, 4, 2, 1);
      g.set(hx + 3, hy - 1, 14);
      // Twin massive forward-swept white horns!
      g.limb(hx - 2, hy - 6, hx - 6, hy - 15, 2.0, 13, 12);
      g.limb(hx + 2, hy - 6, hx + 10, hy - 14, 2.1, 13, 15);
    }
  } else if (fighterId === "sasuke") {
    // Iconic Uchiha Duck-Butt Spiky Back Hair + Face-Framing Front Bangs!
    g.disc(hx - 1, hy - 4, 5.2, 10);
    // Swept back sharp Uchiha spikes
    g.limb(hx - 3, hy - 4, hx - 12, hy - 8, 2.2, 10, 12);
    g.limb(hx - 3, hy - 2, hx - 11, hy - 2, 2.0, 10, 12);
    g.limb(hx - 2, hy - 6, hx - 8, hy - 12, 2.1, 11, 10);
    // Long front bangs framing cheek
    g.limb(hx + 3, hy - 4, hx + 5, hy + 2, 1.5, 10, 12);
    g.limb(hx + 1, hy - 5, hx + 4, hy - 1, 1.4, 11, 10);
    // Sharingan / Mangekyo crimson eye or Rinnegan violet eye!
    if (!hurt) {
      if (formIndex === 1) {
        g.set(hx + 2, hy - 1, 7);
        g.set(hx + 3, hy - 1, 7);
      } else if (formIndex === 2) {
        g.set(hx + 2, hy - 1, 14);
        g.set(hx + 3, hy - 1, 15);
      } else {
        g.set(hx + 3, hy - 1, 7);
      }
    }
  } else if (fighterId === "gojo") {
    // Tall Spiky Silver-White Hair
    g.disc(hx - 1, hy - 5, 5.4, 10);
    g.limb(hx - 3, hy - 6, hx - 9, hy - 14, 2.2, 10, 12);
    g.limb(hx - 1, hy - 6, hx - 2, hy - 16, 2.4, 11, 10);
    g.limb(hx + 1, hy - 6, hx + 4, hy - 15, 2.3, 11, 10);
    g.limb(hx + 3, hy - 5, hx + 9, hy - 11, 2.0, 10, 12);
    if (formIndex === 0) {
      // Iconic Black Jujutsu Blindfold wrapped across eyes!
      g.rect(hx - 5, hy - 3, 11, 4, 1);
      g.rect(hx - 4, hy - 2, 9, 2, 5);
    } else {
      // SIX EYES UNSEALED: Piercing Glowing Electric Cyan Eyes + Radiant Brow!
      if (!hurt) {
        g.rect(hx + 1, hy - 1, 4, 2, 15);
        g.set(hx + 3, hy - 1, 14);
        g.set(hx + 2, hy - 1, 14);
      }
    }
  } else if (fighterId === "kairo") {
    // Spiky Shonen Hair + Trailing Headband
    g.disc(hx - 1, hy - 4, 5.0, 10);
    g.limb(hx - 2, hy - 5, hx - 9, hy - 9, 2.2, 10, 12);
    g.limb(hx, hy - 6, hx - 4, hy - 13, 2.2, 11, 10);
    g.limb(hx + 2, hy - 5, hx + 6, hy - 11, 2.0, 11, 10);
    g.limb(hx - 4, hy - 3, hx - 10, hy - 4, 1.8, 12, 10);
    // Accent headband + fluttering tails
    g.rect(hx - 5, hy - 3, 10, 2, 7);
    g.limb(hx - 6, hy - 3, hx - 14 - wave, hy - 1 + (wave % 2), 1.3, 7, 3);
  } else if (fighterId === "renji") {
    // Swept Shinobi Hair + Metal Forehead Protector
    g.disc(hx - 1, hy - 4, 5.0, 10);
    g.limb(hx - 1, hy - 6, hx - 10, hy - 10, 2.4, 11, 10);
    g.limb(hx + 1, hy - 6, hx - 3, hy - 12, 2.0, 11, 12);
    // Forehead guard + lower face mask!
    g.rect(hx - 4, hy + 1, 8, 4, 3);
    g.rect(hx - 5, hy - 3, 10, 2, 6);
    g.rect(hx + 1, hy - 3, 4, 2, 13);
  } else if (fighterId === "akira") {
    // Sleek Samurai Bangs + Long High Ponytail
    g.disc(hx - 1, hy - 4, 5.2, 10);
    g.limb(hx + 3, hy - 4, hx + 5, hy + 1, 1.4, 11, 10);
    g.limb(hx - 4, hy - 5, hx - 13 - wave, hy - 2, 2.6, 10, 12);
    g.limb(hx - 11 - wave, hy - 2, hx - 17 - wave, hy + 4, 1.8, 12, 10);
    // Glowing crimson/aura demon eye glint
    if (!hurt) g.set(hx + 3, hy - 1, 7);
  } else {
    // Yuki: Twin-tails + Mecha Valkyrie Wing Headset
    g.disc(hx, hy - 4, 5.2, 10);
    g.limb(hx - 4, hy - 3, hx - 12 - wave, hy + 6, 2.2, 10, 12);
    g.limb(hx - 2, hy - 3, hx - 8 - wave, hy + 9, 1.8, 11, 10);
    // Mecha wing earpieces
    g.rect(hx - 2, hy - 3, 4, 4, 5);
    g.limb(hx - 1, hy - 3, hx - 6, hy - 9, 1.4, 13, 5);
    g.set(hx, hy - 2, 7);
  }
}

export function compileFighterPoseGrid(
  fighterId: string,
  pose: PoseKey,
  formIndex: number = 0,
): PixelGrid {
  const g = new PixelGrid(SPRITE_W, SPRITE_H);
  const rig = getPoseRig(pose);

  if (rig.knockedFlat) {
    const bx = rig.hipX;
    const by = rig.hipY;
    g.limb(bx - 14, by, bx + 16, by - 1, 4.2, 2, 3);
    g.limb(bx + 12, by - 1, bx + 22, by - 2, 3.0, 5, 6);
    g.rect(bx - 2, by - 3, 5, 6, 7);
    drawHairAndHead(g, fighterId, bx - 17, by - 2, pose, 0, formIndex);
    g.applyAutoOutline();
    return g;
  }

  const chestX = rig.hipX + rig.torsoLeanX;
  const chestY = rig.hipY - rig.torsoH;
  const headX = chestX + rig.headOffX;
  const headY = chestY + rig.headOffY;

  // 1. Back Accessories (Scarf / Haori / Floating Mecha Drones / Sage Scroll / Truth-Seeking Orbs / Hagoromo / Susanoo)
  if (fighterId === "naruto" && formIndex === 1) {
    // Toad Sage Mode: Flared Red Sage Coat + Giant Horizontal Summoning Scroll on Lower Back!
    g.limb(chestX - 2, chestY + 4, rig.hipX - 11 - rig.scarfWave, rig.hipY + 8, 4.0, 2, 3);
    g.limb(rig.hipX - 9, rig.hipY - 3, rig.hipX + 5, rig.hipY - 3, 3.5, 2, 3);
    g.rect(rig.hipX - 10, rig.hipY - 6, 3, 6, 13);
  } else if (fighterId === "naruto" && formIndex === 2) {
    // Six Paths Kurama Mode: Flowing Golden Chakra Cloak Tails + 5 Orbiting Black Truth-Seeking Orbs!
    g.limb(chestX - 2, chestY + 4, rig.hipX - 14 - rig.scarfWave, rig.hipY + 10, 4.2, 2, 5);
    const orbOffsets: Array<[number, number]> = [
      [-16, -8],
      [-12, -18],
      [0, -22],
      [12, -18],
      [15, -8],
    ];
    for (const [ox, oy] of orbOffsets) {
      g.disc(chestX + ox, chestY + oy, 2.6, 14);
      g.disc(chestX + ox, chestY + oy, 1.8, 1);
    }
  } else if (fighterId === "luffy") {
    if (formIndex === 1) {
      // Gear 4: Swirling Steam Cloud Ring floating behind shoulders + Straw Hat on back!
      g.arc(chestX, chestY - 2, 16, 11, -2.9, -0.25, 2.2, 13, 15);
      g.disc(chestX - 14, chestY + 2, 3.0, 13);
      g.disc(chestX + 13, chestY + 2, 2.8, 13);
    } else if (formIndex === 2) {
      // Gear 5 Sun God Nika: Iconic White Hagoromo Cloud Ribbon floating in an arch!
      g.arc(chestX, chestY - 4, 18, 13, -2.95, -0.2, 2.6, 15, 13);
      g.limb(chestX - 16, chestY + 3, chestX - 20 - rig.scarfWave, chestY + 11, 2.2, 15, 13);
      g.limb(chestX + 15, chestY + 3, chestX + 18, chestY + 10, 2.0, 15, 13);
    } else {
      // Base Captain Sash
      g.limb(rig.hipX - 3, rig.hipY, rig.hipX - 11 - rig.scarfWave, rig.hipY + 7, 1.8, 7, 3);
    }
  } else if (fighterId === "ichigo") {
    if (formIndex === 1) {
      // Bankai: Flowing Black-and-Crimson Tensa Zangetsu Coat Tails!
      g.limb(chestX - 3, chestY + 5, rig.hipX - 14 - rig.scarfWave, rig.hipY + 12, 4.6, 2, 5);
      g.limb(chestX - 2, chestY + 7, rig.hipX - 10 - rig.scarfWave, rig.hipY + 11, 2.4, 5, 7);
    } else if (formIndex === 2) {
      // Vasto Lorde Hollow: Tattered White/Black Cloak + Flowing Orange Mane!
      g.limb(chestX - 3, chestY + 2, rig.hipX - 15 - rig.scarfWave, rig.hipY + 10, 4.4, 2, 5);
      g.limb(headX - 4, headY, chestX - 13 - rig.scarfWave, chestY + 8, 3.0, 10, 12);
    } else {
      // Shikai: Back-slung White Sash Ribbon
      g.limb(chestX - 3, chestY + 2, rig.hipX - 11 - rig.scarfWave, rig.hipY + 5, 2.0, 5, 6);
    }
  } else if (fighterId === "sasuke") {
    if (formIndex === 2) {
      // Rinnegan Susanoo: Twin Ethereal Violet Chakra Wings behind shoulders!
      g.limb(chestX - 4, chestY + 2, chestX - 21 - rig.scarfWave, chestY - 12, 3.2, 14, 5);
      g.limb(chestX - 4, chestY + 6, chestX - 19 - rig.scarfWave, chestY + 2, 2.6, 14, 5);
      g.limb(chestX + 4, chestY + 1, chestX + 18, chestY - 11, 2.6, 14, 15);
    } else if (formIndex === 1) {
      // Mangekyo Sharingan: Curved Purple Susanoo Ribcage Energy Arc!
      g.arc(chestX, chestY + 4, 15, 16, -2.5, -0.6, 2.0, 14, 7);
    }
    // Purple Shimenawa Rope Bow + Kusanagi Scabbard at waist
    g.limb(rig.hipX - 4, rig.hipY, rig.hipX - 12 - rig.scarfWave, rig.hipY + 6, 2.4, 7, 5);
    g.limb(rig.hipX - 13, rig.hipY + 4, rig.hipX + 7, rig.hipY - 2, 1.4, 6, 5);
  } else if (fighterId === "gojo") {
    if (formIndex >= 1) {
      // Six Eyes Unsealed: Twin Floating Crystalline Limitless Infinity Rings!
      g.arc(chestX, chestY - 2, 18, 18, -2.8, -0.3, 1.6, 14, 15);
      g.disc(chestX - 15, chestY - 8 - (rig.scarfWave % 2), 2.4, 14);
      g.disc(chestX + 14, chestY - 10 + (rig.scarfWave % 2), 2.4, 15);
    }
  } else if (fighterId === "goku") {
    // Goku Navy Sash Belt Tails fluttering at hip
    g.limb(rig.hipX - 3, rig.hipY, rig.hipX - 11 - rig.scarfWave, rig.hipY + 7, 1.6, 5, 6);
  } else if (fighterId === "renji") {
    g.limb(
      chestX - 2,
      chestY + 2,
      chestX - 16 - rig.scarfWave,
      chestY + 5 - (rig.scarfWave >> 1),
      2.4,
      5,
      6,
    );
    g.limb(
      chestX - 15 - rig.scarfWave,
      chestY + 5 - (rig.scarfWave >> 1),
      chestX - 23 - rig.scarfWave,
      chestY + 10,
      1.7,
      7,
      5,
    );
  } else if (fighterId === "akira") {
    // Flared Haori Coat Cape + Scabbard at hip
    g.limb(chestX - 2, chestY + 4, rig.hipX - 11 - rig.scarfWave, rig.hipY + 9, 4.5, 3, 2);
    g.limb(rig.hipX - 14, rig.hipY + 5, rig.hipX + 8, rig.hipY - 2, 1.5, 6, 5);
  } else if (fighterId === "yuki") {
    // Two Floating Mecha Funnel Drones hovering behind shoulders!
    const f1x = chestX - 15;
    const f1y = chestY - 9 - (rig.scarfWave % 3);
    const f2x = chestX + 12;
    const f2y = chestY - 13 + (rig.scarfWave % 3);
    for (const [fx, fy] of [
      [f1x, f1y],
      [f2x, f2y],
    ]) {
      g.limb(fx - 4, fy, fx + 5, fy - 2, 2.4, 5, 6);
      g.rect(fx + 2, fy - 2, 4, 3, 14);
      g.set(fx + 5, fy - 1, 15);
    }
  } else {
    // Kairo martial belt sash tails
    g.limb(rig.hipX - 3, rig.hipY, rig.hipX - 12 - rig.scarfWave, rig.hipY + 8, 1.6, 7, 3);
  }

  // 2. Back Leg (Left leg in darker cel-shadow tone)
  const lKneeX = Math.round((rig.hipX + rig.lFoot[0]) * 0.5 + 2);
  const lKneeY = Math.round((rig.hipY + rig.lFoot[1]) * 0.5 - 2);
  g.limb(rig.hipX - 2, rig.hipY, lKneeX, lKneeY, 3.3, 3, 3);
  g.limb(lKneeX, lKneeY, rig.lFoot[0], rig.lFoot[1], 2.8, 6, 6);
  g.rect(rig.lFoot[0] - 2, rig.lFoot[1] - 2, 7, 4, 6);

  // 3. Back Arm
  const lElbowX = Math.round((chestX + rig.lHand[0]) * 0.5 - 2);
  const lElbowY = Math.round((chestY + rig.lHand[1]) * 0.5 + 3);
  g.limb(chestX - 2, chestY + 3, lElbowX, lElbowY, 2.5, 9, 9);
  g.limb(lElbowX, lElbowY, rig.lHand[0], rig.lHand[1], 2.3, 8, 9);
  g.disc(rig.lHand[0], rig.lHand[1], 2.5, 5);

  // 4. Torso & Character Outfit
  const torsoRadius = fighterId === "luffy" && formIndex === 1 ? 7.2 : 5.4;
  g.limb(rig.hipX, rig.hipY, chestX, chestY + 2, torsoRadius, 2, 3);
  g.limb(chestX + 1, chestY + 3, rig.hipX + 1, rig.hipY - 2, torsoRadius - 1.8, 4, 2);

  // Collar / Vest / Armor accents
  if (fighterId === "goku") {
    // Turtle Hermit Gi over Navy Blue Undershirt + Navy Sash Belt!
    g.rect(chestX - 4, chestY + 1, 8, 5, 5);
    g.rect(rig.hipX - 6, rig.hipY - 2, 12, 3, 5);
    // Small white Kame emblem circle on chest
    g.rect(chestX + 2, chestY + 5, 2, 2, 13);
  } else if (fighterId === "naruto") {
    // Shippuden Black Upper Jacket Yoke (or Six Paths Magatama markings in KCM!)
    g.rect(chestX - 5, chestY + 1, 10, 6, formIndex === 2 ? 1 : 5);
    g.rect(rig.hipX - 5, rig.hipY - 2, 11, 2, 5);
  } else if (fighterId === "luffy") {
    // Open pirate vest showing bare chest + iconic X-scar + yellow waist sash!
    g.rect(chestX - 2, chestY + 3, 6, 9, formIndex === 1 ? 5 : 8);
    // X-shaped chest scar
    g.set(chestX, chestY + 5, 9);
    g.set(chestX + 2, chestY + 5, 9);
    g.set(chestX + 1, chestY + 6, 9);
    g.set(chestX, chestY + 7, 9);
    g.set(chestX + 2, chestY + 7, 9);
    g.rect(rig.hipX - 6, rig.hipY - 2, 12, 3, 7);
  } else if (fighterId === "ichigo") {
    if (formIndex === 2) {
      // Vasto Lorde Hollow: Dark Hollow Hole on Center Chest!
      g.rect(chestX - 2, chestY + 2, 6, 9, 8);
      g.disc(chestX + 1, chestY + 6, 2.2, 1);
      g.rect(rig.hipX - 6, rig.hipY - 2, 12, 3, 5);
    } else {
      // Shihakusho White Diagonal Strap + Waist Sash
      g.limb(chestX - 4, chestY + 2, rig.hipX + 4, rig.hipY - 1, 1.8, 5, 13);
      g.rect(rig.hipX - 6, rig.hipY - 2, 12, 3, 5);
    }
  } else if (fighterId === "sasuke") {
    // High-collar open chest Uchiha shirt + thick Purple Rope Belt!
    g.rect(chestX - 1, chestY + 2, 4, 6, 8);
    g.rect(rig.hipX - 6, rig.hipY - 2, 13, 4, 7);
    g.rect(rig.hipX - 5, rig.hipY + 1, 10, 4, 5);
  } else if (fighterId === "gojo") {
    // Sleek High-Collar Tokyo Jujutsu Tech Jacket + Gold Button!
    g.rect(chestX - 5, chestY, 10, 12, 2);
    g.rect(chestX - 3, chestY - 1, 7, 3, 5);
    g.set(chestX + 2, chestY + 3, 7);
    g.rect(rig.hipX - 5, rig.hipY - 2, 11, 2, 5);
  } else if (fighterId === "kairo") {
    // V-neck martial gi + belt
    g.limb(chestX + 2, chestY + 1, chestX + 1, chestY + 8, 1.8, 8, 9);
    g.rect(rig.hipX - 6, rig.hipY - 2, 12, 3, 7);
  } else if (fighterId === "renji") {
    // Tactical high-collar shinobi vest
    g.rect(chestX - 5, chestY + 1, 11, 10, 5);
    g.rect(rig.hipX - 5, rig.hipY - 2, 11, 3, 7);
  } else if (fighterId === "akira") {
    // Crossed samurai kimono sash + crimson lapel
    g.limb(chestX - 3, chestY + 2, rig.hipX + 4, rig.hipY - 1, 1.6, 5, 6);
    g.rect(rig.hipX - 6, rig.hipY - 2, 12, 3, 7);
  } else {
    // Yuki mecha chest core & armored tassets
    g.rect(chestX - 4, chestY + 2, 9, 8, 5);
    g.disc(chestX + 2, chestY + 5, 2.0, 7);
    g.limb(rig.hipX - 4, rig.hipY, rig.hipX - 8, rig.hipY + 8, 2.4, 2, 3);
    g.limb(rig.hipX + 4, rig.hipY, rig.hipX + 8, rig.hipY + 8, 2.4, 4, 2);
  }

  // 5. Front Leg (Right leg with cel-highlight)
  const rKneeX = Math.round((rig.hipX + rig.rFoot[0]) * 0.5 + 3);
  const rKneeY = Math.round((rig.hipY + rig.rFoot[1]) * 0.5 - 2);
  const legMain = fighterId === "yuki" || fighterId === "luffy" || fighterId === "sasuke" ? 5 : 2;
  const legShad = fighterId === "yuki" || fighterId === "luffy" || fighterId === "sasuke" ? 6 : 3;
  g.limb(rig.hipX + 2, rig.hipY, rKneeX, rKneeY, 3.5, legMain, legShad);
  const shinMain =
    fighterId === "goku" || fighterId === "naruto" || fighterId === "ichigo" || fighterId === "gojo"
      ? 2
      : fighterId === "luffy"
        ? 8
        : 5;
  const shinShad =
    fighterId === "goku" || fighterId === "naruto" || fighterId === "ichigo" || fighterId === "gojo"
      ? 3
      : fighterId === "luffy"
        ? 9
        : 6;
  g.limb(rKneeX, rKneeY, rig.rFoot[0], rig.rFoot[1], 2.9, shinMain, shinShad);
  if (fighterId === "naruto") {
    g.rect(rKneeX - 1, rKneeY - 2, 4, 3, 13); // White kunai leg bandage
  }
  g.rect(
    rig.rFoot[0] - 2,
    rig.rFoot[1] - 2,
    8,
    4,
    fighterId === "goku" || fighterId === "gojo" ? 5 : 7,
  );

  // 6. Head & Hair
  drawHairAndHead(g, fighterId, headX, headY, pose, rig.scarfWave, formIndex);

  // 7. Front Arm & Weapons / Energy Effects
  const rElbowX = Math.round((chestX + rig.rHand[0]) * 0.5 - 1);
  const rElbowY = Math.round((chestY + rig.rHand[1]) * 0.5 + 2);
  const sleeveMain = fighterId === "kairo" || fighterId === "goku" ? 8 : 2;
  const sleeveShad = fighterId === "kairo" || fighterId === "goku" ? 9 : 3;
  g.limb(chestX + 2, chestY + 3, rElbowX, rElbowY, 2.7, sleeveMain, sleeveShad);
  if (fighterId === "goku") {
    // Navy blue shoulder sleeve cap
    g.disc(chestX + 3, chestY + 3, 3.0, 5);
  }
  const forearmMain = fighterId === "luffy" && formIndex === 1 ? 5 : 8;
  const forearmShad = fighterId === "luffy" && formIndex === 1 ? 1 : 9;
  g.limb(rElbowX, rElbowY, rig.rHand[0], rig.rHand[1], 2.4, forearmMain, forearmShad);

  // Luffy stretchy rubber fist extension on punch poses!
  if (
    fighterId === "luffy" &&
    (pose === "medium" || pose === "special_1" || pose === "special_2")
  ) {
    const extX = pose === "special_2" ? rig.rHand[0] + 6 : rig.rHand[0] + 14;
    const extY = pose === "special_2" ? rig.rHand[1] - 10 : rig.rHand[1];
    g.limb(rig.rHand[0], rig.rHand[1], extX, extY, 2.2, forearmMain, forearmShad);
    g.disc(extX, extY, formIndex >= 1 ? 5.2 : 3.8, formIndex === 1 ? 5 : formIndex === 2 ? 15 : 8);
  } else {
    g.disc(rig.rHand[0], rig.rHand[1], 2.8, fighterId === "goku" || fighterId === "gojo" ? 5 : 7);
  }

  // Blades: Katana for Akira, Zangetsu Cleaver/Tensa Zangetsu for Ichigo, Kusanagi for Sasuke, Kunai for Renji!
  if (fighterId === "akira" && rig.swordAngleDeg !== undefined) {
    const rad = (rig.swordAngleDeg * Math.PI) / 180;
    const tipX = rig.rHand[0] + Math.cos(rad) * 32;
    const tipY = rig.rHand[1] + Math.sin(rad) * 32;
    g.limb(rig.rHand[0], rig.rHand[1], tipX, tipY, 1.5, 13, 7);
  } else if (fighterId === "ichigo" && rig.swordAngleDeg !== undefined) {
    const rad = (rig.swordAngleDeg * Math.PI) / 180;
    const bladeLen = formIndex === 0 ? 34 : 36;
    const bladeThick = formIndex === 0 ? 2.8 : 1.7;
    const tipX = rig.rHand[0] + Math.cos(rad) * bladeLen;
    const tipY = rig.rHand[1] + Math.sin(rad) * bladeLen;
    g.limb(
      rig.rHand[0],
      rig.rHand[1],
      tipX,
      tipY,
      bladeThick,
      formIndex === 0 ? 13 : 1,
      formIndex === 0 ? 6 : 7,
    );
  } else if (fighterId === "sasuke" && rig.swordAngleDeg !== undefined) {
    const rad = (rig.swordAngleDeg * Math.PI) / 180;
    const tipX = rig.rHand[0] + Math.cos(rad) * 30;
    const tipY = rig.rHand[1] + Math.sin(rad) * 30;
    g.limb(rig.rHand[0], rig.rHand[1], tipX, tipY, 1.4, 13, 14);
  } else if (fighterId === "renji" && (pose === "medium" || pose === "special_1")) {
    g.limb(rig.rHand[0], rig.rHand[1], rig.rHand[0] + 11, rig.rHand[1] - 2, 1.3, 13, 6);
  }

  // Apply crisp 1px dark outline around character body BEFORE additive energy glow!
  g.applyAutoOutline();

  // 8. Post-outline Additive Pixel Energy & Slash Arcs
  const ox = SPRITE_ORIGIN_X;
  const oy = SPRITE_ORIGIN_Y;
  if ((fighterId === "akira" || fighterId === "ichigo" || fighterId === "sasuke") && rig.slashArc) {
    if (rig.slashArc === "mid") {
      g.arc(ox + 18, oy - 30, 26, 14, -0.9, 0.9, 2.2, 14, 15);
    } else if (rig.slashArc === "heavy" || rig.slashArc === "super") {
      g.arc(ox + 18, oy - 32, 34, 24, -1.3, 1.2, 3.0, 14, 15);
    } else if (rig.slashArc === "upper") {
      g.arc(ox + 12, oy - 38, 22, 32, -2.0, 0.4, 2.6, 14, 15);
    }
  } else if (fighterId === "naruto" && pose === "special_2") {
    // Swirling Rasengan sphere in Naruto's palm!
    g.disc(rig.rHand[0] + 6, rig.rHand[1] - 1, 6.2, 14);
    g.disc(rig.rHand[0] + 6, rig.rHand[1] - 1, 3.6, 15);
  } else if (
    fighterId === "gojo" &&
    (pose === "special_1" || pose === "special_2" || pose === "super_pose")
  ) {
    // Limitless Blue / Red / Hollow Purple cursed orb at fingertips!
    g.disc(rig.rHand[0] + 7, rig.rHand[1] - 1, pose === "super_pose" ? 8.0 : 5.8, 14);
    g.disc(rig.rHand[0] + 7, rig.rHand[1] - 1, pose === "super_pose" ? 4.4 : 3.0, 15);
  } else if (fighterId === "luffy" && (pose === "special_2" || pose === "super_pose")) {
    // Red Hawk / King Kong Gun fiery Haki shock ring!
    g.disc(rig.rHand[0] + 8, rig.rHand[1] - 6, 7.0, 14);
    g.disc(rig.rHand[0] + 8, rig.rHand[1] - 6, 3.8, 15);
  } else if (rig.kiCharge === "beam") {
    g.disc(rig.rHand[0] + 5, rig.rHand[1], 6.5, 14);
    g.disc(rig.rHand[0] + 5, rig.rHand[1], 3.5, 15);
  } else if (rig.kiCharge === "fist" && (pose === "special_2" || pose === "heavy")) {
    const gx = pose === "heavy" ? rig.rFoot[0] : rig.rHand[0];
    const gy = pose === "heavy" ? rig.rFoot[1] : rig.rHand[1];
    g.disc(gx + 2, gy, 4.5, 14);
    g.disc(gx + 2, gy, 2.2, 15);
  } else if (rig.kiCharge === "aura") {
    g.arc(ox, oy - 28, 22, 28, -2.6, -0.5, 1.8, 14, 15);
  }

  return g;
}

/** Map live FighterState to crisp animation PoseKey */
export function selectFighterPoseKey(fighter: FighterState, def: FighterDef): PoseKey {
  switch (fighter.status) {
    case "idle": {
      const idx = Math.floor(fighter.statusFrame / 9) % 4;
      return `idle_${idx}` as PoseKey;
    }
    case "walk_f": {
      const idx = Math.floor(fighter.statusFrame / 6) % 4;
      return `walk_f_${idx}` as PoseKey;
    }
    case "walk_b": {
      const idx = Math.floor(fighter.statusFrame / 8) % 2;
      return `walk_b_${idx}` as PoseKey;
    }
    case "crouch":
      return "crouch";
    case "jump_start":
      return "crouch";
    case "airborne":
      return fighter.vy >= 0 ? "jump_up" : "jump_fall";
    case "dash_f":
      return "dash_f";
    case "dash_b":
      return "dash_b";
    case "air_dash":
      return "air_dash";
    case "ki_charge":
      return "special_3";
    case "block_stand":
    case "block_air":
      return "block_stand";
    case "block_crouch":
      return "block_crouch";
    case "hitstun":
    case "throw_tech":
      return "hitstun";
    case "launch":
      return "launch";
    case "knockdown":
      return "knockdown";
    case "wakeup":
      return "wakeup";
    case "burst":
      return "special_2";
    case "victory":
      return "victory";
    case "ko":
      return "ko";
    case "attack": {
      const move = fighter.currentMoveId ? def.moves[fighter.currentMoveId] : undefined;
      if (!move) return "light";
      const key = move.animKey;
      if (key.includes("Super")) return "super_pose";
      if (key.includes("Special1")) return "special_1";
      if (key.includes("Special2")) return "special_2";
      if (key.includes("Special3")) return "special_3";
      if (key.includes("Heavy_katana")) return "katana_h";
      if (key.includes("Medium_katana")) return "katana_m";
      if (key.includes("Heavy")) return "heavy";
      if (key.includes("Medium")) return "medium";
      return "light";
    }
  }
}

export interface PrebakedFighterAtlas {
  readonly rightFrames: Readonly<Record<PoseKey, HTMLCanvasElement>>;
  readonly leftFrames: Readonly<Record<PoseKey, HTMLCanvasElement>>;
  readonly rightGhostFrames: Readonly<Record<PoseKey, HTMLCanvasElement>>;
  readonly leftGhostFrames: Readonly<Record<PoseKey, HTMLCanvasElement>>;
  readonly portrait: HTMLCanvasElement;
  readonly cutIn: HTMLCanvasElement;
}

const baseGridCache = new Map<string, PixelGrid>();
const browserAtlasCache = new Map<string, PrebakedFighterAtlas>();

export function getCachedPoseGrid(
  fighterId: string,
  pose: PoseKey,
  formIndex: number = 0,
): PixelGrid {
  const key = `${fighterId}:${pose}:f${formIndex}`;
  let grid = baseGridCache.get(key);
  if (!grid) {
    grid = compileFighterPoseGrid(fighterId, pose, formIndex);
    baseGridCache.set(key, grid);
  }
  return grid;
}

export function resolvePaletteForForm(
  basePal: FighterPalette,
  def: FighterDef,
  formIndex: number,
): FighterPalette {
  if (formIndex <= 0 || !def.forms || !def.forms[formIndex]) return basePal;
  const form = def.forms[formIndex];
  return {
    ...basePal,
    aura: form.auraColor || basePal.aura,
    hair: form.hairOverride || basePal.hair,
    primary: form.primaryOverride || basePal.primary,
    secondary: form.secondaryOverride || basePal.secondary,
    accent: form.accentOverride || basePal.accent,
  };
}

function makeCanvasFromBytes(w: number, h: number, bytes: Uint8ClampedArray): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (ctx) {
    const img = ctx.createImageData(w, h);
    img.data.set(bytes);
    ctx.putImageData(img, 0, 0);
  }
  return canvas;
}

function buildPortraitCanvas(
  fighterId: string,
  pal: FighterPalette,
  formIndex: number = 0,
): HTMLCanvasElement {
  const g = new PixelGrid(PORTRAIT_SIZE, PORTRAIT_SIZE);
  // Diagonal dark arcade backdrop + accent slash
  g.rect(0, 0, PORTRAIT_SIZE, PORTRAIT_SIZE, 3);
  g.limb(0, PORTRAIT_SIZE, PORTRAIT_SIZE, 8, 5, 6, 3);
  // Bust + close-up head
  g.limb(18, 39, 20, 27, 9, 2, 3);
  drawHairAndHead(g, fighterId, 20, 21, "idle_0", 1, formIndex);
  g.applyAutoOutline();
  const table = buildIndexedColorTable(pal);
  return makeCanvasFromBytes(PORTRAIT_SIZE, PORTRAIT_SIZE, g.toRgbaBytes(table, false));
}

function buildCutInCanvas(
  fighterId: string,
  pal: FighterPalette,
  formIndex: number = 0,
): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = CUTIN_W;
  canvas.height = CUTIN_H;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;
  ctx.imageSmoothingEnabled = false;

  // Dramatic diagonal speedline background
  ctx.fillStyle = "#090a10";
  ctx.fillRect(0, 0, CUTIN_W, CUTIN_H);
  ctx.fillStyle = pal.primary;
  ctx.fillRect(0, 4, CUTIN_W, CUTIN_H - 8);
  ctx.fillStyle = pal.aura;
  for (let y = 6; y < CUTIN_H - 6; y += 5) {
    ctx.fillRect((y * 13) % 45, y, 110, 1);
  }

  // Draw 2x scaled crisp pixel portrait on left side of cut-in
  const portrait = buildPortraitCanvas(fighterId, pal, formIndex);
  ctx.drawImage(portrait, 8, -14, 72, 72);

  // Crisp top & bottom borders
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 3, CUTIN_W, 2);
  ctx.fillRect(0, CUTIN_H - 5, CUTIN_W, 2);
  return canvas;
}

/**
 * Compile & cache all 33 poses (Right, Left, and Afterimage Ghost tints) + Portrait + Cut-In
 * ONCE per (Fighter + Palette + FormIndex). Zero per-pixel overhead during 60fps gameplay!
 */
export function getPrebakedFighterAtlas(
  def: FighterDef,
  paletteIndex: number,
  formIndex: number = 0,
): PrebakedFighterAtlas {
  const safeIdx =
    ((paletteIndex % def.palettes.length) + def.palettes.length) % def.palettes.length;
  const safeForm = def.forms ? Math.max(0, Math.min(def.forms.length - 1, formIndex)) : 0;
  const cacheKey = `${def.id}:${safeIdx}:f${safeForm}`;
  const cached = browserAtlasCache.get(cacheKey);
  if (cached) return cached;

  const pal = resolvePaletteForForm(def.palettes[safeIdx], def, safeForm);
  const table = buildIndexedColorTable(pal);
  const auraRgb = parseHex(pal.aura);
  const ghostTint: RGBA = [auraRgb[0], auraRgb[1], auraRgb[2], 145];

  const rightFrames = {} as Record<PoseKey, HTMLCanvasElement>;
  const leftFrames = {} as Record<PoseKey, HTMLCanvasElement>;
  const rightGhostFrames = {} as Record<PoseKey, HTMLCanvasElement>;
  const leftGhostFrames = {} as Record<PoseKey, HTMLCanvasElement>;

  for (const pose of ALL_POSE_KEYS) {
    const grid = getCachedPoseGrid(def.id, pose, safeForm);
    rightFrames[pose] = makeCanvasFromBytes(SPRITE_W, SPRITE_H, grid.toRgbaBytes(table, false));
    leftFrames[pose] = makeCanvasFromBytes(SPRITE_W, SPRITE_H, grid.toRgbaBytes(table, true));
    rightGhostFrames[pose] = makeCanvasFromBytes(
      SPRITE_W,
      SPRITE_H,
      grid.toRgbaBytes(table, false, ghostTint),
    );
    leftGhostFrames[pose] = makeCanvasFromBytes(
      SPRITE_W,
      SPRITE_H,
      grid.toRgbaBytes(table, true, ghostTint),
    );
  }

  const atlas: PrebakedFighterAtlas = {
    rightFrames,
    leftFrames,
    rightGhostFrames,
    leftGhostFrames,
    portrait: buildPortraitCanvas(def.id, pal, safeForm),
    cutIn: buildCutInCanvas(def.id, pal, safeForm),
  };

  browserAtlasCache.set(cacheKey, atlas);
  return atlas;
}

/** Blit a pre-baked sprite onto target 480x270 canvas aligned to fighter world foot (screenX, screenFootY) */
export function drawFighterSprite(
  ctx: CanvasRenderingContext2D,
  atlas: PrebakedFighterAtlas,
  pose: PoseKey,
  facing: Facing,
  screenX: number,
  screenFootY: number,
  scale: number = 1,
  isGhost: boolean = false,
): void {
  const bank = isGhost
    ? facing === 1
      ? atlas.rightGhostFrames
      : atlas.leftGhostFrames
    : facing === 1
      ? atlas.rightFrames
      : atlas.leftFrames;

  const img = bank[pose];
  const anchorX = facing === 1 ? SPRITE_ORIGIN_X : SPRITE_W - SPRITE_ORIGIN_X;
  const drawW = Math.round(SPRITE_W * scale);
  const drawH = Math.round(SPRITE_H * scale);
  const drawX = Math.round(screenX - anchorX * scale);
  const drawY = Math.round(screenFootY - SPRITE_ORIGIN_Y * scale);

  ctx.drawImage(img, drawX, drawY, drawW, drawH);
}
