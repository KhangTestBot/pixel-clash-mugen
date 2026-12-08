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
import { STAGE_LIST, STAGE_REGISTRY } from "@/stages/stages";
import { ARCADE_LADDER } from "@/ui/GameRoot";
import { FIGHTER_LIST, FIGHTER_REGISTRY } from "../registry";
import {
  ALL_POSE_KEYS,
  buildIndexedColorTable,
  compileFighterPoseGrid,
  resolvePaletteForForm,
} from "../spriteCompiler";

describe("10-Fighter Anime Roster, Transformations, Final Valley, 6-Stage Ladder & MUGEN Schema", () => {
  it("validates all 10 fighters have 6 palettes, valid commandOrder, and sound frame data", () => {
    expect(FIGHTER_LIST).toHaveLength(10);
    for (const id of [
      "goku",
      "naruto",
      "luffy",
      "ichigo",
      "sasuke",
      "gojo",
      "kairo",
      "renji",
      "akira",
      "yuki",
    ]) {
      expect(FIGHTER_REGISTRY[id]).toBeDefined();
    }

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

  it("includes Final Valley stage and a valid 6-stage Anime Arcade Ladder", () => {
    expect(STAGE_LIST).toHaveLength(4);
    expect(STAGE_REGISTRY.final_valley).toBeDefined();
    expect(STAGE_REGISTRY.final_valley.name).toBe("FINAL VALLEY");

    expect(ARCADE_LADDER).toHaveLength(6);
    expect(ARCADE_LADDER.some((r) => r.stageId === "final_valley")).toBe(true);
    for (const rung of ARCADE_LADDER) {
      expect(FIGHTER_REGISTRY[rung.opponentId]).toBeDefined();
      expect(STAGE_REGISTRY[rung.stageId]).toBeDefined();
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

      // Verify all transforming anime fighters (2-form Gojo & 3-form Goku/Naruto/Luffy/Ichigo/Sasuke) produce distinct sprites!
      if (def.forms && def.forms.length >= 2) {
        for (let f = 0; f < def.forms.length - 1; f++) {
          const gA = compileFighterPoseGrid(def.id, "idle_0", f);
          const gB = compileFighterPoseGrid(def.id, "idle_0", f + 1);
          const bA = gA.toRgbaBytes(
            buildIndexedColorTable(resolvePaletteForForm(def.palettes[0], def, f)),
            false,
          );
          const bB = gB.toRgbaBytes(
            buildIndexedColorTable(resolvePaletteForForm(def.palettes[0], def, f + 1)),
            false,
          );
          let diff = 0;
          for (let i = 0; i < bA.length; i++) {
            if (bA[i] !== bB[i]) diff++;
          }
          expect(diff).toBeGreaterThan(80);
        }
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

    goku.meter = 1000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(goku.formIndex).toBe(1);
    expect(match.superFlashTitle).toBe("SUPER SAIYAN AWAKENING!");

    for (let i = 0; i < 65; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(goku.status).toBe("idle");

    goku.meter = 2000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(goku.formIndex).toBe(2);
    expect(match.superFlashTitle).toBe("MASTERED ULTRA INSTINCT!");

    for (let i = 0; i < 75; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    goku.x = fp(-20);
    naruto.x = fp(20);
    const narutoHpBefore = naruto.hp;

    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 3; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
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

    naruto.x = fp(-90);
    goku.x = fp(20);
    stepMatch(match, INPUT_BITS.LEFT | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 12; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(match.projectiles.some((p) => p.visualId === "naruto_clone")).toBe(true);

    for (let i = 0; i < 30; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(goku.hp).toBeLessThan(goku.maxHp);

    naruto.meter = 1000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(naruto.formIndex).toBe(1);
    for (let i = 0; i < 65; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    naruto.meter = 2000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(naruto.formIndex).toBe(2);
    expect(match.superFlashTitle).toBe("SIX PATHS KURAMA MODE!");
    for (let i = 0; i < 75; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    goku.status = "idle";
    goku.comboCounter = 0;
    naruto.x = fp(-60);
    goku.x = fp(20);
    stepMatch(match, INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 45; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(goku.comboCounter).toBeGreaterThanOrEqual(3);
  });

  it("executes Luffy Gear 4 -> Gear 5 + Jet Pistol, and Ichigo Bankai -> Hollow + Getsuga & Cero", () => {
    const match = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "luffy",
      p2FighterId: "ichigo",
      stageId: "final_valley",
      skipIntro: true,
    });
    const luffy = match.fighters[0];
    const ichigo = match.fighters[1];

    // Luffy Jet Pistol spawns stretched rubber fist projectile
    stepMatch(match, INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 12; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(match.projectiles.some((p) => p.visualId === "gomu_fist")).toBe(true);
    for (let i = 0; i < 30; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    // Luffy Gear 4 (1 bar) -> Gear 5 (2 bars)
    luffy.meter = 1000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(luffy.formIndex).toBe(1);
    expect(match.superFlashTitle).toBe("GEAR 4: BOUNCEMAN!");
    for (let i = 0; i < 65; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    luffy.meter = 2000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(luffy.formIndex).toBe(2);
    expect(match.superFlashTitle).toBe("GEAR 5: SUN GOD NIKA!");
    for (let i = 0; i < 75; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    // Ichigo Bankai (1 bar) -> Hollow (2 bars) -> Gran Rey Cero (0.5 bar)
    ichigo.meter = 1000;
    stepMatch(match, 0, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, FIGHTER_REGISTRY);
    expect(ichigo.formIndex).toBe(1);
    expect(match.superFlashTitle).toBe("BANKAI: TENSA ZANGETSU!");
    for (let i = 0; i < 65; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    ichigo.meter = 2000;
    stepMatch(match, 0, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, FIGHTER_REGISTRY);
    expect(ichigo.formIndex).toBe(2);
    expect(match.superFlashTitle).toBe("VASTO LORDE HOLLOW!");
    for (let i = 0; i < 75; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    ichigo.meter = 1000;
    stepMatch(match, 0, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, FIGHTER_REGISTRY);
    for (let i = 0; i < 10; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(match.projectiles.some((p) => p.visualId === "hollow_cero")).toBe(true);
  });

  it("executes Sasuke Mangekyo -> Rinnegan + Susanoo Arrow, and Gojo Six Eyes + Infinity Counter", () => {
    const match = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "sasuke",
      p2FighterId: "gojo",
      stageId: "final_valley",
      skipIntro: true,
    });
    const sasuke = match.fighters[0];
    const gojo = match.fighters[1];

    // Sasuke Mangekyo -> Rinnegan
    sasuke.meter = 1000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(sasuke.formIndex).toBe(1);
    expect(match.superFlashTitle).toBe("MANGEKYO SHARINGAN!");
    for (let i = 0; i < 65; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    sasuke.meter = 2000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    expect(sasuke.formIndex).toBe(2);
    expect(match.superFlashTitle).toBe("RINNEGAN AWAKENING!");
    for (let i = 0; i < 75; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    // Rinnegan Susanoo Arrow
    sasuke.meter = 1000;
    stepMatch(match, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 10; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    expect(match.projectiles.some((p) => p.visualId === "susanoo_arrow")).toBe(true);
    for (let i = 0; i < 95; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    // Gojo Six Eyes Unsealed (1 Bar)
    gojo.meter = 1000;
    stepMatch(match, 0, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, FIGHTER_REGISTRY);
    expect(gojo.formIndex).toBe(1);
    expect(match.superFlashTitle).toBe("SIX EYES: LIMITLESS UNSEALED!");
    for (let i = 0; i < 70; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    // Gojo Infinity Barrier Counter in Six Eyes form counters Sasuke's melee strike!
    sasuke.status = "idle";
    sasuke.x = fp(-20);
    gojo.x = fp(20);
    const sasukeHpBefore = sasuke.hp;

    stepMatch(match, 0, INPUT_BITS.DOWN | INPUT_BITS.S | INPUT_BITS.SIMPLE_MODE, FIGHTER_REGISTRY);
    for (let i = 0; i < 3; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);
    stepMatch(match, INPUT_BITS.M, 0, FIGHTER_REGISTRY);
    for (let i = 0; i < 20; i++) stepMatch(match, 0, 0, FIGHTER_REGISTRY);

    expect(sasuke.hp).toBeLessThan(sasukeHpBefore);
  });

  it("maintains 100% Rollback parity in new anime matchups (Luffy vs Gojo) with mid-fight transformations", () => {
    const initial = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "luffy",
      p2FighterId: "gojo",
      stageId: "final_valley",
      seed: 0x7777dbfb,
      skipIntro: true,
    });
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
