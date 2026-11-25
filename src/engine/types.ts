import type { Facing, LocalBox } from "./fixed";

export type PlayerSlot = 0 | 1;

export type AttackButton = "L" | "M" | "H" | "S" | "SUPER" | "THROW";

export type NumpadDirection = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type MotionType = "none" | "236" | "214" | "623" | "22" | "66" | "44" | "236236" | "214214";

export type HitLevel = "high" | "mid" | "low" | "overhead" | "throw" | "unblockable";

export type AttackKind = "normal" | "command" | "special" | "ex" | "super" | "ultimate" | "throw";

export type FighterStatus =
  | "idle"
  | "walk_f"
  | "walk_b"
  | "crouch"
  | "jump_start"
  | "airborne"
  | "dash_f"
  | "dash_b"
  | "air_dash"
  | "attack"
  | "block_stand"
  | "block_crouch"
  | "block_air"
  | "hitstun"
  | "launch"
  | "knockdown"
  | "wakeup"
  | "throw_tech"
  | "burst"
  | "ki_charge"
  | "victory"
  | "ko";

export interface HitWindow {
  readonly startFrame: number;
  readonly endFrame: number;
  readonly hitboxes: readonly LocalBox[];
  /** Optional per-hit damage override for multi-hit specials/supers */
  readonly damageOverride?: number;
  readonly knockbackXOverride?: number;
  readonly knockbackYOverride?: number;
}

export interface MoveVelocitySegment {
  readonly startFrame: number;
  readonly endFrame: number;
  /** Facing-relative horizontal velocity in milli-pixels/frame */
  readonly vx?: number;
  /** Vertical velocity override in milli-pixels/frame */
  readonly vy?: number;
}

export interface ProjectileSpawnDef {
  readonly spawnFrame: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly vx: number;
  readonly vy: number;
  readonly lifetimeFrames: number;
  readonly hitbox: LocalBox;
  readonly damage: number;
  readonly chipDamage: number;
  readonly hitstun: number;
  readonly blockstun: number;
  readonly hitstop: number;
  readonly knockbackX: number;
  readonly knockbackY: number;
  readonly hitLevel: HitLevel;
  readonly maxHits: number;
  readonly visualId: string;
}

export interface CancelRoute {
  readonly onHitOrBlock: readonly AttackKind[];
  readonly jumpCancelOnHit?: boolean;
  readonly selfChainMax?: number;
}

export interface MoveDef {
  readonly id: string;
  readonly name: string;
  readonly kind: AttackKind;
  readonly button: AttackButton;
  readonly motion?: MotionType;
  /** Direction required for command normals (e.g. 2 for crouching, 6 for 6M overhead) */
  readonly commandDirection?: NumpadDirection;
  /** Direction + S binding when Simple Input mode is active */
  readonly simpleDirection?: NumpadDirection;
  /** If set, move is only usable when fighter.formIndex matches this value */
  readonly requiredFormIndex?: number;
  /** If set, executing this move permanently upgrades fighter.formIndex for the round */
  readonly transformsToForm?: number;
  readonly crouchOnly?: boolean;
  readonly standOnly?: boolean;
  readonly airOnly?: boolean;
  readonly airOk?: boolean;
  /** Meter cost in permille bars: 0, 1000 (1 bar), 3000 (3 bars) */
  readonly meterCost: number;
  readonly meterGainWhiff: number;
  readonly meterGainHit: number;
  readonly totalFrames: number;
  readonly startup: number;
  readonly hitWindows: readonly HitWindow[];
  readonly hurtboxOverride?: readonly LocalBox[];
  readonly damage: number;
  readonly chipDamage: number;
  /** Minimum scaled damage floor in permille (e.g. 200 = 20% for Supers) */
  readonly minScalingPermille: number;
  /** Proration multiplier applied after this hit in permille (e.g. 850 = 85%) */
  readonly prorationPermille: number;
  readonly hitLevel: HitLevel;
  readonly hitstun: number;
  readonly blockstun: number;
  readonly hitstop: number;
  readonly knockbackX: number;
  readonly knockbackY: number;
  readonly launches?: boolean;
  readonly wallBounce?: boolean;
  readonly groundBounce?: boolean;
  readonly hardKnockdown?: boolean;
  readonly otg?: boolean;
  readonly velocitySegments?: readonly MoveVelocitySegment[];
  readonly teleport?: {
    readonly frame: number;
    readonly mode: "behind_opponent" | "in_front_opponent" | "offset";
    readonly offsetX: number;
    readonly offsetY?: number;
  };
  readonly invulnerable?: {
    readonly startFrame: number;
    readonly endFrame: number;
    readonly strikeOnly?: boolean;
  };
  readonly counterWindow?: {
    readonly startFrame: number;
    readonly endFrame: number;
    readonly followupMoveId: string;
  };
  readonly superFlashFrames?: number;
  readonly cutInTitle?: string;
  readonly installFrames?: number;
  readonly afterimage?: boolean;
  readonly projectile?: ProjectileSpawnDef;
  readonly cancels: CancelRoute;
  readonly animKey: string;
}

export interface FighterPalette {
  readonly id: string;
  readonly name: string;
  readonly primary: string;
  readonly secondary: string;
  readonly accent: string;
  readonly skin: string;
  readonly hair: string;
  readonly aura: string;
}

export interface FighterFormDef {
  readonly formIndex: number;
  readonly id: string;
  readonly name: string;
  readonly shortTag: string;
  readonly speedMulPermille: number;
  readonly damageMulPermille: number;
  readonly auraColor: string;
  readonly hairOverride?: string;
  readonly primaryOverride?: string;
  readonly secondaryOverride?: string;
  readonly accentOverride?: string;
}

/** MUGEN-inspired Data-Driven Fighter Definition (.def + .cns + .cmd + .air) */
export interface FighterDef {
  readonly id: string;
  readonly name: string;
  readonly subtitle: string;
  readonly archetype: string;
  readonly forms?: readonly FighterFormDef[];
  readonly maxHp: number;
  readonly walkForwardSpeed: number;
  readonly walkBackSpeed: number;
  readonly dashForwardSpeed: number;
  readonly dashForwardFrames: number;
  readonly dashBackSpeed: number;
  readonly dashBackFrames: number;
  readonly airDashSpeed: number;
  readonly airDashFrames: number;
  readonly jumpVelocityX: number;
  readonly jumpVelocityY: number;
  readonly gravity: number;
  readonly maxAirJumps: number;
  readonly maxAirDashes: number;
  readonly pushbox: LocalBox;
  readonly standingHurtboxes: readonly LocalBox[];
  readonly crouchingHurtboxes: readonly LocalBox[];
  readonly airHurtboxes: readonly LocalBox[];
  readonly palettes: readonly FighterPalette[];
  readonly moves: Readonly<Record<string, MoveDef>>;
  /** Ordered highest-to-lowest priority command evaluation list (like MUGEN .cmd) */
  readonly commandOrder: readonly string[];
}

export interface InputBufferEntry {
  frame: number;
  rawMask: number;
  direction: NumpadDirection;
  pressedMask: number;
}

export interface ProjectileState {
  id: number;
  owner: PlayerSlot;
  visualId: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: Facing;
  remainingFrames: number;
  hitbox: LocalBox;
  damage: number;
  chipDamage: number;
  hitstun: number;
  blockstun: number;
  hitstop: number;
  knockbackX: number;
  knockbackY: number;
  hitLevel: HitLevel;
  hitsRemaining: number;
  lastHitFrame: number;
}

export type CombatCallout =
  "FIRST_ATTACK" | "COUNTER" | "PUNISH" | "REVERSAL" | "GUARD_BREAK" | "THROW_TECH" | "BURST";

export interface VisualEvent {
  frame: number;
  kind:
    | "hitspark"
    | "blockspark"
    | "slashspark"
    | "super_flash"
    | "wall_bounce"
    | "ground_bounce"
    | "dust"
    | "burst_wave"
    | "ko_flash"
    | "callout";
  x: number;
  y: number;
  slot: PlayerSlot;
  callout?: CombatCallout;
  text?: string;
}

export interface FighterState {
  slot: PlayerSlot;
  fighterId: string;
  paletteIndex: number;
  /** Current transformation stage (0 = Base, 1 = Form 1, 2 = Form 2) */
  formIndex: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  facing: Facing;
  status: FighterStatus;
  statusFrame: number;
  hp: number;
  maxHp: number;
  /** Trailing red health bar value for arcade HUD */
  recoverableHp: number;
  /** 0 .. 3000 (3 bars x 1000) */
  meter: number;
  /** 0 .. 1000 (1000 = Burst ready) */
  burstMeter: number;
  burstAvailable: boolean;
  /** Remaining frames of Super Install buff (e.g. Golden Aura +15% dmg/speed) */
  installFramesRemaining: number;
  airJumpsLeft: number;
  airDashesLeft: number;
  currentMoveId: string | null;
  moveFrame: number;
  /** Bitmask of hitWindow indices that already connected on current move */
  moveHitWindowMask: number;
  moveConnected: boolean;
  moveWasBlocked: boolean;
  selfChainCount: number;
  stunRemaining: number;
  invulnFramesRemaining: number;
  strikeInvulnFramesRemaining: number;
  knockdownFramesRemaining: number;
  usedWallBounce: boolean;
  usedGroundBounce: boolean;
  /** Current combo being suffered by THIS fighter */
  comboCounter: number;
  comboDamage: number;
  comboScalingPermille: number;
  /** Last frame advantage delta for Training Mode HUD (attacker perspective) */
  lastFrameAdvantage: number;
  prevInputMask: number;
  inputHistory: InputBufferEntry[];
}

export type RoundPhase = "intro" | "fighting" | "round_over" | "match_over";

export interface CameraState {
  x: number;
  y: number;
  /** Zoom in permille (1000 = 1.0x, 1120 = 1.12x closeup) */
  zoomPermille: number;
  shakeFrames: number;
  shakeIntensity: number;
}

/** 100% Plain-Data Serializable Deterministic Match State */
export interface MatchState {
  frame: number;
  rngState: number;
  stageId: string;
  roundNumber: number;
  roundsToWin: number;
  wins: [number, number];
  roundPhase: RoundPhase;
  phaseTimerFrames: number;
  /** Remaining frames in round (99 arcade seconds * 60 = 5940 frames) */
  timerFrames: number;
  hitstopFrames: number;
  superFlashFrames: number;
  superFlashOwner: PlayerSlot | null;
  superFlashTitle: string;
  firstAttackAwarded: boolean;
  nextProjectileId: number;
  fighters: [FighterState, FighterState];
  projectiles: ProjectileState[];
  camera: CameraState;
  events: VisualEvent[];
}
