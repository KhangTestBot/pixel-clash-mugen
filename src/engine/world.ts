import {
  getFighterActiveHitboxes,
  getFighterHurtboxes,
  resolvePushboxesAndBounds,
  updateAutoFacing,
} from "./collision";
import {
  boxesOverlap,
  fp,
  fpAbs,
  fpClamp,
  fpLerp,
  GROUND_Y,
  overlapMidpoint,
  scalePermille,
  STAGE_HALF_WIDTH,
  toWorldBox,
} from "./fixed";
import { INPUT_BITS, maskToNumpadDirection, pushInputBuffer, wasChordBuffered } from "./input";
import {
  addMeter,
  createInitialFighterState,
  MAX_BURST,
  resetFighterForNextRound,
  startMove,
  stepFighterState,
} from "./fighter";
import type {
  FighterDef,
  FighterState,
  HitLevel,
  MatchState,
  MoveDef,
  NumpadDirection,
  PlayerSlot,
} from "./types";

export const ROUND_TIME_FRAMES = 99 * 60; // 99 arcade seconds @ 60Hz
export const INTRO_FRAMES = 75;
export const ROUND_OVER_FRAMES = 110;
export const MAX_VISUAL_EVENTS = 24;

export type FighterRegistry = Readonly<Record<string, FighterDef>>;

export interface CreateMatchOptions {
  readonly p1FighterId: string;
  readonly p2FighterId: string;
  readonly p1Palette?: number;
  readonly p2Palette?: number;
  readonly stageId?: string;
  readonly seed?: number;
  readonly roundsToWin?: number;
  readonly skipIntro?: boolean;
}

export function createMatchState(
  registry: FighterRegistry,
  options: CreateMatchOptions,
): MatchState {
  const def0 = registry[options.p1FighterId];
  const def1 = registry[options.p2FighterId];
  if (!def0 || !def1) {
    throw new Error(
      `Unknown fighter id in createMatchState: ${options.p1FighterId} vs ${options.p2FighterId}`,
    );
  }

  return {
    frame: 0,
    rngState: (options.seed ?? 0x4d554745) >>> 0,
    stageId: options.stageId ?? "shibuya_rooftop",
    roundNumber: 1,
    roundsToWin: options.roundsToWin ?? 2,
    wins: [0, 0],
    roundPhase: options.skipIntro ? "fighting" : "intro",
    phaseTimerFrames: options.skipIntro ? 0 : INTRO_FRAMES,
    timerFrames: ROUND_TIME_FRAMES,
    hitstopFrames: 0,
    superFlashFrames: 0,
    superFlashOwner: null,
    superFlashTitle: "",
    firstAttackAwarded: false,
    nextProjectileId: 1,
    fighters: [
      createInitialFighterState(0, def0, options.p1Palette ?? 0),
      createInitialFighterState(
        1,
        def1,
        options.p2Palette ?? (options.p1FighterId === options.p2FighterId ? 1 : 0),
      ),
    ],
    projectiles: [],
    camera: {
      x: 0,
      y: 0,
      zoomPermille: 1000,
      shakeFrames: 0,
      shakeIntensity: 0,
    },
    events: [],
  };
}

interface PendingStrikeHit {
  attackerSlot: PlayerSlot;
  defenderSlot: PlayerSlot;
  move: MoveDef;
  windowIndex: number;
  damage: number;
  knockbackX: number;
  knockbackY: number;
  impactX: number;
  impactY: number;
}

function canDefenderBlock(
  defender: FighterState,
  defenderDir: NumpadDirection,
  hitLevel: HitLevel,
): "none" | "stand" | "crouch" | "air" {
  if (hitLevel === "unblockable" || hitLevel === "throw") return "none";

  const canGuardStatus =
    defender.status === "idle" ||
    defender.status === "walk_b" ||
    defender.status === "crouch" ||
    defender.status === "airborne" ||
    defender.status === "block_stand" ||
    defender.status === "block_crouch" ||
    defender.status === "block_air";

  if (!canGuardStatus) return "none";

  const holdingBack = defenderDir === 4 || defenderDir === 7;
  const holdingDownBack = defenderDir === 1;

  if (defender.y > GROUND_Y) {
    if (holdingBack || holdingDownBack) return "air";
    return "none";
  }

  if (holdingDownBack) {
    // Low guard blocks low/mid/high, loses to overhead!
    return hitLevel === "overhead" ? "none" : "crouch";
  }
  if (holdingBack) {
    // Standing guard blocks high/mid/overhead, loses to low!
    return hitLevel === "low" ? "none" : "stand";
  }
  return "none";
}

function applyConnectedHit(
  state: MatchState,
  attacker: FighterState,
  defender: FighterState,
  attackerDef: FighterDef,
  defenderDef: FighterDef,
  defenderDir: NumpadDirection,
  defenderMask: number,
  params: {
    move?: MoveDef;
    damage: number;
    chipDamage: number;
    minScalingPermille: number;
    prorationPermille: number;
    hitLevel: HitLevel;
    hitstun: number;
    blockstun: number;
    hitstop: number;
    knockbackX: number;
    knockbackY: number;
    launches: boolean;
    wallBounce: boolean;
    groundBounce: boolean;
    hardKnockdown: boolean;
    meterGainHit: number;
    impactX: number;
    impactY: number;
    isSlash: boolean;
  },
): void {
  // Check Counter Stance (e.g. Akira Iaijutsu / Renji Substitution!)
  if (
    defender.status === "attack" &&
    defender.currentMoveId &&
    params.hitLevel !== "throw" &&
    params.hitLevel !== "unblockable"
  ) {
    const defMove = defenderDef.moves[defender.currentMoveId];
    if (
      defMove?.counterWindow &&
      defender.moveFrame >= defMove.counterWindow.startFrame &&
      defender.moveFrame <= defMove.counterWindow.endFrame
    ) {
      const followup = defenderDef.moves[defMove.counterWindow.followupMoveId];
      if (followup) {
        defender.invulnFramesRemaining = 14;
        startMove(state, defender, defenderDef, followup);
        state.hitstopFrames = Math.max(state.hitstopFrames, 8);
        state.events.push({
          frame: state.frame,
          kind: "callout",
          x: defender.x,
          y: defender.y + fp(46),
          slot: defender.slot,
          callout: "REVERSAL",
        });
        return;
      }
    }
  }

  // Throw Tech check (7-frame window or simultaneous L+M)
  if (params.hitLevel === "throw") {
    const techAttempt =
      wasChordBuffered(defender.inputHistory, state.frame, INPUT_BITS.L, INPUT_BITS.M, 6) ||
      (defenderMask & (INPUT_BITS.L | INPUT_BITS.M)) === (INPUT_BITS.L | INPUT_BITS.M);

    if (
      techAttempt &&
      defender.status !== "hitstun" &&
      defender.status !== "launch" &&
      defender.y === GROUND_Y
    ) {
      const sepDir = attacker.x <= defender.x ? -1 : 1;
      attacker.status = "throw_tech";
      attacker.statusFrame = 0;
      attacker.currentMoveId = null;
      attacker.vx = sepDir * fp(6.5);

      defender.status = "throw_tech";
      defender.statusFrame = 0;
      defender.currentMoveId = null;
      defender.vx = -sepDir * fp(6.5);

      state.hitstopFrames = Math.max(state.hitstopFrames, 6);
      state.events.push({
        frame: state.frame,
        kind: "callout",
        x: params.impactX,
        y: params.impactY,
        slot: defender.slot,
        callout: "THROW_TECH",
      });
      return;
    }
  }

  const blockType = canDefenderBlock(defender, defenderDir, params.hitLevel);
  const pushDir = attacker.x <= defender.x ? 1 : -1;

  if (blockType !== "none") {
    // Blocked! Chip damage cannot KO unless move is Super/Ultimate? Classic MUGEN allows chip or leaves 1 HP. Let's leave min 1 HP on normal/special chip, allow KO on Super/Ultimate!
    const canChipKo = params.move?.kind === "super" || params.move?.kind === "ultimate";
    const nextHp = defender.hp - params.chipDamage;
    defender.hp = canChipKo ? Math.max(0, nextHp) : Math.max(1, nextHp);
    defender.status =
      blockType === "air" ? "block_air" : blockType === "crouch" ? "block_crouch" : "block_stand";
    defender.statusFrame = 0;
    defender.currentMoveId = null;
    defender.stunRemaining = params.blockstun;
    defender.vx = pushDir * scalePermille(params.knockbackX, 750);

    // Corner pushback transfers recoil to grounded attacker
    const wallEdge = STAGE_HALF_WIDTH - (defenderDef.pushbox.w >> 1) - fp(4);
    if (fpAbs(defender.x) >= wallEdge && attacker.y === GROUND_Y) {
      attacker.vx = -pushDir * scalePermille(params.knockbackX, 700);
    }

    attacker.moveConnected = true;
    attacker.moveWasBlocked = true;
    if (params.move) {
      const remainingRecovery = Math.max(1, params.move.totalFrames - attacker.moveFrame);
      attacker.lastFrameAdvantage = params.blockstun - remainingRecovery;
    }

    addMeter(attacker, Math.trunc(params.meterGainHit * 0.45));
    addMeter(defender, 55);
    state.hitstopFrames = Math.max(state.hitstopFrames, Math.max(3, params.hitstop - 2));
    state.events.push({
      frame: state.frame,
      kind: "blockspark",
      x: params.impactX,
      y: params.impactY,
      slot: attacker.slot,
    });
    return;
  }

  // Clean Hit! Check Counter / Punish / First Attack callouts
  const wasCounter = defender.status === "attack" && defender.moveFrame <= 14;
  const wasPunish = defender.status === "attack" && defender.moveFrame > 14;

  if (!state.firstAttackAwarded) {
    state.firstAttackAwarded = true;
    addMeter(attacker, 150);
    state.events.push({
      frame: state.frame,
      kind: "callout",
      x: attacker.x,
      y: attacker.y + fp(48),
      slot: attacker.slot,
      callout: "FIRST_ATTACK",
    });
  } else if (wasCounter) {
    state.events.push({
      frame: state.frame,
      kind: "callout",
      x: defender.x,
      y: defender.y + fp(48),
      slot: attacker.slot,
      callout: "COUNTER",
    });
  } else if (wasPunish) {
    state.events.push({
      frame: state.frame,
      kind: "callout",
      x: defender.x,
      y: defender.y + fp(48),
      slot: attacker.slot,
      callout: "PUNISH",
    });
  }

  // Reset combo scaling if defender wasn't already in hitstun/launch
  if (defender.status !== "hitstun" && defender.status !== "launch") {
    defender.comboCounter = 0;
    defender.comboDamage = 0;
    defender.comboScalingPermille = 1000;
  }

  const formDef = attackerDef.forms?.[attacker.formIndex];
  const formDmgMul = formDef ? formDef.damageMulPermille : 1000;
  const installMul = attacker.installFramesRemaining > 0 ? 1150 : 1000;
  const counterMul = wasCounter ? 1100 : 1000;
  const effectiveScale = Math.max(params.minScalingPermille, defender.comboScalingPermille);
  const rawBase = scalePermille(
    scalePermille(scalePermille(params.damage, formDmgMul), installMul),
    counterMul,
  );
  const finalDamage = Math.max(10, scalePermille(rawBase, effectiveScale));

  defender.hp = Math.max(0, defender.hp - finalDamage);
  defender.comboCounter++;
  defender.comboDamage += finalDamage;
  defender.comboScalingPermille = Math.max(
    100,
    scalePermille(defender.comboScalingPermille, params.prorationPermille),
  );

  // Hitstun decay prevents infinite combos
  const decay = defender.comboCounter > 4 ? (defender.comboCounter - 4) * 2 : 0;
  const bonusCounterStun = wasCounter ? 4 : 0;
  const computedStun = Math.max(8, params.hitstun + bonusCounterStun - decay);

  attacker.moveConnected = true;
  attacker.moveWasBlocked = false;
  if (params.move) {
    const remainingRecovery = Math.max(1, params.move.totalFrames - attacker.moveFrame);
    attacker.lastFrameAdvantage = computedStun - remainingRecovery;
  }

  addMeter(attacker, params.meterGainHit);
  addMeter(defender, Math.max(35, Math.trunc(finalDamage / 18)));
  if (defender.burstAvailable) {
    defender.burstMeter = Math.min(MAX_BURST, defender.burstMeter + Math.trunc(finalDamage / 12));
  }

  defender.currentMoveId = null;

  // Corner recoil if defender is pinned at the wall
  const wallEdge = STAGE_HALF_WIDTH - (defenderDef.pushbox.w >> 1) - fp(4);
  if (fpAbs(defender.x) >= wallEdge && attacker.y === GROUND_Y && !params.launches) {
    attacker.vx = -pushDir * scalePermille(params.knockbackX, 650);
  }

  if (defender.hp <= 0) {
    defender.status = "ko";
    defender.statusFrame = 0;
    defender.vx = pushDir * fp(5.5);
    defender.vy = fp(6.5);
    if (defender.y === GROUND_Y) defender.y = fp(1);
    state.hitstopFrames = 16;
    state.camera.shakeFrames = 16;
    state.camera.shakeIntensity = fp(5);
    state.events.push({
      frame: state.frame,
      kind: "ko_flash",
      x: params.impactX,
      y: params.impactY,
      slot: attacker.slot,
    });
    return;
  }

  const shouldLaunch =
    params.launches || params.knockbackY !== 0 || defender.y > GROUND_Y || params.hardKnockdown;

  if (shouldLaunch) {
    defender.status = "launch";
    defender.statusFrame = 0;
    defender.stunRemaining = computedStun;
    defender.vx = pushDir * params.knockbackX;
    defender.vy = params.knockbackY !== 0 ? params.knockbackY : fp(5.0);
    if (defender.y === GROUND_Y && defender.vy > 0) defender.y = fp(1);
  } else {
    defender.status = "hitstun";
    defender.statusFrame = 0;
    defender.stunRemaining = computedStun;
    defender.vx = pushDir * params.knockbackX;
  }

  state.hitstopFrames = Math.max(state.hitstopFrames, params.hitstop);
  if (params.damage >= 900 || params.launches) {
    state.camera.shakeFrames = Math.max(state.camera.shakeFrames, 6);
    state.camera.shakeIntensity = fp(3);
  }

  state.events.push({
    frame: state.frame,
    kind: params.isSlash ? "slashspark" : "hitspark",
    x: params.impactX,
    y: params.impactY,
    slot: attacker.slot,
  });
}

function stepProjectiles(
  state: MatchState,
  defs: [FighterDef, FighterDef],
  dirs: [NumpadDirection, NumpadDirection],
  masks: [number, number],
): void {
  const projs = state.projectiles;
  for (let i = 0; i < projs.length; i++) {
    const p = projs[i];
    p.x += p.vx;
    p.y += p.vy;
    p.remainingFrames--;
    if (fpAbs(p.x) > STAGE_HALF_WIDTH + fp(60) || p.y < -fp(20)) {
      p.remainingFrames = 0;
    }
  }

  // 1. Projectile vs Projectile clash (opposing energy waves cancel hits!)
  for (let i = 0; i < projs.length; i++) {
    const a = projs[i];
    if (a.remainingFrames <= 0 || a.hitsRemaining <= 0) continue;
    const boxA = toWorldBox(a.x, a.y, a.facing, a.hitbox);
    for (let j = i + 1; j < projs.length; j++) {
      const b = projs[j];
      if (b.remainingFrames <= 0 || b.hitsRemaining <= 0 || a.owner === b.owner) continue;
      const boxB = toWorldBox(b.x, b.y, b.facing, b.hitbox);
      if (boxesOverlap(boxA, boxB)) {
        a.hitsRemaining--;
        b.hitsRemaining--;
        const mid = overlapMidpoint(boxA, boxB);
        state.events.push({
          frame: state.frame,
          kind: "hitspark",
          x: mid.x,
          y: mid.y,
          slot: a.owner,
        });
        if (a.hitsRemaining <= 0) a.remainingFrames = 0;
        if (b.hitsRemaining <= 0) b.remainingFrames = 0;
      }
    }
  }

  // 2. Projectile vs Opponent Hurtbox
  for (let i = 0; i < projs.length; i++) {
    const p = projs[i];
    if (p.remainingFrames <= 0 || p.hitsRemaining <= 0) continue;
    if (state.frame - p.lastHitFrame < 6) continue;

    const attackerSlot = p.owner;
    const defenderSlot: PlayerSlot = attackerSlot === 0 ? 1 : 0;
    const attacker = state.fighters[attackerSlot];
    const defender = state.fighters[defenderSlot];
    const hurtboxes = getFighterHurtboxes(defender, defs[defenderSlot]);
    const projBox = toWorldBox(p.x, p.y, p.facing, p.hitbox);

    for (let h = 0; h < hurtboxes.length; h++) {
      if (boxesOverlap(projBox, hurtboxes[h])) {
        const mid = overlapMidpoint(projBox, hurtboxes[h]);
        p.hitsRemaining--;
        p.lastHitFrame = state.frame;
        if (p.hitsRemaining <= 0) p.remainingFrames = 0;

        applyConnectedHit(
          state,
          attacker,
          defender,
          defs[attackerSlot],
          defs[defenderSlot],
          dirs[defenderSlot],
          masks[defenderSlot],
          {
            damage: p.damage,
            chipDamage: p.chipDamage,
            minScalingPermille: 150,
            prorationPermille: 850,
            hitLevel: p.hitLevel,
            hitstun: p.hitstun,
            blockstun: p.blockstun,
            hitstop: p.hitstop,
            knockbackX: p.knockbackX,
            knockbackY: p.knockbackY,
            launches: p.knockbackY > 0,
            wallBounce: false,
            groundBounce: false,
            hardKnockdown: false,
            meterGainHit: 90,
            impactX: mid.x,
            impactY: mid.y,
            isSlash: p.visualId.includes("slash"),
          },
        );
        break;
      }
    }
  }

  state.projectiles = projs.filter((p) => p.remainingFrames > 0 && p.hitsRemaining > 0);
}

function updateDynamicCamera(state: MatchState): void {
  const [f0, f1] = state.fighters;
  const midX = ((f0.x + f1.x) >> 1) | 0;
  const highY = Math.max(f0.y, f1.y);
  const sep = fpAbs(f1.x - f0.x);

  // Zoom in slightly (1.08x) at close range, zoom out (1.00x) at wide spacing
  const targetZoom = sep < fp(130) ? 1080 : sep > fp(280) ? 1000 : 1040;
  state.camera.zoomPermille = fpLerp(state.camera.zoomPermille, targetZoom, 120);

  const halfVisible = Math.trunc((fp(240) * 1000) / state.camera.zoomPermille);
  const maxCamX = Math.max(0, STAGE_HALF_WIDTH - halfVisible);
  const targetCamX = fpClamp(midX, -maxCamX, maxCamX);
  const targetCamY = fpClamp(Math.trunc(highY * 0.35), 0, fp(52));

  state.camera.x = fpLerp(state.camera.x, targetCamX, 180);
  state.camera.y = fpLerp(state.camera.y, targetCamY, 150);

  if (state.camera.shakeFrames > 0) {
    state.camera.shakeFrames--;
    if (state.camera.shakeFrames === 0) state.camera.shakeIntensity = 0;
  }
}

/**
 * Advance entire MatchState by exactly 1 deterministic frame (1/60s).
 */
export function stepMatch(
  state: MatchState,
  p1RawMask: number,
  p2RawMask: number,
  registry: FighterRegistry,
): void {
  state.frame++;

  // Prune visual events older than 40 frames so MatchState stays tiny for Rollback snapshots
  if (state.events.length > 0) {
    const cutoff = state.frame - 40;
    state.events = state.events.filter((e) => e.frame >= cutoff).slice(-MAX_VISUAL_EVENTS);
  }

  const [f0, f1] = state.fighters;
  const def0 = registry[f0.fighterId];
  const def1 = registry[f1.fighterId];
  if (!def0 || !def1) {
    throw new Error(`Missing FighterDef during stepMatch: ${f0.fighterId}, ${f1.fighterId}`);
  }

  // Always record inputs into buffer even during hitstop/super-flash so reversals are never eaten!
  const entry0 = pushInputBuffer(
    f0.inputHistory,
    state.frame,
    p1RawMask,
    f0.prevInputMask,
    f0.facing,
  );
  const entry1 = pushInputBuffer(
    f1.inputHistory,
    state.frame,
    p2RawMask,
    f1.prevInputMask,
    f1.facing,
  );
  f0.prevInputMask = entry0.rawMask;
  f1.prevInputMask = entry1.rawMask;

  // Handle Round Intro / Round Over / Match Over phases
  if (state.roundPhase === "intro") {
    state.phaseTimerFrames--;
    updateDynamicCamera(state);
    if (state.phaseTimerFrames <= 0) {
      state.roundPhase = "fighting";
    }
    return;
  }

  if (state.roundPhase === "round_over") {
    state.phaseTimerFrames--;
    // Let airborne KO bodies fall naturally
    stepFighterState(state, f0, f1, def0, 0, 5);
    stepFighterState(state, f1, f0, def1, 0, 5);
    resolvePushboxesAndBounds(f0, def0, f1, def1);
    updateDynamicCamera(state);

    if (state.phaseTimerFrames <= 0) {
      if (state.wins[0] >= state.roundsToWin || state.wins[1] >= state.roundsToWin) {
        state.roundPhase = "match_over";
      } else {
        state.roundNumber++;
        state.roundPhase = "intro";
        state.phaseTimerFrames = INTRO_FRAMES;
        state.timerFrames = ROUND_TIME_FRAMES;
        state.hitstopFrames = 0;
        state.superFlashFrames = 0;
        state.superFlashOwner = null;
        state.firstAttackAwarded = false;
        state.projectiles = [];
        resetFighterForNextRound(f0, def0);
        resetFighterForNextRound(f1, def1);
      }
    }
    return;
  }

  if (state.roundPhase === "match_over") {
    updateDynamicCamera(state);
    return;
  }

  // Super Flash dramatic freeze
  if (state.superFlashFrames > 0) {
    state.superFlashFrames--;
    updateDynamicCamera(state);
    return;
  }

  // Hitstop impact freeze
  if (state.hitstopFrames > 0) {
    state.hitstopFrames--;
    updateDynamicCamera(state);
    return;
  }

  // Step both fighters
  const dir0 = maskToNumpadDirection(entry0.rawMask, f0.facing);
  const dir1 = maskToNumpadDirection(entry1.rawMask, f1.facing);

  stepFighterState(state, f0, f1, def0, entry0.rawMask, dir0);
  stepFighterState(state, f1, f0, def1, entry1.rawMask, dir1);

  resolvePushboxesAndBounds(f0, def0, f1, def1);
  updateAutoFacing(f0, f1);

  // Collect simultaneous melee hits BEFORE mutating victim state so same-frame trades work fairly!
  const pendingHits: PendingStrikeHit[] = [];

  for (const [atkSlot, defSlot, atkF, defF, atkDef, defDef] of [
    [0 as PlayerSlot, 1 as PlayerSlot, f0, f1, def0, def1],
    [1 as PlayerSlot, 0 as PlayerSlot, f1, f0, def1, def0],
  ] as const) {
    const groups = getFighterActiveHitboxes(atkF, atkDef);
    if (groups.length === 0 || !atkF.currentMoveId) continue;
    const move = atkDef.moves[atkF.currentMoveId];
    if (!move) continue;

    // Throws cannot grab airborne or hitstunned/blockstunned opponents
    if (move.hitLevel === "throw") {
      if (
        defF.y > GROUND_Y ||
        defF.status === "hitstun" ||
        defF.status === "launch" ||
        defF.status === "block_stand" ||
        defF.status === "block_crouch" ||
        defF.status === "jump_start"
      ) {
        continue;
      }
    }

    const hurtboxes = getFighterHurtboxes(defF, defDef, move.hitLevel === "throw");
    if (hurtboxes.length === 0) continue;

    for (let g = 0; g < groups.length; g++) {
      const group = groups[g];
      let matchedMid: { x: number; y: number } | null = null;
      for (let b = 0; b < group.boxes.length && !matchedMid; b++) {
        for (let h = 0; h < hurtboxes.length; h++) {
          if (boxesOverlap(group.boxes[b], hurtboxes[h])) {
            matchedMid = overlapMidpoint(group.boxes[b], hurtboxes[h]);
            break;
          }
        }
      }
      if (matchedMid) {
        atkF.moveHitWindowMask |= 1 << group.windowIndex;
        pendingHits.push({
          attackerSlot: atkSlot,
          defenderSlot: defSlot,
          move,
          windowIndex: group.windowIndex,
          damage: group.window.damageOverride ?? move.damage,
          knockbackX: group.window.knockbackXOverride ?? move.knockbackX,
          knockbackY: group.window.knockbackYOverride ?? move.knockbackY,
          impactX: matchedMid.x,
          impactY: matchedMid.y,
        });
        break;
      }
    }
  }

  for (let i = 0; i < pendingHits.length; i++) {
    const hit = pendingHits[i];
    const attacker = state.fighters[hit.attackerSlot];
    const defender = state.fighters[hit.defenderSlot];
    const atkDef = hit.attackerSlot === 0 ? def0 : def1;
    const defDef = hit.defenderSlot === 0 ? def0 : def1;
    const defDir = hit.defenderSlot === 0 ? dir0 : dir1;
    const defMask = hit.defenderSlot === 0 ? entry0.rawMask : entry1.rawMask;

    applyConnectedHit(state, attacker, defender, atkDef, defDef, defDir, defMask, {
      move: hit.move,
      damage: hit.damage,
      chipDamage: hit.move.chipDamage,
      minScalingPermille: hit.move.minScalingPermille,
      prorationPermille: hit.move.prorationPermille,
      hitLevel: hit.move.hitLevel,
      hitstun: hit.move.hitstun,
      blockstun: hit.move.blockstun,
      hitstop: hit.move.hitstop,
      knockbackX: hit.knockbackX,
      knockbackY: hit.knockbackY,
      launches: Boolean(hit.move.launches),
      wallBounce: Boolean(hit.move.wallBounce),
      groundBounce: Boolean(hit.move.groundBounce),
      hardKnockdown: Boolean(hit.move.hardKnockdown),
      meterGainHit: hit.move.meterGainHit,
      impactX: hit.impactX,
      impactY: hit.impactY,
      isSlash: hit.move.animKey.includes("slash") || hit.move.animKey.includes("katana"),
    });
  }

  // Step projectiles after melee
  stepProjectiles(state, [def0, def1], [dir0, dir1], [entry0.rawMask, entry1.rawMask]);

  // Round timer & KO resolution
  if (state.timerFrames > 0) {
    state.timerFrames--;
  }

  const p1Dead = f0.hp <= 0;
  const p2Dead = f1.hp <= 0;
  const timeUp = state.timerFrames <= 0;

  if (p1Dead || p2Dead || timeUp) {
    state.roundPhase = "round_over";
    state.phaseTimerFrames = ROUND_OVER_FRAMES;

    if (p1Dead && p2Dead) {
      // Double KO: award round to both unless both are on match point (in which case neither advances beyond tiebreak)
      if (state.wins[0] + 1 < state.roundsToWin || state.wins[1] + 1 < state.roundsToWin) {
        state.wins[0]++;
        state.wins[1]++;
      }
    } else if (p2Dead || (timeUp && f0.hp > f1.hp)) {
      state.wins[0]++;
      if (!p1Dead) {
        f0.status = "victory";
        f0.statusFrame = 0;
        f0.vx = 0;
      }
    } else if (p1Dead || (timeUp && f1.hp > f0.hp)) {
      state.wins[1]++;
      if (!p2Dead) {
        f1.status = "victory";
        f1.statusFrame = 0;
        f1.vx = 0;
      }
    }
  }

  updateDynamicCamera(state);
}
