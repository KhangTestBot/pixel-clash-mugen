import { describe, expect, it } from "vitest";
import {
  computeChecksum,
  computeCpuInputMask,
  createMatchState,
  expandReplayInputs,
  INPUT_BITS,
  ReplayRecorder,
  stepMatch,
} from "@/engine";
import { buildMergedFighterRegistry, validateFighterDef } from "@/fighters/customFighters";
import { FIGHTER_LIST, FIGHTER_REGISTRY } from "@/fighters/registry";
import { buildCodeToBitLookup, DEFAULT_P1_KEYS } from "@/input/controlsConfig";

describe("Phase 3 — CPU AI, Deterministic RLE Replays & Custom Fighter Studio", () => {
  it("computes deterministic CPU AI masks without mutating MatchState", () => {
    const state = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "renji",
      p2FighterId: "yuki",
      seed: 0x11223344,
      skipIntro: true,
    });

    for (let i = 0; i < 60; i++) {
      const beforeHash = computeChecksum(state);
      const maskA = computeCpuInputMask(state, 0, FIGHTER_REGISTRY.renji, "boss");
      const maskB = computeCpuInputMask(state, 0, FIGHTER_REGISTRY.renji, "boss");
      expect(maskA).toBe(maskB);
      expect(computeChecksum(state)).toBe(beforeHash);

      const maskP2 = computeCpuInputMask(state, 1, FIGHTER_REGISTRY.yuki, "normal");
      stepMatch(state, maskA, maskP2, FIGHTER_REGISTRY);
    }

    // Fighters moved/engaged actively
    expect(state.frame).toBe(60);
  });

  it("records a 450-frame match with RLE compression and replays to the exact finalChecksum", () => {
    const seed = 0x55aa77cc;
    const liveMatch = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: "kairo",
      p2FighterId: "akira",
      seed,
      skipIntro: false,
    });

    const recorder = new ReplayRecorder();
    for (let f = 0; f < 450; f++) {
      const m1 = computeCpuInputMask(liveMatch, 0, FIGHTER_REGISTRY.kairo, "boss");
      const m2 = computeCpuInputMask(liveMatch, 1, FIGHTER_REGISTRY.akira, "normal");
      recorder.recordFrame(m1, m2);
      stepMatch(liveMatch, m1, m2, FIGHTER_REGISTRY);
    }

    const expectedChecksum = computeChecksum(liveMatch);
    const replay = recorder.finalize({
      id: "test_replay_1",
      createdAtIso: "2026-11-24T12:00:00.000Z",
      mode: "arcade",
      p1FighterId: "kairo",
      p2FighterId: "akira",
      p1Palette: 0,
      p2Palette: 0,
      p1Name: "KAIRO",
      p2Name: "AKIRA",
      stageId: "shibuya_rooftop",
      seed,
      roundsToWin: 2,
      finalChecksum: expectedChecksum,
    });

    expect(replay.totalFrames).toBe(450);
    expect(replay.spans.length).toBeLessThan(450);

    // Re-simulate from scratch using expanded replay stream
    const expanded = expandReplayInputs(replay);
    expect(expanded).toHaveLength(450);

    const playbackMatch = createMatchState(FIGHTER_REGISTRY, {
      p1FighterId: replay.p1FighterId,
      p2FighterId: replay.p2FighterId,
      p1Palette: replay.p1Palette,
      p2Palette: replay.p2Palette,
      stageId: replay.stageId,
      seed: replay.seed,
      roundsToWin: replay.roundsToWin,
      skipIntro: false,
    });

    for (const [rp1, rp2] of expanded) {
      stepMatch(playbackMatch, rp1, rp2, FIGHTER_REGISTRY);
    }

    expect(computeChecksum(playbackMatch)).toBe(expectedChecksum);
  });

  it("validates MUGEN Custom Fighter JSON, pads palettes to 6, and runs in merged registry", () => {
    const rawCustom = {
      ...FIGHTER_LIST[0],
      id: "hayato_mod",
      name: "HAYATO",
      maxHp: 11500,
      palettes: [FIGHTER_LIST[0].palettes[0]],
    };

    const res = validateFighterDef(rawCustom);
    expect(res.valid).toBe(true);
    expect(res.def?.palettes).toHaveLength(6);

    const merged = buildMergedFighterRegistry([{ def: res.def! }]);
    const customMatch = createMatchState(merged, {
      p1FighterId: "hayato_mod",
      p2FighterId: "renji",
      skipIntro: true,
    });
    for (let i = 0; i < 30; i++) {
      stepMatch(customMatch, INPUT_BITS.L, 0, merged);
    }
    expect(customMatch.fighters[0].maxHp).toBe(11500);

    // Reject broken custom move reference
    const broken = validateFighterDef({
      ...rawCustom,
      commandOrder: ["non_existent_move_id"],
    });
    expect(broken.valid).toBe(false);
  });

  it("maps custom keyboard bindings to accurate engine INPUT_BITS", () => {
    const lookup = buildCodeToBitLookup({
      ...DEFAULT_P1_KEYS,
      L: "KeyZ",
      SUPER: "Space",
    });
    expect(lookup.KeyZ).toBe(INPUT_BITS.L);
    expect(lookup.Space).toBe(INPUT_BITS.SUPER);
  });
});
