import { describe, expect, it } from "vitest";
import {
  computeChecksum,
  createMatchState,
  fp,
  INPUT_BITS,
  nextRandomInt,
  RollbackDriver,
  saveState,
  stepMatch,
} from "@/engine";
import { FIGHTER_LIST, FIGHTER_REGISTRY } from "../registry";
import {
  ALL_POSE_KEYS,
  buildIndexedColorTable,
  compileFighterPoseGrid,
  resolvePaletteForForm,
} from "../spriteCompiler";

describe("Anime Roster, Goku & Naruto Transformations, and MUGEN Schema Integrity", () => {
  it("validates all 6 fighters (including Goku & Naruto) have 6 palettes, valid commandOrder, and sound frame data", () => {
    expect(FIGHTER_LIST).toHaveLength(6);
    expect(FIGHTER_REGISTRY.goku).toBeDefined();
    expect(FIGHTER_REGISTRY.naruto).toBeDefined();

    for (const def of FIGHTER_LIST) {
      expect(def.palettes).toHaveLength(6);
      for (const pal of def.palettes) {
        expect(pal.primary).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(pal.secondary).toMatch(/^#[0-9a-fA-F]{6}$/);
        expect(pal.aura).toMatch(/^#[0-9a-fA-F]{6}$/);
      }

      expect(def.commandOrder.length).toBeGreaterThanOrEqual(15);
      for (const cmdId of def.commandOrder) {
        expect(def.moves[cmdId]).toBeDefined();
      }

      for (const move of Object.values(def.moves)) {
        expect(move.startup).toBeGreaterThanOrEqual(2);
        expect(move.totalFrames).toBeGreaterThan(move.startup);
        for (const win of move.hitWindows) {
          expect(win.startFrame).toBeGreaterThanOrEqual(move.startup);
          expect(win.endFrame).toBeLessThan(move.totalFrames);
          expect(win.hitboxes.length).toBeGreaterThan(0);
        }
        if (move.counterWindow) {
          expect(def.moves[move.counterWindow.followupMoveId]).toBeDefined();
        }
      }
    }
  });

  it("compiles all 33 pixel poses across Base, Form 1, and Form 2 with distinct silhouettes & palettes", () => {
    for (const def of FIGHTER_LIST) {
      for (const pose of ALL_POSE_KEYS) {
        const grid = compileFighterPoseGrid(def.id, pose, 0);
        let solidCount = 0;
        let outlineCount = 0;
        for (let i = 0; i < grid.data.length; i++) {
          if (grid.data[i] === 1) outlineCount++;
          else if (grid.data[i] > 1) solidCount++;
        }
        expect(solidCount).toBeGreaterThan(60);
        expect(outlineCount).toBeGreaterThan(35);
      }

      // Verify Goku Base -> SSJ -> MUI and Naruto Base -> Sage -> Kurama produce distinct pixel sprites!
      if (def.forms && def.forms.length === 3) {
        const g0 = compileFighterPoseGrid(def.id, "idle_0", 0);
        const g1 = compileFighterPoseGrid(def.id, "idle_0", 1);
        const g2 = compileFighterPoseGrid(def.id, "idle_0", 2);

        const b0 = g0.toRgbaBytes(
          buildIndexedColorTable(resolvePaletteForForm(def.palettes[0], def, 0)),
          false,
        );
        const b1 = g1.toRgbaBytes(
          buildIndexedColorTable(resolvePaletteForForm(def.palettes[0], def, 1)),
          false,
        );
        const b2 = g2.toRgbaBytes(
          buildIndexedColorTable(resolvePaletteForForm(def.palettes[0], def, 2)),
          false,
        );

        let diff01 = 0;
        let diff12 = 0;
        for (let i = 0; i < b0.length; i++) {
          if (b0[i] !== b1[i]) diff01++;
          if (b1[i] !== b2[i]) diff12++;
        }
        expect(diff01).toBeGreaterThan(80);
        expect(diff12).toBeGreaterThan(80);
      }
    }
  });

  it("executes Goku Base -> Super Saiyan -> Mastered Ultra Instinct + UI Autonomous Dodge Counter & Kamehameha", () => {
    const match = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "goku",
      p2FighterId: "naruto",
      skipIntro: true,
    });
    const goku = match.fighters[0];
    const naruto = match.fighters[1];

    expect(goku.formIndex).toBe(0);

    // 1. Give 1 Bar (1000 meter) -> Down + S transforms Goku into Super Saiyan (formIndex = 1)!
    goku.meter = 1000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(goku.formIndex).toBe(1);
    expect(match.superFlashTitle).toBe("SUPER SAIYAN AWAKENING!");

    // Wait out super flash + recovery
    for (let i = 0; i < 65; i++) {
      stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    }
    expect(goku.status).toBe("idle");

    // 2. Give 2 Bars (2000 meter) -> Down + S transforms SSJ Goku into Mastered Ultra Instinct (formIndex = 2)!
    goku.meter = 2000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(goku.formIndex).toBe(2);
    expect(match.superFlashTitle).toBe("MASTERED ULTRA INSTINCT!");

    for (let i = 0; i < 75; i++) {
      stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    }

    // 3. In MUI (formIndex = 2), Down + S activates Autonomous UI Dodge Counter (0 meter) and counters Naruto's strike!
    goku.x = fp(-20);
    naruto.x = fp(20);
    const narutoHpBefore = naruto.hp;

    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 3; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    // Naruto attacks into Goku's UI reflex window!
    stepMatch(match, 0, INPUT_BITS.M, FIGHTER_REGISTRY);
    for (let i = 0; i < 20; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    expect(naruto.hp).toBeLessThan(narutoHpBefore);
  });

  it("executes Naruto Base -> Toad Sage Mode -> Six Paths Kurama Mode + Kage Bunshin & 3-hit Rasenshuriken", () => {
    const match = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "naruto",
      p2FighterId: "goku",
      skipIntro: true,
    });
    const naruto = match.fighters[0];
    const goku = match.fighters[1];

    // 1. Spawn Shadow Clone Jutsu (Back + S = LEFT + S for P1)
    naruto.x = fp(-90);
    goku.x = fp(20);
    stepMatch(match, INPUT_BITS.LEFT | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 12; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(match.projectiles.some((p) => p.visualId === "naruto_clone")).toBe(true);

    // Let clone strike Goku
    for (let i = 0; i < 30; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(goku.hp).toBeLessThan(goku.maxHp);

    // 2. Awaken Toad Sage Mode (1 Bar) -> Six Paths Kurama Mode (2 Bars)
    naruto.meter = 1000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(naruto.formIndex).toBe(1);
    for (let i = 0; i < 65; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    naruto.meter = 2000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(naruto.formIndex).toBe(2);
    expect(match.superFlashTitle).toBe("SIX PATHS KURAMA MODE!");
    for (let i = 0; i < 75; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    // 3. Throw 3-Hit Wind Style: Rasenshuriken (Neutral + S)
    goku.status = "idle";
    goku.comboCounter = 0;
    naruto.x = fp(-60);
    goku.x = fp(20);
    stepMatch(match, INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 45; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(goku.comboCounter).toBeGreaterThanOrEqual(3);
  });

  it("maintains 100% Rollback parity in Goku vs Naruto matches including mid-fight transformations", () => {
    const initial = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "goku",
      p2FighterId: "naruto",
      seed: 0x7777dbfb,
      skipIntro: true,
    });
    // Start both with 3000 meter so chaotic inputs trigger SSJ/MUI & Sage/Kurama transformations!
    initial.fighters[0].meter = 3000;
    initial.fighters[1].meter = 3000;

    const gt = saveState(initial);
    const drv = new RollbackDriver(initial, FIGHTER_REGISTRY, 12);
    const rng = { rngState: 0x2468ace1 };
    const queue: Array<{ deliverAt: number; frame: number; mask: number }> = [];

    const actionPool = [
      0,
      INPUT_BITS.L,
      INPUT_BITS.M,
      INPUT_BITS.H,
      INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE,
      INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE,
      INPUT_BITS.DASH,
      INPUT_BITS.SUPER,
    ];
    const dirPool = [0, INPUT_BITS.LEFT, INPUT_BITS.RIGHT, INPUT_BITS.DOWN, INPUT_BITS.UP];

    for (let f = 1; f <= 420; f++) {
      const m1 =
        dirPool[nextRandomInt(rng, 0, dirPool.length - 1)] |
        actionPool[nextRandomInt(rng, 0, actionPool.length - 1)];
      const m2 =
        dirPool[nextRandomInt(rng, 0, dirPool.length - 1)] |
        actionPool[nextRandomInt(rng, 0, actionPool.length - 1)];

      stepMatch(gt, m1, m2, FIGHTER_REGISTRY);

      drv.submitInput(0, f, m1);
      queue.push({ deliverAt: f + nextRandomInt(rng, 1, 8), frame: f, mask: m2 });

      for (let i = queue.length - 1; i >= 0; i--) {
        if (queue[i].deliverAt <= f) {
          const pkt = queue.splice(i, 1)[0];
          drv.submitInput(1, pkt.frame, pkt.mask);
        }
      }
      drv.advanceFrame();
    }

    for (const pkt of queue) {
      drv.submitInput(1, pkt.frame, pkt.mask);
    }

    expect(computeChecksum(drv.state)).toBe(computeChecksum(gt));
    expect(drv.state.fighters[0].formIndex).toBe(gt.fighters[0].formIndex);
    expect(drv.state.fighters[1].formIndex).toBe(gt.fighters[1].formIndex);
  });
});
