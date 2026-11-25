import { fp, fpClamp, GROUND_Y, scalePermille, STAGE_HALF_WIDTH } from "./fixed";
import {
  consumeBufferedButtons,
  detectMotion,
  INPUT_BITS,
  wasButtonBuffered,
  wasChordBuffered,
} from "./input";
import type {
  AttackButton,
  FighterDef,
  FighterState,
  MatchState,
  MoveDef,
  NumpadDirection,
  PlayerSlot,
} from "./types";

export const MAX_METER = 3000;
export const ONE_BAR = 1000;
export const MAX_BURST = 1000;
export const PREJUMP_FRAMES = 3;
export const PUSHBLOCK_COST = 200;

export function createInitialFighterState(
  slot: PlayerSlot,
  def: FighterDef,
  paletteIndex: number = slot,
): FighterState {
  return {
    slot,
    fighterId: def.id,
    paletteIndex,
    formIndex: 0,
    x: slot === 0 ? fp(-96) : fp(96),
    y: GROUND_Y,
    vx: 0,
    vy: 0,
    facing: slot === 0 ? 1 : -1,
    status: "idle",
    statusFrame: 0,
    hp: def.maxHp,
    maxHp: def.maxHp,
    recoverableHp: def.maxHp,
    meter: 500, // Start round with 0.5 bar for early EX excitement
    burstMeter: MAX_BURST,
    burstAvailable: true,
    installFramesRemaining: 0,
    airJumpsLeft: def.maxAirJumps,
    airDashesLeft: def.maxAirDashes,
    currentMoveId: null,
    moveFrame: 0,
    moveHitWindowMask: 0,
    moveConnected: false,
    moveWasBlocked: false,
    selfChainCount: 0,
    stunRemaining: 0,
    invulnFramesRemaining: 0,
    strikeInvulnFramesRemaining: 0,
    knockdownFramesRemaining: 0,
    usedWallBounce: false,
    usedGroundBounce: false,
    comboCounter: 0,
    comboDamage: 0,
    comboScalingPermille: 1000,
    lastFrameAdvantage: 0,
    prevInputMask: 0,
    inputHistory: [],
  };
}

export function resetFighterForNextRound(fighter: FighterState, def: FighterDef): void {
  const carryMeter = fpClamp(fighter.meter + 500, 0, MAX_METER);
  fighter.x = fighter.slot === 0 ? fp(-96) : fp(96);
  fighter.y = GROUND_Y;
  fighter.vx = 0;
  fighter.vy = 0;
  fighter.facing = fighter.slot === 0 ? 1 : -1;
  fighter.status = "idle";
  fighter.statusFrame = 0;
  fighter.hp = def.maxHp;
  fighter.maxHp = def.maxHp;
  fighter.recoverableHp = def.maxHp;
  // Keep hard-earned anime transformation across rounds (like MUGEN / DBZ Budokai)!
  fighter.meter = carryMeter;
  fighter.burstMeter = MAX_BURST;
  fighter.burstAvailable = true;
  fighter.installFramesRemaining = 0;
  fighter.airJumpsLeft = def.maxAirJumps;
  fighter.airDashesLeft = def.maxAirDashes;
  fighter.currentMoveId = null;
  fighter.moveFrame = 0;
  fighter.moveHitWindowMask = 0;
  fighter.moveConnected = false;
  fighter.moveWasBlocked = false;
  fighter.selfChainCount = 0;
  fighter.stunRemaining = 0;
  fighter.invulnFramesRemaining = 0;
  fighter.strikeInvulnFramesRemaining = 0;
  fighter.knockdownFramesRemaining = 0;
  fighter.usedWallBounce = false;
  fighter.usedGroundBounce = false;
  fighter.comboCounter = 0;
  fighter.comboDamage = 0;
  fighter.comboScalingPermille = 1000;
  fighter.lastFrameAdvantage = 0;
  fighter.inputHistory = [];
}

export function addMeter(fighter: FighterState, delta: number): void {
  fighter.meter = fpClamp(fighter.meter + delta, 0, MAX_METER);
}

function buttonBitForMove(button: AttackButton): number {
  switch (button) {
    case "L":
      return INPUT_BITS.L;
    case "M":
      return INPUT_BITS.M;
    case "H":
      return INPUT_BITS.H;
    case "S":
      return INPUT_BITS.S;
    case "SUPER":
      return INPUT_BITS.SUPER;
    case "THROW":
      return 0;
  }
}

function isMovePostureValid(fighter: FighterState, move: MoveDef): boolean {
  const airborne =
    fighter.y > GROUND_Y || fighter.status === "airborne" || fighter.status === "air_dash";
  if (airborne) {
    return Boolean(move.airOnly || move.airOk);
  }
  if (move.airOnly) return false;
  return true;
}

function matchesMoveInput(
  fighter: FighterState,
  move: MoveDef,
  currentFrame: number,
  currentDir: NumpadDirection,
  simpleMode: boolean,
): boolean {
  if (move.requiredFormIndex !== undefined && fighter.formIndex !== move.requiredFormIndex) {
    return false;
  }
  if (fighter.meter < move.meterCost) return false;
  if (!isMovePostureValid(fighter, move)) return false;

  // Throw: L+M simultaneous chord
  if (move.button === "THROW") {
    return wasChordBuffered(fighter.inputHistory, currentFrame, INPUT_BITS.L, INPUT_BITS.M, 3);
  }

  // Dedicated SUPER macro button (Mobile / Pad / Keyboard shortcut)
  const superMacroPressed = wasButtonBuffered(fighter.inputHistory, currentFrame, INPUT_BITS.SUPER);
  if (superMacroPressed) {
    const wantsDownUltimate = currentDir === 1 || currentDir === 2 || currentDir === 3;
    if (move.kind === "ultimate" && wantsDownUltimate) return true;
    if (move.kind === "super" && !wantsDownUltimate) return true;
  }

  // Simple Input Mode: Direction + S for Specials/EX
  if (simpleMode && move.simpleDirection !== undefined) {
    const sPressed = wasButtonBuffered(fighter.inputHistory, currentFrame, INPUT_BITS.S);
    if (sPressed) {
      if (move.simpleDirection === 5 && currentDir === 5) return true;
      if (move.simpleDirection === 6 && (currentDir === 6 || currentDir === 3)) return true;
      if (move.simpleDirection === 4 && (currentDir === 4 || currentDir === 1)) return true;
      if (move.simpleDirection === 2 && currentDir === 2) return true;
    }
  }

  const bit = buttonBitForMove(move.button);
  if (bit === 0 || !wasButtonBuffered(fighter.inputHistory, currentFrame, bit)) {
    return false;
  }

  // Classic Motion requirement
  if (move.motion && move.motion !== "none") {
    return detectMotion(fighter.inputHistory, currentFrame, move.motion);
  }

  // Posture / Command direction checks for normals & command normals
  const isCrouchDir = currentDir === 1 || currentDir === 2 || currentDir === 3;
  if (move.crouchOnly && !isCrouchDir) return false;
  if (move.standOnly && isCrouchDir) return false;
  if (move.commandDirection !== undefined && currentDir !== move.commandDirection) {
    return false;
  }

  return true;
}

export function startMove(
  state: MatchState,
  fighter: FighterState,
  def: FighterDef,
  move: MoveDef,
): void {
  const prevMoveId = fighter.currentMoveId;
  fighter.status = "attack";
  fighter.statusFrame = 0;
  fighter.currentMoveId = move.id;
  fighter.moveFrame = 0;
  fighter.moveHitWindowMask = 0;
  fighter.moveConnected = false;
  fighter.moveWasBlocked = false;
  fighter.selfChainCount = prevMoveId === move.id ? fighter.selfChainCount + 1 : 1;

  if (move.meterCost > 0) {
    fighter.meter = fpClamp(fighter.meter - move.meterCost, 0, MAX_METER);
  } else if (move.meterGainWhiff > 0) {
    addMeter(fighter, move.meterGainWhiff);
  }

  if (fighter.y === GROUND_Y) {
    fighter.vx = 0;
  }

  if (move.superFlashFrames && move.superFlashFrames > 0) {
    state.superFlashFrames = move.superFlashFrames;
    state.superFlashOwner = fighter.slot;
    state.superFlashTitle = move.cutInTitle ?? move.name;
    state.events.push({
      frame: state.frame,
      kind: "super_flash",
      x: fighter.x,
      y: fighter.y + fp(34),
      slot: fighter.slot,
      text: state.superFlashTitle,
    });
  }

  if (move.installFrames && move.installFrames > 0) {
    fighter.installFramesRemaining = move.installFrames;
  }

  if (move.transformsToForm !== undefined && move.transformsToForm > fighter.formIndex) {
    fighter.formIndex = move.transformsToForm;
    // Small burst of Vitality / Ki surge upon awakening!
    fighter.hp = Math.min(fighter.maxHp, fighter.hp + 450);
    fighter.recoverableHp = Math.max(fighter.recoverableHp, fighter.hp);
  }

  consumeBufferedButtons(fighter.inputHistory);
}

/** Try evaluating MUGEN commandOrder from neutral or during a valid Gatling cancel window */
export function tryTriggerAttack(
  state: MatchState,
  fighter: FighterState,
  def: FighterDef,
  currentDir: NumpadDirection,
  simpleMode: boolean,
  isCancelAttempt: boolean,
): boolean {
  const currentMove =
    isCancelAttempt && fighter.currentMoveId ? def.moves[fighter.currentMoveId] : null;
  if (isCancelAttempt && (!currentMove || !fighter.moveConnected)) {
    return false;
  }

  for (let i = 0; i < def.commandOrder.length; i++) {
    const moveId = def.commandOrder[i];
    const candidate = def.moves[moveId];
    if (!candidate) continue;

    if (isCancelAttempt && currentMove) {
      if (candidate.id === currentMove.id) {
        const maxSelf = currentMove.cancels.selfChainMax ?? 0;
        if (fighter.selfChainCount >= maxSelf) continue;
      } else {
        if (!currentMove.cancels.onHitOrBlock.includes(candidate.kind)) continue;
      }
    }

    if (matchesMoveInput(fighter, candidate, state.frame, currentDir, simpleMode)) {
      startMove(state, fighter, def, candidate);
      return true;
    }
  }
  return false;
}

/** Check Combo-Breaker Burst activation (works in hitstun, launch, block, or neutral!) */
export function tryTriggerBurst(
  state: MatchState,
  fighter: FighterState,
  opponent: FighterState,
  rawMask: number,
): boolean {
  if (!fighter.burstAvailable || fighter.burstMeter < MAX_BURST) return false;
  if (fighter.status === "ko" || fighter.status === "victory" || fighter.status === "burst") {
    return false;
  }

  const burstPressed =
    wasButtonBuffered(fighter.inputHistory, state.frame, INPUT_BITS.BURST, 4) ||
    ((rawMask & (INPUT_BITS.H | INPUT_BITS.S)) === (INPUT_BITS.H | INPUT_BITS.S) &&
      wasChordBuffered(fighter.inputHistory, state.frame, INPUT_BITS.H, INPUT_BITS.S, 3));

  if (!burstPressed) return false;

  fighter.burstAvailable = false;
  fighter.burstMeter = 0;
  fighter.status = "burst";
  fighter.statusFrame = 0;
  fighter.currentMoveId = null;
  fighter.stunRemaining = 0;
  fighter.invulnFramesRemaining = 18;
  fighter.vx = 0;
  fighter.vy = fp(4.5);
  consumeBufferedButtons(fighter.inputHistory);

  // If close enough, shockwave blasts opponent back without dealing lethal damage
  const dist = Math.abs(fighter.x - opponent.x);
  if (dist <= fp(128)) {
    const pushDir = fighter.x <= opponent.x ? 1 : -1;
    opponent.status = "launch";
    opponent.statusFrame = 0;
    opponent.currentMoveId = null;
    opponent.stunRemaining = 22;
    opponent.vx = pushDir * fp(9.5);
    opponent.vy = fp(6.0);
    if (opponent.y === GROUND_Y) opponent.y = fp(1);
    state.hitstopFrames = 8;
    state.camera.shakeFrames = 10;
    state.camera.shakeIntensity = fp(4);
  }

  state.events.push({
    frame: state.frame,
    kind: "burst_wave",
    x: fighter.x,
    y: fighter.y + fp(32),
    slot: fighter.slot,
    callout: "BURST",
  });
  return true;
}

function getFormSpeedPermille(fighter: FighterState, def: FighterDef): number {
  const form = def.forms?.[fighter.formIndex];
  const formMul = form ? form.speedMulPermille : 1000;
  const installMul = fighter.installFramesRemaining > 0 ? 1120 : 1000;
  return scalePermille(formMul, installMul);
}

function startJump(fighter: FighterState, def: FighterDef, dir: NumpadDirection): void {
  const speedScale = getFormSpeedPermille(fighter, def);
  const jvx = scalePermille(def.jumpVelocityX, speedScale);
  if (dir === 9 || dir === 6 || dir === 3) {
    fighter.vx = fighter.facing * jvx;
  } else if (dir === 7 || dir === 4 || dir === 1) {
    fighter.vx = -fighter.facing * jvx;
  } else {
    fighter.vx = 0;
  }
  fighter.vy = def.jumpVelocityY;
  fighter.y = fp(1);
  fighter.status = "airborne";
  fighter.statusFrame = 0;
  fighter.currentMoveId = null;
}

/**
 * Advance a single fighter's state machine & kinematics by 1 deterministic frame (1/60s).
 */
export function stepFighterState(
  state: MatchState,
  fighter: FighterState,
  opponent: FighterState,
  def: FighterDef,
  rawMask: number,
  currentDir: NumpadDirection,
): void {
  const simpleMode = (rawMask & INPUT_BITS.SIMPLE_MODE) !== 0;
  const speedMul = getFormSpeedPermille(fighter, def);

  if (fighter.invulnFramesRemaining > 0) fighter.invulnFramesRemaining--;
  if (fighter.strikeInvulnFramesRemaining > 0) fighter.strikeInvulnFramesRemaining--;
  if (fighter.installFramesRemaining > 0) fighter.installFramesRemaining--;

  // Trailing recoverable red health bar drains gently when not in hitstun
  if (
    fighter.status !== "hitstun" &&
    fighter.status !== "launch" &&
    fighter.recoverableHp > fighter.hp
  ) {
    fighter.recoverableHp = Math.max(fighter.hp, fighter.recoverableHp - 45);
  }

  // Passive Burst regeneration
  if (fighter.burstAvailable && fighter.burstMeter < MAX_BURST) {
    fighter.burstMeter = Math.min(MAX_BURST, fighter.burstMeter + 1);
  }

  // Universal Burst escape check
  if (tryTriggerBurst(state, fighter, opponent, rawMask)) {
    applyKinematics(state, fighter, opponent, def);
    return;
  }

  const isUpDir = currentDir === 7 || currentDir === 8 || currentDir === 9;
  const isDownDir = currentDir === 1 || currentDir === 2 || currentDir === 3;
  const dashMacro = wasButtonBuffered(fighter.inputHistory, state.frame, INPUT_BITS.DASH, 5);

  switch (fighter.status) {
    case "ko":
    case "victory": {
      fighter.statusFrame++;
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "burst": {
      fighter.statusFrame++;
      if (fighter.statusFrame >= 24 && fighter.y === GROUND_Y) {
        fighter.status = "idle";
        fighter.statusFrame = 0;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "throw_tech": {
      fighter.statusFrame++;
      fighter.vx = scalePermille(fighter.vx, 820);
      if (fighter.statusFrame >= 16) {
        fighter.status = "idle";
        fighter.statusFrame = 0;
        fighter.vx = 0;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "hitstun": {
      fighter.statusFrame++;
      fighter.stunRemaining--;
      fighter.vx = scalePermille(fighter.vx, 850);
      if (fighter.stunRemaining <= 0) {
        fighter.status = isDownDir ? "crouch" : "idle";
        fighter.statusFrame = 0;
        fighter.vx = 0;
        fighter.comboCounter = 0;
        fighter.comboDamage = 0;
        fighter.comboScalingPermille = 1000;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "launch": {
      fighter.statusFrame++;
      if (fighter.stunRemaining > 0) {
        fighter.stunRemaining--;
      } else if (fighter.y > GROUND_Y) {
        // Air Ukemi (Tech recovery) when holding any attack button after air hitstun expires
        const techHeld =
          (rawMask & (INPUT_BITS.L | INPUT_BITS.M | INPUT_BITS.H | INPUT_BITS.S)) !== 0;
        if (techHeld) {
          fighter.status = "airborne";
          fighter.statusFrame = 0;
          fighter.invulnFramesRemaining = 12;
          fighter.vy = fp(5.2);
          fighter.vx = -fighter.facing * fp(2.5);
          fighter.comboCounter = 0;
          fighter.comboDamage = 0;
          fighter.comboScalingPermille = 1000;
          fighter.usedWallBounce = false;
          fighter.usedGroundBounce = false;
        }
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "knockdown": {
      fighter.statusFrame++;
      fighter.vx = scalePermille(fighter.vx, 800);
      fighter.knockdownFramesRemaining--;
      if (fighter.knockdownFramesRemaining <= 0) {
        fighter.status = "wakeup";
        fighter.statusFrame = 0;
        fighter.invulnFramesRemaining = 10;
        fighter.comboCounter = 0;
        fighter.comboDamage = 0;
        fighter.comboScalingPermille = 1000;
        fighter.usedWallBounce = false;
        fighter.usedGroundBounce = false;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "wakeup": {
      fighter.statusFrame++;
      // Allow invincible wakeup reversal on frame >= 4!
      if (fighter.statusFrame >= 4) {
        if (tryTriggerAttack(state, fighter, def, currentDir, simpleMode, false)) {
          state.events.push({
            frame: state.frame,
            kind: "callout",
            x: fighter.x,
            y: fighter.y + fp(44),
            slot: fighter.slot,
            callout: "REVERSAL",
          });
          applyKinematics(state, fighter, opponent, def);
          return;
        }
      }
      if (fighter.statusFrame >= 8) {
        fighter.status = isDownDir ? "crouch" : "idle";
        fighter.statusFrame = 0;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "block_stand":
    case "block_crouch":
    case "block_air": {
      fighter.statusFrame++;
      fighter.stunRemaining--;
      fighter.vx = scalePermille(fighter.vx, 840);

      // Pushblock (Advancing Guard): press DASH while blocking with >= 200 meter
      if (dashMacro && fighter.meter >= PUSHBLOCK_COST) {
        fighter.meter -= PUSHBLOCK_COST;
        const pushDir = fighter.x <= opponent.x ? 1 : -1;
        opponent.vx = pushDir * fp(9.0);
        consumeBufferedButtons(fighter.inputHistory);
        state.events.push({
          frame: state.frame,
          kind: "blockspark",
          x: fighter.x + fighter.facing * fp(18),
          y: fighter.y + fp(32),
          slot: fighter.slot,
        });
      }

      if (fighter.stunRemaining <= 0) {
        if (fighter.y > GROUND_Y) {
          fighter.status = "airborne";
        } else {
          fighter.status = isDownDir ? "crouch" : "idle";
          fighter.vx = 0;
        }
        fighter.statusFrame = 0;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "jump_start": {
      fighter.statusFrame++;
      fighter.strikeInvulnFramesRemaining = 0;
      // Allow attack cancel on frame 1 of jump_start (kara-cancel) or complete jump after 3f
      if (fighter.statusFrame >= PREJUMP_FRAMES) {
        startJump(fighter, def, currentDir);
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "dash_f": {
      fighter.statusFrame++;
      fighter.vx = fighter.facing * scalePermille(def.dashForwardSpeed, speedMul);
      if (tryTriggerAttack(state, fighter, def, currentDir, simpleMode, false)) {
        applyKinematics(state, fighter, opponent, def);
        return;
      }
      if (isUpDir) {
        fighter.status = "jump_start";
        fighter.statusFrame = 0;
        applyKinematics(state, fighter, opponent, def);
        return;
      }
      if (fighter.statusFrame >= def.dashForwardFrames) {
        fighter.status = "idle";
        fighter.statusFrame = 0;
        fighter.vx = 0;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "dash_b": {
      fighter.statusFrame++;
      fighter.vx = -fighter.facing * scalePermille(def.dashBackSpeed, speedMul);
      if (fighter.statusFrame >= def.dashBackFrames) {
        fighter.status = "idle";
        fighter.statusFrame = 0;
        fighter.vx = 0;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "air_dash": {
      fighter.statusFrame++;
      fighter.vy = 0;
      if (tryTriggerAttack(state, fighter, def, currentDir, simpleMode, false)) {
        applyKinematics(state, fighter, opponent, def);
        return;
      }
      if (fighter.statusFrame >= def.airDashFrames) {
        fighter.status = "airborne";
        fighter.statusFrame = 0;
        fighter.vx = scalePermille(fighter.vx, 650);
      }
      // Skip gravity while actively air-dashing
      fighter.x += fighter.vx;
      return;
    }

    case "ki_charge": {
      fighter.statusFrame++;
      fighter.vx = 0;
      addMeter(fighter, 14);
      const stillHoldingCharge =
        (rawMask & (INPUT_BITS.M | INPUT_BITS.S)) === (INPUT_BITS.M | INPUT_BITS.S);
      if (fighter.statusFrame >= 16 && (!stillHoldingCharge || fighter.meter >= MAX_METER)) {
        fighter.status = "idle";
        fighter.statusFrame = 0;
      }
      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "attack": {
      const move = fighter.currentMoveId ? def.moves[fighter.currentMoveId] : undefined;
      if (!move) {
        fighter.status = fighter.y > GROUND_Y ? "airborne" : "idle";
        fighter.currentMoveId = null;
        return;
      }

      // Check Jump Cancel on Hit (e.g. 2H launcher -> Jump Cancel Air Combo!)
      if (
        fighter.moveConnected &&
        !fighter.moveWasBlocked &&
        move.cancels.jumpCancelOnHit &&
        isUpDir
      ) {
        startJump(fighter, def, currentDir);
        applyKinematics(state, fighter, opponent, def);
        return;
      }

      // Check Gatling / Special / Super Cancel
      if (fighter.moveConnected) {
        if (tryTriggerAttack(state, fighter, def, currentDir, simpleMode, true)) {
          stepMoveActiveEffects(state, fighter, opponent, def);
          applyKinematics(state, fighter, opponent, def);
          return;
        }
      }

      fighter.moveFrame++;
      fighter.statusFrame++;

      stepMoveActiveEffects(state, fighter, opponent, def);

      if (fighter.moveFrame >= move.totalFrames) {
        fighter.currentMoveId = null;
        fighter.status = fighter.y > GROUND_Y ? "airborne" : isDownDir ? "crouch" : "idle";
        fighter.statusFrame = 0;
        if (fighter.y === GROUND_Y) fighter.vx = 0;
      }

      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "airborne": {
      fighter.statusFrame++;

      // Air attack check
      if (tryTriggerAttack(state, fighter, def, currentDir, simpleMode, false)) {
        stepMoveActiveEffects(state, fighter, opponent, def);
        applyKinematics(state, fighter, opponent, def);
        return;
      }

      // Air Dash check (66 / 44 / DASH button)
      if (fighter.airDashesLeft > 0 && fighter.y >= fp(28)) {
        const forwardAirDash =
          (dashMacro && currentDir !== 4 && currentDir !== 1 && currentDir !== 7) ||
          detectMotion(fighter.inputHistory, state.frame, "66");
        const backAirDash =
          (dashMacro && (currentDir === 4 || currentDir === 1 || currentDir === 7)) ||
          detectMotion(fighter.inputHistory, state.frame, "44");

        if (forwardAirDash || backAirDash) {
          fighter.airDashesLeft--;
          fighter.status = "air_dash";
          fighter.statusFrame = 0;
          const dirSign = forwardAirDash ? fighter.facing : -fighter.facing;
          fighter.vx = dirSign * scalePermille(def.airDashSpeed, speedMul);
          fighter.vy = 0;
          consumeBufferedButtons(fighter.inputHistory);
          state.events.push({
            frame: state.frame,
            kind: "dust",
            x: fighter.x,
            y: fighter.y + fp(24),
            slot: fighter.slot,
          });
          fighter.x += fighter.vx;
          return;
        }
      }

      // Double Jump check (new Up press mid-air)
      const upNewlyPressed = wasButtonBuffered(fighter.inputHistory, state.frame, INPUT_BITS.UP, 3);
      if (fighter.airJumpsLeft > 0 && upNewlyPressed && fighter.statusFrame > 4) {
        fighter.airJumpsLeft--;
        startJump(fighter, def, currentDir);
        consumeBufferedButtons(fighter.inputHistory);
      }

      applyKinematics(state, fighter, opponent, def);
      return;
    }

    case "idle":
    case "walk_f":
    case "walk_b":
    case "crouch": {
      fighter.statusFrame++;

      // 1. Attack commands (Ultimate -> Super -> Special -> Normals)
      if (tryTriggerAttack(state, fighter, def, currentDir, simpleMode, false)) {
        stepMoveActiveEffects(state, fighter, opponent, def);
        applyKinematics(state, fighter, opponent, def);
        return;
      }

      // 2. Ki Charge (Hold M + S on ground)
      if (
        (rawMask & (INPUT_BITS.M | INPUT_BITS.S)) === (INPUT_BITS.M | INPUT_BITS.S) &&
        fighter.meter < MAX_METER
      ) {
        fighter.status = "ki_charge";
        fighter.statusFrame = 0;
        fighter.vx = 0;
        return;
      }

      // 3. Forward Dash / Backdash
      const wantDashF =
        (dashMacro && currentDir !== 4 && currentDir !== 1) ||
        detectMotion(fighter.inputHistory, state.frame, "66");
      const wantDashB =
        (dashMacro && (currentDir === 4 || currentDir === 1)) ||
        detectMotion(fighter.inputHistory, state.frame, "44");

      if (wantDashF && fighter.status !== "crouch") {
        fighter.status = "dash_f";
        fighter.statusFrame = 0;
        fighter.vx = fighter.facing * scalePermille(def.dashForwardSpeed, speedMul);
        consumeBufferedButtons(fighter.inputHistory);
        state.events.push({
          frame: state.frame,
          kind: "dust",
          x: fighter.x,
          y: GROUND_Y,
          slot: fighter.slot,
        });
        applyKinematics(state, fighter, opponent, def);
        return;
      }

      if (wantDashB) {
        fighter.status = "dash_b";
        fighter.statusFrame = 0;
        fighter.invulnFramesRemaining = 5;
        fighter.vx = -fighter.facing * scalePermille(def.dashBackSpeed, speedMul);
        consumeBufferedButtons(fighter.inputHistory);
        applyKinematics(state, fighter, opponent, def);
        return;
      }

      // 4. Jump
      if (isUpDir) {
        fighter.status = "jump_start";
        fighter.statusFrame = 0;
        fighter.vx = 0;
        return;
      }

      // 5. Crouch / Walk / Idle
      if (isDownDir) {
        fighter.status = "crouch";
        fighter.vx = 0;
      } else if (currentDir === 6) {
        fighter.status = "walk_f";
        fighter.vx = fighter.facing * scalePermille(def.walkForwardSpeed, speedMul);
        addMeter(fighter, 1); // Walking forward builds micro meter like Guilty Gear/MUGEN!
      } else if (currentDir === 4) {
        fighter.status = "walk_b";
        fighter.vx = -fighter.facing * scalePermille(def.walkBackSpeed, speedMul);
      } else {
        fighter.status = "idle";
        fighter.vx = 0;
      }

      applyKinematics(state, fighter, opponent, def);
      return;
    }
  }
}

function stepMoveActiveEffects(
  state: MatchState,
  fighter: FighterState,
  opponent: FighterState,
  def: FighterDef,
): void {
  if (!fighter.currentMoveId) return;
  const move = def.moves[fighter.currentMoveId];
  if (!move) return;

  // Apply move velocity segments
  if (move.velocitySegments) {
    for (let i = 0; i < move.velocitySegments.length; i++) {
      const seg = move.velocitySegments[i];
      if (fighter.moveFrame >= seg.startFrame && fighter.moveFrame <= seg.endFrame) {
        if (seg.vx !== undefined) {
          fighter.vx = fighter.facing * seg.vx;
        }
        if (seg.vy !== undefined) {
          fighter.vy = seg.vy;
          if (seg.vy > 0 && fighter.y === GROUND_Y) {
            fighter.y = fp(1);
          }
        }
      }
    }
  }

  // Apply teleport frame
  if (move.teleport && fighter.moveFrame === move.teleport.frame) {
    if (move.teleport.mode === "behind_opponent") {
      const behindSign = opponent.x >= fighter.x ? 1 : -1;
      fighter.x = fpClamp(
        opponent.x + behindSign * move.teleport.offsetX,
        -STAGE_HALF_WIDTH + fp(20),
        STAGE_HALF_WIDTH - fp(20),
      );
      fighter.facing = fighter.x <= opponent.x ? 1 : -1;
    } else if (move.teleport.mode === "in_front_opponent") {
      const frontSign = opponent.x >= fighter.x ? -1 : 1;
      fighter.x = fpClamp(
        opponent.x + frontSign * move.teleport.offsetX,
        -STAGE_HALF_WIDTH + fp(20),
        STAGE_HALF_WIDTH - fp(20),
      );
    } else {
      fighter.x = fpClamp(
        fighter.x + fighter.facing * move.teleport.offsetX,
        -STAGE_HALF_WIDTH + fp(20),
        STAGE_HALF_WIDTH - fp(20),
      );
    }
    if (move.teleport.offsetY !== undefined) {
      fighter.y = Math.max(GROUND_Y, move.teleport.offsetY);
    }
    state.events.push({
      frame: state.frame,
      kind: "dust",
      x: fighter.x,
      y: fighter.y + fp(24),
      slot: fighter.slot,
    });
  }

  // Spawn projectile on exact spawnFrame
  if (move.projectile && fighter.moveFrame === move.projectile.spawnFrame) {
    const p = move.projectile;
    state.projectiles.push({
      id: state.nextProjectileId++,
      owner: fighter.slot,
      visualId: p.visualId,
      x: fighter.x + fighter.facing * p.offsetX,
      y: Math.max(GROUND_Y, fighter.y + p.offsetY),
      vx: fighter.facing * p.vx,
      vy: p.vy,
      facing: fighter.facing,
      remainingFrames: p.lifetimeFrames,
      hitbox: p.hitbox,
      damage: p.damage,
      chipDamage: p.chipDamage,
      hitstun: p.hitstun,
      blockstun: p.blockstun,
      hitstop: p.hitstop,
      knockbackX: p.knockbackX,
      knockbackY: p.knockbackY,
      hitLevel: p.hitLevel,
      hitsRemaining: p.maxHits,
      lastHitFrame: -999,
    });
  }
}

function applyKinematics(
  state: MatchState,
  fighter: FighterState,
  opponent: FighterState,
  def: FighterDef,
): void {
  fighter.x += fighter.vx;

  if (fighter.y > GROUND_Y || fighter.vy > 0) {
    fighter.y += fighter.vy;
    fighter.vy -= def.gravity;

    // Wall bounce check during launch state!
    const wallLimit = STAGE_HALF_WIDTH - (def.pushbox.w >> 1);
    if (
      fighter.status === "launch" &&
      !fighter.usedWallBounce &&
      Math.abs(fighter.vx) >= fp(7.5) &&
      (fighter.x <= -wallLimit || fighter.x >= wallLimit)
    ) {
      fighter.usedWallBounce = true;
      fighter.x = fpClamp(fighter.x, -wallLimit, wallLimit);
      fighter.vx = -scalePermille(fighter.vx, 700);
      fighter.vy = Math.max(fighter.vy, fp(6.2));
      fighter.stunRemaining = Math.max(fighter.stunRemaining, 22);
      state.events.push({
        frame: state.frame,
        kind: "wall_bounce",
        x: fighter.x,
        y: fighter.y + fp(28),
        slot: fighter.slot,
      });
    }

    // Landing on floor
    if (fighter.y <= GROUND_Y) {
      fighter.y = GROUND_Y;
      fighter.airJumpsLeft = def.maxAirJumps;
      fighter.airDashesLeft = def.maxAirDashes;

      if (fighter.status === "launch") {
        // Ground bounce check
        if (!fighter.usedGroundBounce && fighter.vy < -fp(9.5)) {
          fighter.usedGroundBounce = true;
          fighter.vy = fp(6.8);
          fighter.y = fp(1);
          fighter.vx = scalePermille(fighter.vx, 600);
          fighter.stunRemaining = Math.max(fighter.stunRemaining, 20);
          state.events.push({
            frame: state.frame,
            kind: "ground_bounce",
            x: fighter.x,
            y: GROUND_Y,
            slot: fighter.slot,
          });
          return;
        }
        fighter.vy = 0;
        fighter.vx = scalePermille(fighter.vx, 500);
        fighter.status = "knockdown";
        fighter.statusFrame = 0;
        fighter.knockdownFramesRemaining = 24;
        fighter.currentMoveId = null;
        state.events.push({
          frame: state.frame,
          kind: "dust",
          x: fighter.x,
          y: GROUND_Y,
          slot: fighter.slot,
        });
      } else {
        fighter.vy = 0;
        fighter.vx = 0;
        if (
          fighter.status === "airborne" ||
          fighter.status === "air_dash" ||
          fighter.status === "block_air" ||
          fighter.status === "attack"
        ) {
          // Landing recovery cancels air normal cleanly to idle
          fighter.currentMoveId = null;
          fighter.status = "idle";
          fighter.statusFrame = 0;
        }
      }
      // Re-evaluate auto-facing on landing
      if (fighter.x !== opponent.x && fighter.status === "idle") {
        fighter.facing = fighter.x < opponent.x ? 1 : -1;
      }
    }
  }
}
