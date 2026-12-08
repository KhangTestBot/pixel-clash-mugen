import { fp, fpAbs, GROUND_Y } from "./fixed";
import { INPUT_BITS } from "./input";
import { nextRandomInt } from "./prng";
import type { FighterDef, MatchState, PlayerSlot } from "./types";

export type AiDifficulty = "easy" | "normal" | "boss";

/**
 * Deterministic 3-Tier Arcade CPU AI
 * Uses a local hash seed derived strictly from (state.frame, slot, state.rngState)
 * so AI decisions never mutate MatchState.rngState out-of-band and remain 100% replayable!
 */
export function computeCpuInputMask(
  state: MatchState,
  botSlot: PlayerSlot,
  botDef: FighterDef,
  difficulty: AiDifficulty,
): number {
  if (state.roundPhase !== "fighting") return 0;

  const bot = state.fighters[botSlot];
  const oppSlot: PlayerSlot = botSlot === 0 ? 1 : 0;
  const opp = state.fighters[oppSlot];

  // Deterministic per-frame decision RNG (does NOT mutate MatchState)
  const decisionRng = {
    rngState: ((state.frame * 2654435761) ^ (botSlot * 0x9e3779b9) ^ state.rngState) >>> 0,
  };
  const roll = nextRandomInt(decisionRng, 1, 100);

  const towardBit = bot.x <= opp.x ? INPUT_BITS.RIGHT : INPUT_BITS.LEFT;
  const awayBit = bot.x <= opp.x ? INPUT_BITS.LEFT : INPUT_BITS.RIGHT;
  const dist = fpAbs(opp.x - bot.x);

  // Always use Simple Mode bit for clean deterministic special triggers alongside motions
  const mask = INPUT_BITS.SIMPLE_MODE;

  // 1. Defensive Burst when trapped in heavy combo at low/mid HP (Normal & Boss)
  if (
    (bot.status === "hitstun" || bot.status === "launch") &&
    bot.burstAvailable &&
    bot.burstMeter >= 1000
  ) {
    if (difficulty === "boss" && bot.comboCounter >= 3 && bot.hp < bot.maxHp * 0.65) {
      return mask | INPUT_BITS.BURST;
    }
    if (
      difficulty === "normal" &&
      bot.comboCounter >= 4 &&
      bot.hp < bot.maxHp * 0.4 &&
      roll <= 25
    ) {
      return mask | INPUT_BITS.BURST;
    }
  }

  // Hold attack button during air launch so CPU performs Air Ukemi once stun ends!
  if (bot.status === "launch" && bot.stunRemaining <= 2 && difficulty !== "easy") {
    return mask | INPUT_BITS.L;
  }

  // 2. Active Gatling / Air Combo Continuation when bot's current attack already connected!
  if (bot.status === "attack" && bot.moveConnected && !bot.moveWasBlocked) {
    const moveId = bot.currentMoveId ?? "";
    if (difficulty === "easy") {
      if (moveId === "stand_l" && roll <= 35) return mask | INPUT_BITS.M;
      return mask;
    }

    if (moveId === "stand_l" || moveId === "crouch_l") {
      return mask | INPUT_BITS.M;
    }
    if (moveId === "stand_m" || moveId === "crouch_m") {
      return difficulty === "boss" && dist < fp(52)
        ? mask | INPUT_BITS.DOWN | INPUT_BITS.H
        : mask | INPUT_BITS.H;
    }
    if (moveId === "crouch_h") {
      // Boss Jump-Cancels 2H Launcher into Air Combo!
      if (difficulty === "boss") {
        return mask | INPUT_BITS.UP | towardBit;
      }
      return mask | towardBit | INPUT_BITS.S;
    }
    if (moveId === "air_l") return mask | INPUT_BITS.M;
    if (moveId === "air_m") return mask | INPUT_BITS.H;
    if (moveId === "stand_h") {
      if (bot.meter >= 3000 && difficulty === "boss") {
        return mask | INPUT_BITS.DOWN | INPUT_BITS.SUPER;
      }
      if (bot.meter >= 1000 && roll <= (difficulty === "boss" ? 75 : 40)) {
        return mask | INPUT_BITS.SUPER;
      }
      return mask | towardBit | INPUT_BITS.S;
    }
  }

  // 3. Reactive Guard against incoming melee attacks or close projectiles
  const incomingProjectile = state.projectiles.some(
    (p) => p.owner === oppSlot && fpAbs(p.x - bot.x) < fp(78),
  );
  const oppAttackingNear = opp.status === "attack" && dist < fp(105);

  if (incomingProjectile || oppAttackingNear) {
    const blockChance = difficulty === "boss" ? 82 : difficulty === "normal" ? 52 : 22;
    if (roll <= blockChance) {
      // Detect low vs overhead smartly on Boss difficulty
      const oppMove = opp.currentMoveId ?? "";
      const isLow = oppMove.includes("crouch_l") || oppMove.includes("crouch_m");
      const isOverhead = oppMove.includes("cmd_6m") || opp.y > GROUND_Y;
      if (difficulty === "boss") {
        return isLow
          ? mask | awayBit | INPUT_BITS.DOWN
          : isOverhead
            ? mask | awayBit
            : mask | awayBit | INPUT_BITS.DOWN;
      }
      return state.frame % 24 < 12 ? mask | awayBit | INPUT_BITS.DOWN : mask | awayBit;
    }
  }

  // 4. Anti-Air Reaction when opponent jumps in close (Normal & Boss)
  if (opp.y > fp(28) && dist < fp(85) && bot.y === GROUND_Y) {
    if (difficulty === "boss" && roll <= 55) {
      return mask | towardBit | INPUT_BITS.S; // 623S Anti-Air Special!
    }
    if (difficulty === "normal" && roll <= 25) {
      return mask | INPUT_BITS.DOWN | INPUT_BITS.H; // 2H Anti-Air Launcher
    }
  }

  // 4.5. In-Battle Transformation Awakening (Goku SSJ/MUI & Naruto Sage/Kurama) when at safe mid/far spacing!
  if (
    bot.y === GROUND_Y &&
    dist > fp(88) &&
    botDef.forms &&
    bot.formIndex + 1 < botDef.forms.length &&
    difficulty !== "easy"
  ) {
    const neededMeter = bot.formIndex === 0 ? 1000 : 2000;
    if (bot.meter >= neededMeter && roll <= (difficulty === "boss" ? 55 : 28)) {
      return mask | INPUT_BITS.DOWN | INPUT_BITS.S;
    }
  }

  // 5. Airborne offensive follow-up
  if (bot.y > GROUND_Y) {
    if (dist < fp(58)) {
      if (bot.vy > 0) return mask | INPUT_BITS.L;
      return mask | INPUT_BITS.M;
    }
    if (botDef.id === "renji" && dist > fp(110) && roll <= 12) {
      return mask | INPUT_BITS.S; // Air Kunai
    }
    return mask | towardBit;
  }

  // 6. Throttle action cadence on Easy/Normal so lower tiers feel natural & beatable
  const cadenceMod = difficulty === "easy" ? 18 : difficulty === "normal" ? 9 : 4;
  const canInitiateOffense = state.frame % cadenceMod === 0;

  // Zoner spacing logic (Yuki & Gojo prefer keeping distance; Renji/Ichigo/Luffy rush down)
  const isZoner = botDef.id === "yuki" || botDef.id === "gojo";
  const isRushdown = botDef.id === "renji" || botDef.id === "ichigo" || botDef.id === "luffy";

  if (dist > fp(135)) {
    if (canInitiateOffense) {
      if (isZoner && roll <= 55) {
        return roll <= 25 ? mask | awayBit | INPUT_BITS.S : mask | INPUT_BITS.S;
      }
      if (isRushdown && roll <= (difficulty === "boss" ? 50 : 25)) {
        return mask | towardBit | INPUT_BITS.DASH;
      }
      if (roll <= 22) {
        return mask | INPUT_BITS.S; // Neutral projectile / poke
      }
    }
    return isZoner && dist < fp(175) ? mask : mask | towardBit;
  }

  if (dist > fp(62)) {
    if (!canInitiateOffense) {
      return mask | towardBit;
    }
    if (difficulty === "boss" && bot.meter >= 3000 && opp.status === "attack" && roll <= 45) {
      return mask | INPUT_BITS.DOWN | INPUT_BITS.SUPER; // Whiff-punish Ultimate!
    }
    if (roll <= 25) return mask | INPUT_BITS.M;
    if (roll <= 42) return mask | INPUT_BITS.H;
    if (roll <= 56) return mask | towardBit | INPUT_BITS.DASH;
    if (roll <= 66) return mask | INPUT_BITS.UP | towardBit;
    return mask | towardBit;
  }

  // Close-quarters combat (dist <= 62px)
  if (!canInitiateOffense) {
    return roll <= 35 ? mask | awayBit | INPUT_BITS.DOWN : mask;
  }

  // Close-range mixups: Throw, Low 2L, Overhead 6M, Jab 5L, or Super!
  const oppBlocking = opp.status === "block_stand" || opp.status === "block_crouch";
  if (oppBlocking && difficulty !== "easy") {
    if (roll <= 32 && dist <= fp(34)) {
      return mask | INPUT_BITS.L | INPUT_BITS.M; // Throw the turtle!
    }
    if (opp.status === "block_crouch" && roll <= 62) {
      return mask | towardBit | INPUT_BITS.M; // 6M Overhead!
    }
    if (opp.status === "block_stand" && roll <= 62) {
      return mask | INPUT_BITS.DOWN | INPUT_BITS.L; // 2L Low!
    }
  }

  if (bot.meter >= 1000 && roll <= (difficulty === "boss" ? 20 : 8)) {
    return mask | INPUT_BITS.SUPER;
  }
  if (roll <= 45) return mask | INPUT_BITS.L;
  if (roll <= 70) return mask | INPUT_BITS.DOWN | INPUT_BITS.L;
  if (roll <= 88) return mask | INPUT_BITS.M;
  return mask | towardBit | INPUT_BITS.S;
}
