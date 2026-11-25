import { stepMatch, type FighterRegistry } from "./world";
import type {
  FighterState,
  InputBufferEntry,
  MatchState,
  PlayerSlot,
  ProjectileState,
  VisualEvent,
} from "./types";

export const DEFAULT_ROLLBACK_WINDOW = 12;

function cloneInputEntry(entry: InputBufferEntry): InputBufferEntry {
  return {
    frame: entry.frame,
    rawMask: entry.rawMask,
    direction: entry.direction,
    pressedMask: entry.pressedMask,
  };
}

function cloneFighter(f: FighterState): FighterState {
  return {
    slot: f.slot,
    fighterId: f.fighterId,
    paletteIndex: f.paletteIndex,
    formIndex: f.formIndex,
    x: f.x,
    y: f.y,
    vx: f.vx,
    vy: f.vy,
    facing: f.facing,
    status: f.status,
    statusFrame: f.statusFrame,
    hp: f.hp,
    maxHp: f.maxHp,
    recoverableHp: f.recoverableHp,
    meter: f.meter,
    burstMeter: f.burstMeter,
    burstAvailable: f.burstAvailable,
    installFramesRemaining: f.installFramesRemaining,
    airJumpsLeft: f.airJumpsLeft,
    airDashesLeft: f.airDashesLeft,
    currentMoveId: f.currentMoveId,
    moveFrame: f.moveFrame,
    moveHitWindowMask: f.moveHitWindowMask,
    moveConnected: f.moveConnected,
    moveWasBlocked: f.moveWasBlocked,
    selfChainCount: f.selfChainCount,
    stunRemaining: f.stunRemaining,
    invulnFramesRemaining: f.invulnFramesRemaining,
    strikeInvulnFramesRemaining: f.strikeInvulnFramesRemaining,
    knockdownFramesRemaining: f.knockdownFramesRemaining,
    usedWallBounce: f.usedWallBounce,
    usedGroundBounce: f.usedGroundBounce,
    comboCounter: f.comboCounter,
    comboDamage: f.comboDamage,
    comboScalingPermille: f.comboScalingPermille,
    lastFrameAdvantage: f.lastFrameAdvantage,
    prevInputMask: f.prevInputMask,
    inputHistory: f.inputHistory.map(cloneInputEntry),
  };
}

function cloneProjectile(p: ProjectileState): ProjectileState {
  return {
    id: p.id,
    owner: p.owner,
    visualId: p.visualId,
    x: p.x,
    y: p.y,
    vx: p.vx,
    vy: p.vy,
    facing: p.facing,
    remainingFrames: p.remainingFrames,
    hitbox: p.hitbox,
    damage: p.damage,
    chipDamage: p.chipDamage,
    hitstun: p.hitstun,
    blockstun: p.blockstun,
    hitstop: p.hitstop,
    knockbackX: p.knockbackX,
    knockbackY: p.knockbackY,
    hitLevel: p.hitLevel,
    hitsRemaining: p.hitsRemaining,
    lastHitFrame: p.lastHitFrame,
  };
}

function cloneEvent(e: VisualEvent): VisualEvent {
  return { ...e };
}

/**
 * Fast, explicit deep value copy with zero shared mutable references.
 */
export function saveState(state: MatchState): MatchState {
  return {
    frame: state.frame,
    rngState: state.rngState,
    stageId: state.stageId,
    roundNumber: state.roundNumber,
    roundsToWin: state.roundsToWin,
    wins: [state.wins[0], state.wins[1]],
    roundPhase: state.roundPhase,
    phaseTimerFrames: state.phaseTimerFrames,
    timerFrames: state.timerFrames,
    hitstopFrames: state.hitstopFrames,
    superFlashFrames: state.superFlashFrames,
    superFlashOwner: state.superFlashOwner,
    superFlashTitle: state.superFlashTitle,
    firstAttackAwarded: state.firstAttackAwarded,
    nextProjectileId: state.nextProjectileId,
    fighters: [cloneFighter(state.fighters[0]), cloneFighter(state.fighters[1])],
    projectiles: state.projectiles.map(cloneProjectile),
    camera: { ...state.camera },
    events: state.events.map(cloneEvent),
  };
}

/**
 * Restore `target` in-place from `snapshot` while keeping `snapshot` immutable in the ring buffer.
 */
export function loadState(target: MatchState, snapshot: MatchState): void {
  const fresh = saveState(snapshot);
  target.frame = fresh.frame;
  target.rngState = fresh.rngState;
  target.stageId = fresh.stageId;
  target.roundNumber = fresh.roundNumber;
  target.roundsToWin = fresh.roundsToWin;
  target.wins = fresh.wins;
  target.roundPhase = fresh.roundPhase;
  target.phaseTimerFrames = fresh.phaseTimerFrames;
  target.timerFrames = fresh.timerFrames;
  target.hitstopFrames = fresh.hitstopFrames;
  target.superFlashFrames = fresh.superFlashFrames;
  target.superFlashOwner = fresh.superFlashOwner;
  target.superFlashTitle = fresh.superFlashTitle;
  target.firstAttackAwarded = fresh.firstAttackAwarded;
  target.nextProjectileId = fresh.nextProjectileId;
  target.fighters = fresh.fighters;
  target.projectiles = fresh.projectiles;
  target.camera = fresh.camera;
  target.events = fresh.events;
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

function hashInt32(hash: number, value: number): number {
  const v = value | 0;
  let h = hash >>> 0;
  h = Math.imul(h ^ (v & 0xff), FNV_PRIME) >>> 0;
  h = Math.imul(h ^ ((v >>> 8) & 0xff), FNV_PRIME) >>> 0;
  h = Math.imul(h ^ ((v >>> 16) & 0xff), FNV_PRIME) >>> 0;
  h = Math.imul(h ^ ((v >>> 24) & 0xff), FNV_PRIME) >>> 0;
  return h;
}

function hashString(hash: number, text: string): number {
  let h = hashInt32(hash, text.length);
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ (text.charCodeAt(i) & 0xffff), FNV_PRIME) >>> 0;
  }
  return h;
}

function hashFighter(hash: number, f: FighterState): number {
  let h = hash;
  h = hashInt32(h, f.slot);
  h = hashString(h, f.fighterId);
  h = hashInt32(h, f.formIndex);
  h = hashInt32(h, f.x);
  h = hashInt32(h, f.y);
  h = hashInt32(h, f.vx);
  h = hashInt32(h, f.vy);
  h = hashInt32(h, f.facing);
  h = hashString(h, f.status);
  h = hashInt32(h, f.statusFrame);
  h = hashInt32(h, f.hp);
  h = hashInt32(h, f.meter);
  h = hashInt32(h, f.burstMeter);
  h = hashInt32(h, f.burstAvailable ? 1 : 0);
  h = hashInt32(h, f.installFramesRemaining);
  h = hashInt32(h, f.airJumpsLeft);
  h = hashInt32(h, f.airDashesLeft);
  h = hashString(h, f.currentMoveId ?? "");
  h = hashInt32(h, f.moveFrame);
  h = hashInt32(h, f.moveHitWindowMask);
  h = hashInt32(h, f.moveConnected ? 1 : 0);
  h = hashInt32(h, f.moveWasBlocked ? 1 : 0);
  h = hashInt32(h, f.selfChainCount);
  h = hashInt32(h, f.stunRemaining);
  h = hashInt32(h, f.invulnFramesRemaining);
  h = hashInt32(h, f.strikeInvulnFramesRemaining);
  h = hashInt32(h, f.knockdownFramesRemaining);
  h = hashInt32(h, f.usedWallBounce ? 1 : 0);
  h = hashInt32(h, f.usedGroundBounce ? 1 : 0);
  h = hashInt32(h, f.comboCounter);
  h = hashInt32(h, f.comboDamage);
  h = hashInt32(h, f.comboScalingPermille);
  h = hashInt32(h, f.prevInputMask);
  h = hashInt32(h, f.inputHistory.length);
  for (let i = 0; i < f.inputHistory.length; i++) {
    const entry = f.inputHistory[i];
    h = hashInt32(h, entry.frame);
    h = hashInt32(h, entry.rawMask);
    h = hashInt32(h, entry.direction);
    h = hashInt32(h, entry.pressedMask);
  }
  return h;
}

/**
 * Compute deterministic 32-bit FNV-1a checksum of simulation-critical state.
 * Used every 60 frames over WebRTC/Relay to detect desyncs immediately.
 */
export function computeChecksum(state: MatchState): number {
  let h = FNV_OFFSET_BASIS;
  h = hashInt32(h, state.frame);
  h = hashInt32(h, state.rngState);
  h = hashInt32(h, state.roundNumber);
  h = hashInt32(h, state.wins[0]);
  h = hashInt32(h, state.wins[1]);
  h = hashString(h, state.roundPhase);
  h = hashInt32(h, state.phaseTimerFrames);
  h = hashInt32(h, state.timerFrames);
  h = hashInt32(h, state.hitstopFrames);
  h = hashInt32(h, state.superFlashFrames);
  h = hashInt32(h, state.superFlashOwner ?? -1);
  h = hashInt32(h, state.firstAttackAwarded ? 1 : 0);
  h = hashInt32(h, state.nextProjectileId);
  h = hashFighter(h, state.fighters[0]);
  h = hashFighter(h, state.fighters[1]);
  h = hashInt32(h, state.projectiles.length);
  for (let i = 0; i < state.projectiles.length; i++) {
    const p = state.projectiles[i];
    h = hashInt32(h, p.id);
    h = hashInt32(h, p.owner);
    h = hashInt32(h, p.x);
    h = hashInt32(h, p.y);
    h = hashInt32(h, p.vx);
    h = hashInt32(h, p.vy);
    h = hashInt32(h, p.remainingFrames);
    h = hashInt32(h, p.hitsRemaining);
    h = hashInt32(h, p.lastHitFrame);
  }
  h = hashInt32(h, state.camera.x);
  h = hashInt32(h, state.camera.y);
  h = hashInt32(h, state.camera.zoomPermille);
  return h >>> 0;
}

export function formatChecksumHex(checksum: number): string {
  return `0x${(checksum >>> 0).toString(16).toUpperCase().padStart(8, "0")}`;
}

export interface SnapshotSlot {
  frame: number;
  snapshot: MatchState;
  checksum: number;
}

/**
 * Fixed-capacity 12-frame Ring Buffer for GGPO-style Rollback Netcode.
 */
export class SnapshotRingBuffer {
  private readonly capacity: number;
  private readonly slots: Array<SnapshotSlot | null>;

  constructor(capacity: number = DEFAULT_ROLLBACK_WINDOW + 2) {
    this.capacity = Math.max(4, capacity);
    this.slots = new Array<SnapshotSlot | null>(this.capacity).fill(null);
  }

  save(state: MatchState): SnapshotSlot {
    const idx = ((state.frame % this.capacity) + this.capacity) % this.capacity;
    const entry: SnapshotSlot = {
      frame: state.frame,
      snapshot: saveState(state),
      checksum: computeChecksum(state),
    };
    this.slots[idx] = entry;
    return entry;
  }

  get(frame: number): SnapshotSlot | null {
    if (frame < 0) return null;
    const idx = ((frame % this.capacity) + this.capacity) % this.capacity;
    const slot = this.slots[idx];
    if (!slot || slot.frame !== frame) return null;
    return slot;
  }

  clear(): void {
    this.slots.fill(null);
  }
}

interface FrameInputRecord {
  p1: number;
  p2: number;
  p1Confirmed: boolean;
  p2Confirmed: boolean;
}

/**
 * Self-contained Deterministic Rollback Driver (GGPO core loop).
 * Predicts unconfirmed remote inputs by repeating the last confirmed mask,
 * and seamlessly rolls back + re-simulates within the 12-frame window when late packets arrive.
 */
export class RollbackDriver {
  readonly state: MatchState;
  readonly registry: FighterRegistry;
  readonly maxRollbackFrames: number;
  private readonly ringBuffer: SnapshotRingBuffer;
  private readonly inputsByFrame = new Map<number, FrameInputRecord>();
  private lastConfirmedMask: [number, number] = [0, 0];
  public totalRollbacks = 0;
  public lastRollbackDepth = 0;

  constructor(
    initialState: MatchState,
    registry: FighterRegistry,
    maxRollbackFrames: number = DEFAULT_ROLLBACK_WINDOW,
  ) {
    this.state = saveState(initialState);
    this.registry = registry;
    this.maxRollbackFrames = maxRollbackFrames;
    this.ringBuffer = new SnapshotRingBuffer(maxRollbackFrames + 4);
    this.ringBuffer.save(this.state);
  }

  private getOrCreateRecord(frame: number): FrameInputRecord {
    let rec = this.inputsByFrame.get(frame);
    if (!rec) {
      rec = {
        p1: this.lastConfirmedMask[0],
        p2: this.lastConfirmedMask[1],
        p1Confirmed: false,
        p2Confirmed: false,
      };
      this.inputsByFrame.set(frame, rec);
    }
    return rec;
  }

  /** Record a local or newly received remote input for targetFrame; triggers rollback if needed */
  submitInput(slot: PlayerSlot, targetFrame: number, mask: number): boolean {
    const cleanMask = mask & 0xffff;
    const rec = this.getOrCreateRecord(targetFrame);
    const prevPredicted = slot === 0 ? rec.p1 : rec.p2;

    if (slot === 0) {
      rec.p1 = cleanMask;
      rec.p1Confirmed = true;
    } else {
      rec.p2 = cleanMask;
      rec.p2Confirmed = true;
    }

    // Update prediction baseline if this is newer or current
    if (targetFrame <= this.state.frame + 1) {
      this.lastConfirmedMask[slot] = cleanMask;
    }

    // If targetFrame was already simulated and our prediction was wrong -> ROLLBACK!
    if (targetFrame <= this.state.frame && prevPredicted !== cleanMask) {
      const depth = this.state.frame - targetFrame + 1;
      if (depth > this.maxRollbackFrames) {
        throw new Error(
          `Rollback depth ${depth} exceeded maxRollbackFrames (${this.maxRollbackFrames}) at frame ${this.state.frame}`,
        );
      }

      const restoreSlot = this.ringBuffer.get(targetFrame - 1);
      if (!restoreSlot) {
        throw new Error(`Missing snapshot for frame ${targetFrame - 1} during rollback`);
      }

      const targetNow = this.state.frame;
      loadState(this.state, restoreSlot.snapshot);

      // Propagate new confirmed input forward across any still-unconfirmed future frames!
      for (let f = targetFrame + 1; f <= targetNow; f++) {
        const futureRec = this.getOrCreateRecord(f);
        if (slot === 0 && !futureRec.p1Confirmed) futureRec.p1 = cleanMask;
        if (slot === 1 && !futureRec.p2Confirmed) futureRec.p2 = cleanMask;
      }

      // Fast-forward simulation back to targetNow in one synchronous burst
      while (this.state.frame < targetNow) {
        const nextF = this.state.frame + 1;
        const r = this.getOrCreateRecord(nextF);
        stepMatch(this.state, r.p1, r.p2, this.registry);
        this.ringBuffer.save(this.state);
      }

      this.totalRollbacks++;
      this.lastRollbackDepth = depth;
      return true;
    }

    return false;
  }

  /** Step simulation forward by 1 frame (1/60s), predicting any missing remote input */
  advanceFrame(): MatchState {
    const nextFrame = this.state.frame + 1;
    const rec = this.getOrCreateRecord(nextFrame);
    if (!rec.p1Confirmed) rec.p1 = this.lastConfirmedMask[0];
    if (!rec.p2Confirmed) rec.p2 = this.lastConfirmedMask[1];

    stepMatch(this.state, rec.p1, rec.p2, this.registry);
    this.ringBuffer.save(this.state);

    // Garbage-collect very old input records beyond 4x rollback window
    const pruneBefore = this.state.frame - this.maxRollbackFrames * 4;
    if (pruneBefore > 0) {
      this.inputsByFrame.delete(pruneBefore);
    }

    return this.state;
  }

  getChecksum(frame: number = this.state.frame): number | null {
    const slot = this.ringBuffer.get(frame);
    return slot ? slot.checksum : frame === this.state.frame ? computeChecksum(this.state) : null;
  }
}
