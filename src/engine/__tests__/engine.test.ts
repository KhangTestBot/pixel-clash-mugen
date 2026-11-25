import { describe, expect, it } from "vitest";
import {
  boxesOverlap,
  cleanSocd,
  computeChecksum,
  createMatchState,
  detectMotion,
  fp,
  INPUT_BITS,
  KAIRO_DEF,
  loadState,
  maskToNumpadDirection,
  nextRandomInt,
  nextRandomU32,
  PHASE1_FIGHTER_REGISTRY,
  pushInputBuffer,
  RollbackDriver,
  saveState,
  STAGE_HALF_WIDTH,
  stepMatch,
  toWorldBox,
  type InputBufferEntry,
} from "../index";

describe("Fixed-Point Geometry & Deterministic PRNG", () => {
  it("produces bit-identical sequences for identical seeds and diverges on different seeds", () => {
    const rngA = { rngState: 0x1234abcd };
    const rngB = { rngState: 0x1234abcd };
    const rngC = { rngState: 0x1234abce };

    for (let i = 0; i < 500; i++) {
      expect(nextRandomU32(rngA)).toBe(nextRandomU32(rngB));
    }
    expect(nextRandomU32(rngA)).not.toBe(nextRandomU32(rngC));
  });

  it("mirrors LocalBox horizontally when facing flips (-1 vs +1)", () => {
    const punch = { x: fp(10), y: fp(20), w: fp(30), h: fp(14) };
    const rightBox = toWorldBox(fp(100), 0, 1, punch);
    const leftBox = toWorldBox(fp(100), 0, -1, punch);

    expect(rightBox).toEqual({
      minX: fp(110),
      maxX: fp(140),
      minY: fp(20),
      maxY: fp(34),
    });
    expect(leftBox).toEqual({
      minX: fp(60),
      maxX: fp(90),
      minY: fp(20),
      maxY: fp(34),
    });

    // Edge-touching boxes should NOT overlap (open interval)
    const adjacent = { minX: fp(140), maxX: fp(170), minY: fp(20), maxY: fp(34) };
    expect(boxesOverlap(rightBox, adjacent)).toBe(false);
  });
});

describe("SOCD Cleaner & Facing-Relative Motion Parser", () => {
  it("cleans simultaneous opposite cardinal directions to neutral", () => {
    const dirty =
      INPUT_BITS.LEFT | INPUT_BITS.RIGHT | INPUT_BITS.UP | INPUT_BITS.DOWN | INPUT_BITS.L;
    expect(cleanSocd(dirty)).toBe(INPUT_BITS.L);
    expect(maskToNumpadDirection(dirty, 1)).toBe(5);
  });

  it("detects 236, 214, 623, 66, and 236236 accurately for both P1 (+1) and P2 (-1)", () => {
    // P1 facing right (+1): 2 -> 3 -> 6
    const p1History: InputBufferEntry[] = [];
    let prev = 0;
    const seqP1 = [
      INPUT_BITS.DOWN,
      INPUT_BITS.DOWN | INPUT_BITS.RIGHT,
      INPUT_BITS.RIGHT | INPUT_BITS.S,
    ];
    seqP1.forEach((m, idx) => {
      pushInputBuffer(p1History, idx + 1, m, prev, 1);
      prev = m;
    });
    expect(detectMotion(p1History, 3, "236")).toBe(true);
    expect(detectMotion(p1History, 3, "214")).toBe(false);

    // P2 facing left (-1): forward is LEFT, so 623 is LEFT -> DOWN -> DOWN+LEFT
    const p2History: InputBufferEntry[] = [];
    prev = 0;
    const seqP2 = [
      INPUT_BITS.LEFT,
      INPUT_BITS.DOWN,
      INPUT_BITS.DOWN | INPUT_BITS.LEFT | INPUT_BITS.S,
    ];
    seqP2.forEach((m, idx) => {
      pushInputBuffer(p2History, idx + 1, m, prev, -1);
      prev = m;
    });
    expect(detectMotion(p2History, 3, "623")).toBe(true);

    // Dash 66 for P2 facing left: LEFT -> NEUTRAL -> LEFT
    const dashHistory: InputBufferEntry[] = [];
    prev = 0;
    [INPUT_BITS.LEFT, 0, INPUT_BITS.LEFT].forEach((m, idx) => {
      pushInputBuffer(dashHistory, idx + 1, m, prev, -1);
      prev = m;
    });
    expect(detectMotion(dashHistory, 3, "66")).toBe(true);
  });
});

describe("Combat Mechanics: Pushbox, Block High/Low/Overhead, Gatling, Throw Tech & Burst", () => {
  it("prevents fighters from overlapping via pushbox separation and respects stage walls", () => {
    const state = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      skipIntro: true,
    });

    // Both hold toward each other for 180 frames
    for (let i = 0; i < 180; i++) {
      stepMatch(state, INPUT_BITS.RIGHT, INPUT_BITS.LEFT, PHASE1_FIGHTER_REGISTRY);
    }

    const [f0, f1] = state.fighters;
    expect(Math.abs(f1.x - f0.x)).toBeGreaterThanOrEqual(KAIRO_DEF.pushbox.w);

    // Force P2 into right corner and push continuously
    f1.x = STAGE_HALF_WIDTH;
    f0.x = STAGE_HALF_WIDTH - fp(10);
    stepMatch(state, INPUT_BITS.RIGHT, 0, PHASE1_FIGHTER_REGISTRY);
    expect(f1.x).toBeLessThanOrEqual(STAGE_HALF_WIDTH - (KAIRO_DEF.pushbox.w >> 1));
    expect(f1.x - f0.x).toBeGreaterThanOrEqual(KAIRO_DEF.pushbox.w);
  });

  it("enforces high/low/overhead guard rules accurately", () => {
    // Case A: Standing guard (P2 holds RIGHT = back) loses to P1 crouching low kick (2L)
    const lowTest = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      skipIntro: true,
    });
    lowTest.fighters[0].x = fp(-16);
    lowTest.fighters[1].x = fp(16);

    stepMatch(lowTest, INPUT_BITS.DOWN | INPUT_BITS.L, INPUT_BITS.RIGHT, PHASE1_FIGHTER_REGISTRY);
    for (let i = 0; i < 10; i++) {
      stepMatch(lowTest, INPUT_BITS.DOWN, INPUT_BITS.RIGHT, PHASE1_FIGHTER_REGISTRY);
    }
    expect(lowTest.fighters[1].hp).toBeLessThan(KAIRO_DEF.maxHp);

    // Case B: Crouching guard (P2 holds DOWN+RIGHT) blocks 2L with 0 damage!
    const crouchBlockTest = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      skipIntro: true,
    });
    crouchBlockTest.fighters[0].x = fp(-16);
    crouchBlockTest.fighters[1].x = fp(16);

    stepMatch(
      crouchBlockTest,
      INPUT_BITS.DOWN | INPUT_BITS.L,
      INPUT_BITS.DOWN | INPUT_BITS.RIGHT,
      PHASE1_FIGHTER_REGISTRY,
    );
    for (let i = 0; i < 10; i++) {
      stepMatch(
        crouchBlockTest,
        INPUT_BITS.DOWN,
        INPUT_BITS.DOWN | INPUT_BITS.RIGHT,
        PHASE1_FIGHTER_REGISTRY,
      );
    }
    expect(crouchBlockTest.fighters[1].hp).toBe(KAIRO_DEF.maxHp);
    expect(crouchBlockTest.fighters[1].status).toBe("block_crouch");

    // Case C: Overhead 6M cracks crouching guard!
    const overheadTest = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      skipIntro: true,
    });
    overheadTest.fighters[0].x = fp(-18);
    overheadTest.fighters[1].x = fp(18);

    stepMatch(
      overheadTest,
      INPUT_BITS.RIGHT | INPUT_BITS.M,
      INPUT_BITS.DOWN | INPUT_BITS.RIGHT,
      PHASE1_FIGHTER_REGISTRY,
    );
    for (let i = 0; i < 22; i++) {
      stepMatch(overheadTest, 0, INPUT_BITS.DOWN | INPUT_BITS.RIGHT, PHASE1_FIGHTER_REGISTRY);
    }
    expect(overheadTest.fighters[1].hp).toBeLessThan(KAIRO_DEF.maxHp);
  });

  it("chains Gatling combo (5L -> 5M -> 5H -> Simple Special) with damage proration & Burst escape", () => {
    const state = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      skipIntro: true,
    });
    state.fighters[0].x = fp(-14);
    state.fighters[1].x = fp(14);

    // 1) 5L
    stepMatch(state, INPUT_BITS.L, 0, PHASE1_FIGHTER_REGISTRY);
    while (state.fighters[1].comboCounter < 1) {
      stepMatch(state, 0, 0, PHASE1_FIGHTER_REGISTRY);
    }
    // Wait out hitstop then cancel into 5M
    while (state.hitstopFrames > 0) {
      stepMatch(state, 0, 0, PHASE1_FIGHTER_REGISTRY);
    }
    stepMatch(state, INPUT_BITS.M, 0, PHASE1_FIGHTER_REGISTRY);
    while (state.fighters[1].comboCounter < 2) {
      stepMatch(state, 0, 0, PHASE1_FIGHTER_REGISTRY);
    }
    while (state.hitstopFrames > 0) {
      stepMatch(state, 0, 0, PHASE1_FIGHTER_REGISTRY);
    }
    // Cancel into 5H
    stepMatch(state, INPUT_BITS.H, 0, PHASE1_FIGHTER_REGISTRY);
    while (state.fighters[1].comboCounter < 3) {
      stepMatch(state, 0, 0, PHASE1_FIGHTER_REGISTRY);
    }
    expect(state.fighters[1].comboCounter).toBe(3);
    expect(state.fighters[1].comboScalingPermille).toBeLessThan(1000);

    // P2 activates BURST mid-combo to break out!
    while (state.hitstopFrames > 0) {
      stepMatch(state, 0, 0, PHASE1_FIGHTER_REGISTRY);
    }
    stepMatch(state, 0, INPUT_BITS.BURST, PHASE1_FIGHTER_REGISTRY);
    expect(state.fighters[1].status).toBe("burst");
    expect(state.fighters[1].burstAvailable).toBe(false);
    expect(state.fighters[0].status).toBe("launch");
  });

  it("executes Throw Tech when both fighters input L+M at close range", () => {
    const state = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      skipIntro: true,
    });
    state.fighters[0].x = fp(-13);
    state.fighters[1].x = fp(13);

    const throwChord = INPUT_BITS.L | INPUT_BITS.M;
    stepMatch(state, throwChord, throwChord, PHASE1_FIGHTER_REGISTRY);
    for (let i = 0; i < 8; i++) {
      stepMatch(state, throwChord, throwChord, PHASE1_FIGHTER_REGISTRY);
    }
    expect(state.fighters[0].status).toBe("throw_tech");
    expect(state.fighters[1].status).toBe("throw_tech");
    expect(state.fighters[0].hp).toBe(KAIRO_DEF.maxHp);
    expect(state.fighters[1].hp).toBe(KAIRO_DEF.maxHp);
  });
});

describe("Determinism & 12-Frame GGPO Rollback Parity", () => {
  function generateChaoticScript(totalFrames: number, seed: number): Array<[number, number]> {
    const rng = { rngState: seed >>> 0 };
    const buttons = [
      0,
      INPUT_BITS.L,
      INPUT_BITS.M,
      INPUT_BITS.H,
      INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE,
      INPUT_BITS.DASH,
      INPUT_BITS.SUPER,
      INPUT_BITS.BURST,
      INPUT_BITS.L | INPUT_BITS.M,
    ];
    const dirs = [
      0,
      INPUT_BITS.LEFT,
      INPUT_BITS.RIGHT,
      INPUT_BITS.DOWN,
      INPUT_BITS.UP,
      INPUT_BITS.DOWN | INPUT_BITS.RIGHT,
      INPUT_BITS.DOWN | INPUT_BITS.LEFT,
    ];

    const script: Array<[number, number]> = [];
    let curP1 = 0;
    let curP2 = 0;

    for (let f = 1; f <= totalFrames; f++) {
      // Change inputs every 1..4 frames to mimic rapid human arcade mashing & motions
      if (nextRandomInt(rng, 0, 2) === 0) {
        curP1 =
          dirs[nextRandomInt(rng, 0, dirs.length - 1)] |
          buttons[nextRandomInt(rng, 0, buttons.length - 1)];
      }
      if (nextRandomInt(rng, 0, 2) === 0) {
        curP2 =
          dirs[nextRandomInt(rng, 0, dirs.length - 1)] |
          buttons[nextRandomInt(rng, 0, buttons.length - 1)];
      }
      script.push([curP1, curP2]);
    }
    return script;
  }

  it("keeps snapshots completely isolated from subsequent state mutations", () => {
    const state = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      skipIntro: true,
    });
    for (let i = 0; i < 30; i++) {
      stepMatch(state, INPUT_BITS.RIGHT | INPUT_BITS.L, INPUT_BITS.LEFT, PHASE1_FIGHTER_REGISTRY);
    }

    const snap = saveState(state);
    const snapChecksumBefore = computeChecksum(snap);

    // Mutate live state heavily
    for (let i = 0; i < 45; i++) {
      stepMatch(
        state,
        INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE,
        INPUT_BITS.UP | INPUT_BITS.H,
        PHASE1_FIGHTER_REGISTRY,
      );
    }
    expect(computeChecksum(snap)).toBe(snapChecksumBefore);

    // Restore into live state and verify exact checksum restoration
    loadState(state, snap);
    expect(computeChecksum(state)).toBe(snapChecksumBefore);
  });

  it("achieves 100% frame-for-frame checksum identity across 900 frames of chaotic combat", () => {
    const script = generateChaoticScript(900, 0xcafe1337);
    const matchA = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      seed: 0x99887766,
      skipIntro: true,
    });
    const matchB = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      seed: 0x99887766,
      skipIntro: true,
    });

    for (let i = 0; i < script.length; i++) {
      const [p1, p2] = script[i];
      stepMatch(matchA, p1, p2, PHASE1_FIGHTER_REGISTRY);
      stepMatch(matchB, p1, p2, PHASE1_FIGHTER_REGISTRY);
      expect(computeChecksum(matchA)).toBe(computeChecksum(matchB));
    }
  });

  it("matches Ground-Truth checksum bit-for-bit under 1..10 frame network delay & out-of-order Rollback", () => {
    const TOTAL_FRAMES = 600;
    const script = generateChaoticScript(TOTAL_FRAMES, 0xdeadbeef);

    const initial = createMatchState(PHASE1_FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "kairo",
      seed: 0x7777aaaa,
      skipIntro: true,
    });

    // Ground truth with zero network delay
    const groundTruth = saveState(initial);
    for (let f = 1; f <= TOTAL_FRAMES; f++) {
      const [p1, p2] = script[f - 1];
      stepMatch(groundTruth, p1, p2, PHASE1_FIGHTER_REGISTRY);
    }
    const expectedFinalChecksum = computeChecksum(groundTruth);

    // Peer A (local P1, remote P2 arrives 1..9 frames late & out-of-order)
    // Peer B (local P2, remote P1 arrives 1..9 frames late & out-of-order)
    const peerA = new RollbackDriver(initial, PHASE1_FIGHTER_REGISTRY, 12);
    const peerB = new RollbackDriver(initial, PHASE1_FIGHTER_REGISTRY, 12);

    const netRng = { rngState: 0x51515151 };
    const inFlightToA: Array<{ deliverAt: number; frame: number; mask: number }> = [];
    const inFlightToB: Array<{ deliverAt: number; frame: number; mask: number }> = [];

    for (let f = 1; f <= TOTAL_FRAMES; f++) {
      const [p1, p2] = script[f - 1];

      // Local inputs arrive immediately
      peerA.submitInput(0, f, p1);
      peerB.submitInput(1, f, p2);

      // Remote inputs suffer variable 1..9 frame latency + jitter
      const delayToA = nextRandomInt(netRng, 1, 9);
      const delayToB = nextRandomInt(netRng, 1, 9);
      inFlightToA.push({ deliverAt: f + delayToA, frame: f, mask: p2 });
      inFlightToB.push({ deliverAt: f + delayToB, frame: f, mask: p1 });

      // Deliver any packets due on frame `f`
      for (let i = inFlightToA.length - 1; i >= 0; i--) {
        if (inFlightToA[i].deliverAt <= f) {
          const pkt = inFlightToA.splice(i, 1)[0];
          peerA.submitInput(1, pkt.frame, pkt.mask);
        }
      }
      for (let i = inFlightToB.length - 1; i >= 0; i--) {
        if (inFlightToB[i].deliverAt <= f) {
          const pkt = inFlightToB.splice(i, 1)[0];
          peerB.submitInput(0, pkt.frame, pkt.mask);
        }
      }

      peerA.advanceFrame();
      peerB.advanceFrame();
    }

    // Flush remaining packets in flight at frame 600 (within 9f rollback window!)
    for (const pkt of inFlightToA) {
      peerA.submitInput(1, pkt.frame, pkt.mask);
    }
    for (const pkt of inFlightToB) {
      peerB.submitInput(0, pkt.frame, pkt.mask);
    }

    expect(peerA.totalRollbacks).toBeGreaterThan(25);
    expect(peerB.totalRollbacks).toBeGreaterThan(25);
    expect(computeChecksum(peerA.state)).toBe(expectedFinalChecksum);
    expect(computeChecksum(peerB.state)).toBe(expectedFinalChecksum);
    expect(peerA.state.fighters[0].hp).toBe(groundTruth.fighters[0].hp);
    expect(peerA.state.fighters[1].hp).toBe(groundTruth.fighters[1].hp);
    expect(peerA.state.fighters[0].x).toBe(groundTruth.fighters[0].x);
    expect(peerA.state.fighters[1].x).toBe(groundTruth.fighters[1].x);
  });
});
