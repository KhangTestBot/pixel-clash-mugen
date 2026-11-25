import {
  boxesOverlap,
  fpClamp,
  MAX_FIGHTER_SEPARATION,
  STAGE_HALF_WIDTH,
  toWorldBox,
  type Facing,
  type WorldBox,
} from "./fixed";
import { refreshHistoryDirections } from "./input";
import type { FighterDef, FighterState, HitWindow } from "./types";

export interface ActiveHitboxGroup {
  readonly windowIndex: number;
  readonly window: HitWindow;
  readonly boxes: readonly WorldBox[];
}

export function getFighterPushbox(fighter: FighterState, def: FighterDef): WorldBox {
  return toWorldBox(fighter.x, fighter.y, fighter.facing, def.pushbox);
}

export function getFighterHurtboxes(
  fighter: FighterState,
  def: FighterDef,
  ignoreStrikeInvuln: boolean = false,
): WorldBox[] {
  if (fighter.invulnFramesRemaining > 0) return [];
  if (!ignoreStrikeInvuln && fighter.strikeInvulnFramesRemaining > 0) return [];
  if (fighter.status === "knockdown" || fighter.status === "ko") return [];

  if (fighter.status === "attack" && fighter.currentMoveId) {
    const move = def.moves[fighter.currentMoveId];
    if (move?.invulnerable) {
      const f = fighter.moveFrame;
      if (f >= move.invulnerable.startFrame && f <= move.invulnerable.endFrame) {
        if (!move.invulnerable.strikeOnly || !ignoreStrikeInvuln) {
          return [];
        }
      }
    }
    if (move?.hurtboxOverride && move.hurtboxOverride.length > 0) {
      return move.hurtboxOverride.map((b) => toWorldBox(fighter.x, fighter.y, fighter.facing, b));
    }
  }

  const source =
    fighter.y > 0
      ? def.airHurtboxes
      : fighter.status === "crouch" || fighter.status === "block_crouch"
        ? def.crouchingHurtboxes
        : def.standingHurtboxes;

  return source.map((b) => toWorldBox(fighter.x, fighter.y, fighter.facing, b));
}

export function getFighterActiveHitboxes(
  fighter: FighterState,
  def: FighterDef,
): ActiveHitboxGroup[] {
  if (fighter.status !== "attack" || !fighter.currentMoveId) return [];
  const move = def.moves[fighter.currentMoveId];
  if (!move) return [];

  const groups: ActiveHitboxGroup[] = [];
  for (let i = 0; i < move.hitWindows.length; i++) {
    if ((fighter.moveHitWindowMask & (1 << i)) !== 0) continue;
    const win = move.hitWindows[i];
    if (fighter.moveFrame >= win.startFrame && fighter.moveFrame <= win.endFrame) {
      groups.push({
        windowIndex: i,
        window: win,
        boxes: win.hitboxes.map((b) => toWorldBox(fighter.x, fighter.y, fighter.facing, b)),
      });
    }
  }
  return groups;
}

const AUTO_TURN_STATUSES = new Set([
  "idle",
  "walk_f",
  "walk_b",
  "crouch",
  "block_stand",
  "block_crouch",
]);

/** Update facing when grounded in neutral/block states and refresh buffered directions */
export function updateAutoFacing(f0: FighterState, f1: FighterState): void {
  if (f0.x !== f1.x) {
    const desired0: Facing = f0.x < f1.x ? 1 : -1;
    const desired1: Facing = f1.x < f0.x ? 1 : -1;
    if (AUTO_TURN_STATUSES.has(f0.status) && f0.facing !== desired0) {
      f0.facing = desired0;
      refreshHistoryDirections(f0.inputHistory, desired0);
    }
    if (AUTO_TURN_STATUSES.has(f1.status) && f1.facing !== desired1) {
      f1.facing = desired1;
      refreshHistoryDirections(f1.inputHistory, desired1);
    }
  }
}

/**
 * Resolve stage bounds, maximum camera tether distance, and symmetric pushbox separation
 * with authentic MUGEN/SF corner pushback transfer.
 */
export function resolvePushboxesAndBounds(
  f0: FighterState,
  def0: FighterDef,
  f1: FighterState,
  def1: FighterDef,
): void {
  const halfPush0 = (def0.pushbox.w >> 1) | 0;
  const halfPush1 = (def1.pushbox.w >> 1) | 0;
  const minX0 = -STAGE_HALF_WIDTH + halfPush0;
  const maxX0 = STAGE_HALF_WIDTH - halfPush0;
  const minX1 = -STAGE_HALF_WIDTH + halfPush1;
  const maxX1 = STAGE_HALF_WIDTH - halfPush1;

  f0.x = fpClamp(f0.x, minX0, maxX0);
  f1.x = fpClamp(f1.x, minX1, maxX1);

  // Enforce max horizontal camera span so neither fighter walks off-screen
  const dist = f1.x - f0.x;
  if (dist > MAX_FIGHTER_SEPARATION) {
    const excess = ((dist - MAX_FIGHTER_SEPARATION) >> 1) | 0;
    f0.x += excess;
    f1.x -= excess;
  } else if (dist < -MAX_FIGHTER_SEPARATION) {
    const excess = ((-dist - MAX_FIGHTER_SEPARATION) >> 1) | 0;
    f0.x -= excess;
    f1.x += excess;
  }

  // Pushbox AABB check
  const box0 = getFighterPushbox(f0, def0);
  const box1 = getFighterPushbox(f1, def1);
  if (!boxesOverlap(box0, box1)) return;

  const overlapLeft = box0.maxX - box1.minX;
  const overlapRight = box1.maxX - box0.minX;
  const overlapX = overlapLeft < overlapRight ? overlapLeft : overlapRight;
  if (overlapX <= 0) return;

  // Determine left/right push order deterministically
  let f0IsLeft: boolean;
  if (f0.x < f1.x) {
    f0IsLeft = true;
  } else if (f0.x > f1.x) {
    f0IsLeft = false;
  } else {
    f0IsLeft = f0.facing === 1;
  }

  const half = (overlapX >> 1) | 0;
  const rem = overlapX - half;

  if (f0IsLeft) {
    const target0 = f0.x - half;
    const clamped0 = fpClamp(target0, minX0, maxX0);
    const blocked0 = clamped0 - target0; // >= 0 if left wall blocked f0

    const target1 = f1.x + rem + blocked0;
    const clamped1 = fpClamp(target1, minX1, maxX1);
    const blocked1 = target1 - clamped1; // >= 0 if right wall blocked f1

    f0.x = fpClamp(clamped0 - blocked1, minX0, maxX0);
    f1.x = clamped1;
  } else {
    const target1 = f1.x - half;
    const clamped1 = fpClamp(target1, minX1, maxX1);
    const blocked1 = clamped1 - target1;

    const target0 = f0.x + rem + blocked1;
    const clamped0 = fpClamp(target0, minX0, maxX0);
    const blocked0 = target0 - clamped0;

    f1.x = fpClamp(clamped1 - blocked0, minX1, maxX1);
    f0.x = clamped0;
  }
}
