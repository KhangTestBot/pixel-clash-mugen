/**
 * Deterministic Fixed-Point Arithmetic & AABB Geometry (Zero Floating-Point Drift)
 * 1 pixel in 480x270 internal arcade space = 1000 fixed-point units (milli-pixels).
 */

export const FP_SCALE = 1000;

export const INTERNAL_WIDTH = 480;
export const INTERNAL_HEIGHT = 270;

/** Total scrollable MUGEN stage width in pixels (-360px .. +360px) */
export const STAGE_WIDTH_PX = 720;
export const STAGE_HALF_WIDTH = (STAGE_WIDTH_PX / 2) * FP_SCALE; // 360_000
export const MAX_FIGHTER_SEPARATION = 420 * FP_SCALE; // Camera max horizontal span
export const GROUND_Y = 0; // y = 0 is floor; y > 0 is altitude above ground
export const GROUND_SCREEN_Y = 236; // Baseline Y pixel on 480x270 canvas

export type Facing = 1 | -1;

/** Local box authored facing right (+1), relative to fighter (x, y) */
export interface LocalBox {
  /** Horizontal start from fighter X when facing right (+1), in milli-pixels */
  readonly x: number;
  /** Bottom altitude offset from fighter Y, in milli-pixels */
  readonly y: number;
  /** Width in milli-pixels (> 0) */
  readonly w: number;
  /** Height in milli-pixels (> 0) */
  readonly h: number;
}

/** World-space axis-aligned bounding box in milli-pixels */
export interface WorldBox {
  readonly minX: number;
  readonly maxX: number;
  readonly minY: number;
  readonly maxY: number;
}

/** Convert integer/decimal pixels to integer fixed-point units (use at authoring time) */
export function fp(px: number): number {
  return Math.round(px * FP_SCALE);
}

/** Convert fixed-point units to float pixels (ONLY for Canvas/HUD rendering) */
export function toPx(fixedValue: number): number {
  return fixedValue / FP_SCALE;
}

/** Integer truncation multiply: (a * b) / 1000 */
export function fpMul(a: number, b: number): number {
  return Math.trunc((a * b) / FP_SCALE);
}

/** Integer permille scaling: (value * permille) / 1000 */
export function scalePermille(value: number, permille: number): number {
  return Math.trunc((value * permille) / 1000);
}

/** Integer division: (a * 1000) / b */
export function fpDiv(a: number, b: number): number {
  if (b === 0) return 0;
  return Math.trunc((a * FP_SCALE) / b);
}

export function fpClamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value | 0;
}

export function fpAbs(value: number): number {
  return value < 0 ? -value : value;
}

export function fpSign(value: number): -1 | 0 | 1 {
  if (value > 0) return 1;
  if (value < 0) return -1;
  return 0;
}

/** Deterministic integer linear interpolation using permille t in [0..1000] */
export function fpLerp(a: number, b: number, tPermille: number): number {
  const clamped = fpClamp(tPermille, 0, 1000);
  return (a + Math.trunc(((b - a) * clamped) / 1000)) | 0;
}

/** Project a facing-relative LocalBox into world AABB coordinates */
export function toWorldBox(
  originX: number,
  originY: number,
  facing: Facing,
  box: LocalBox,
): WorldBox {
  const minX = facing === 1 ? originX + box.x : originX - box.x - box.w;
  const maxX = facing === 1 ? originX + box.x + box.w : originX - box.x;
  const minY = originY + box.y;
  const maxY = originY + box.y + box.h;
  return { minX, maxX, minY, maxY };
}

/** Strict open-interval AABB overlap check */
export function boxesOverlap(a: WorldBox, b: WorldBox): boolean {
  return a.minX < b.maxX && a.maxX > b.minX && a.minY < b.maxY && a.maxY > b.minY;
}

/** Midpoint of intersection between two overlapping WorldBoxes (for hitspark spawn) */
export function overlapMidpoint(a: WorldBox, b: WorldBox): { x: number; y: number } {
  const left = a.minX > b.minX ? a.minX : b.minX;
  const right = a.maxX < b.maxX ? a.maxX : b.maxX;
  const bottom = a.minY > b.minY ? a.minY : b.minY;
  const top = a.maxY < b.maxY ? a.maxY : b.maxY;
  return {
    x: ((left + right) >> 1) | 0,
    y: ((bottom + top) >> 1) | 0,
  };
}
